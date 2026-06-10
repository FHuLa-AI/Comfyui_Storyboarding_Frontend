import os
import json
from typing import Dict, Any, List, Optional

from fastapi import FastAPI, HTTPException, Header, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import httpx

HERE = os.path.dirname(os.path.abspath(__file__))

WORKFLOW_FILES = {
    "image_first": os.path.join(HERE, "workflows\image_firstpass.json"),
    # keep these if you have other stages; otherwise they are unused
    "image": os.path.join(HERE, "workflows\image.json"),
    "image_second": os.path.join(HERE, "workflows\image_secondpass.json"),
    "image_third": os.path.join(HERE, "workflows\image_thirdpass.json"),
}


class StageParams(BaseModel):
    positive_prompt: Optional[str] = None
    negative_prompt: Optional[str] = None
    seed: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None
    fps: Optional[int] = None
    frames: Optional[int] = None
    checkpoint: Optional[str] = None
    loras: Optional[List[Any]] = None

    output_prefix: Optional[str] = None

    # BranchingWildcard + helpers
    mapping: Optional[str] = None
    mapping_styles: Optional[str] = None
    mapping_actions: Optional[str] = None
    image_lora_mapping: Optional[str] = None
    lora_mapping: Optional[str] = None
    path: Optional[str] = None
    location_path: Optional[str] = None


class RunRequest(BaseModel):
    stage: str = "image_first"
    params: StageParams


class DefaultsResponse(BaseModel):
    stage: str
    params: StageParams


def load_workflow(stage: str) -> Dict[str, Any]:
    if stage not in WORKFLOW_FILES:
        raise ValueError(f"Unknown stage: {stage}")
    path = WORKFLOW_FILES[stage]
    if not os.path.exists(path):
        raise FileNotFoundError(path)
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_workflow(stage: str, graph: Dict[str, Any], path: str) -> None:
    with open(path, "w", encoding="utf-8") as f:
        json.dump(graph, f, indent=2)


# ---------------------------------------------------------------------------
# PARAM MAP: tells us which node/field each logical param controls
# ---------------------------------------------------------------------------

IMAGE_PARAM_MAP: Dict[str, List[tuple]] = {
    # Text nodes
    "positive_prompt": [("66", "inputs", "text")],
    "negative_prompt": [("67", "inputs", "text")],

    # Seed (if you wire it – adjust node id/field as needed)
    "seed": [("63", "inputs", "seed")],

    # Resolution (ResizeImage / KSampler etc. – adjust for your graph)
    "width": [("62", "inputs", "width")],
    "height": [("62", "inputs", "height")],

    # BranchingWildcard + mapping nodes
    # 93 → main BranchingWildcard
    # 95 → actions/locations mapping Text
    "mapping_styles": [("93", "inputs", "mapping")],
    "mapping_actions": [("95", "inputs", "text")],

    # LoRA mappings for node 93 (matches your JSON)
    "image_lora_mapping": [("93", "inputs", "image_lora_mapping")],
    "lora_mapping": [("93", "inputs", "lora_mapping")],

    # Path into the main BranchingWildcard (non-location entities)
    "path": [("93", "inputs", "path")],

    # Path into the *second* BranchingWildcard (locations only)
    # (ensure node 92 exists and is your second BranchingWildcard)
    "location_path": [("92", "inputs", "path")],

    # CheckpointLoaderSimple node for ckpt override (node 83)
    "checkpoint": [("83", "inputs", "ckpt_name")],
}


PARAM_MAP: Dict[str, Dict[str, List[tuple]]] = {
    "image_first": IMAGE_PARAM_MAP,
}


def apply_param_map(graph: Dict[str, Any], stage: str, params: StageParams) -> None:
    mapping = PARAM_MAP.get(stage)
    if not mapping:
        return

    def set_field(node_id: str, section: str, field: str, value: Any):
        if value is None:
            return
        node = graph.get(node_id)
        if not node:
            return
        sec = node.get(section)
        if not isinstance(sec, dict):
            return
        if field not in sec:
            return
        sec[field] = value

    p = params

    # --- text prompts ------------------------------------------------------
    if p.positive_prompt is not None:
        for nid, section, field in mapping.get("positive_prompt", []):
            set_field(nid, section, field, p.positive_prompt)

    if p.negative_prompt is not None:
        for nid, section, field in mapping.get("negative_prompt", []):
            set_field(nid, section, field, p.negative_prompt)

    # --- basic image settings ---------------------------------------------
    if p.seed is not None:
        for nid, section, field in mapping.get("seed", []):
            set_field(nid, section, field, p.seed)

    if p.width is not None:
        for nid, section, field in mapping.get("width", []):
            set_field(nid, section, field, p.width)

    if p.height is not None:
        for nid, section, field in mapping.get("height", []):
            set_field(nid, section, field, p.height)

    # --- BranchingWildcard mappings ---------------------------------------
    if p.mapping_styles:
        for nid, section, field in mapping.get("mapping_styles", []):
            set_field(nid, section, field, p.mapping_styles)

    if p.mapping_actions:
        for nid, section, field in mapping.get("mapping_actions", []):
            set_field(nid, section, field, p.mapping_actions)

    # LoRA mapping strings
    if p.image_lora_mapping:
        for nid, section, field in mapping.get("image_lora_mapping", []):
            set_field(nid, section, field, p.image_lora_mapping)

    if p.lora_mapping:
        for nid, section, field in mapping.get("lora_mapping", []):
            set_field(nid, section, field, p.lora_mapping)

    # Path into main BranchingWildcard
    if p.path:
        for nid, section, field in mapping.get("path", []):
            set_field(nid, section, field, p.path)

    # Path into secondary BranchingWildcard (locations)
    if p.location_path:
        for nid, section, field in mapping.get("location_path", []):
            set_field(nid, section, field, p.location_path)

    # --- Checkpoint override ----------------------------------------------
    if p.checkpoint:
        for nid, section, field in mapping.get("checkpoint", []):
            set_field(nid, section, field, p.checkpoint)


# ---------------------------------------------------------------------------
# FastAPI app
# ---------------------------------------------------------------------------

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_headers=["*"],
    allow_methods=["*"],
)


@app.get("/api/defaults", response_model=DefaultsResponse)
async def get_defaults(stage: str = Query("image_first")):
    if stage not in WORKFLOW_FILES:
        raise HTTPException(status_code=400, detail=f"Unknown stage: {stage}")

    # Reasonable defaults – mostly driven by the frontend anyway
    defaults = StageParams(
        positive_prompt="",
        negative_prompt="",
        seed=-1,
        width=768,
        height=1360,
        fps=16,
        frames=77,
        checkpoint=None,
        loras=None,
        output_prefix=None,
        mapping_styles="",
        mapping_actions="",
        image_lora_mapping="",
        lora_mapping="",
        path=None,
        location_path=None,
    )
    return DefaultsResponse(stage=stage, params=defaults)


@app.post("/api/run")
async def run_stage(
    req: RunRequest,
    x_comfyui_url: str = Header(..., alias="x-comfyui-url")
):
    stage = req.stage
    if stage not in WORKFLOW_FILES:
        raise HTTPException(status_code=400, detail=f"Unknown stage: {stage}")

    # Load base workflow graph
    graph = load_workflow(stage)

    # Apply user parameters into the graph
    apply_param_map(graph, stage, req.params)

    # Send to ComfyUI
    async with httpx.AsyncClient(timeout=None) as client:
        r = await client.post(f"{x_comfyui_url}/prompt", json={"prompt": graph})
        if r.status_code != 200:
            raise HTTPException(status_code=500, detail=f"ComfyUI error: {r.text}")

        data = r.json()

    # Collect image URLs from ComfyUI response (adapt to your node ids/outputs)
    # This assumes your image output node is id "77" with output "images"
    outputs: List[str] = []
    try:
        history = data.get("history", {})
        for _prompt_id, info in history.items():
            for node_id, node_out in info.get("outputs", {}).items():
                images = node_out.get("images")
                if not images:
                    continue
                for img in images:
                    # ComfyUI standard: { "filename": "...", "subfolder": "...", "type": "output" }
                    fname = img.get("filename")
                    sub  = img.get("subfolder") or ""
                    base = x_comfyui_url.rstrip("/")
                    # This path matches ComfyUI's /view endpoint
                    outputs.append(f"{base}/view?filename={fname}&subfolder={sub}&type=output")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to parse ComfyUI response: {e}")

    return {"stage": stage, "outputs": outputs}