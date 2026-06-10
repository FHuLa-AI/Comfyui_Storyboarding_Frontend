#!/usr/bin/env python3
import os, json, time, uuid, asyncio, copy
from typing import Dict, Any, List, Optional

from fastapi import FastAPI, Request, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
import httpx

# -------------------------------------------------------------------
# Paths / config
# -------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

WORKFLOW_FILES: Dict[str, str] = {
    # First pass image workflow – this is the one with BranchingWildcard 92/93/95
    "image_first": os.path.join(BASE_DIR, "workflows", "image_firstpass.json"),
}

# The ComfyUI URL; override via env if needed
ENV_COMFYUI_URL = os.environ.get("COMFYUI_URL", "http://127.0.0.1:8188")

# We only have one “stage root”: the SaveImage node of image_firstpass
# (look up its node id in your actual JSON; here I assume 79 like in your previous version)
STAGE_ROOTS: Dict[str, List[str]] = {
    "image_first": ["79"],   # adjust if your first-pass SaveImage has a different node id
}

# -------------------------------------------------------------------
# Node mapping for parameters
# image_firstpass.json has BranchingWildcard 93 (styles/comp/angle/char/action)
# and Text Multiline 95 (action/location mapping).
# -------------------------------------------------------------------

IMAGE_FIRST_PARAM_MAP: Dict[str, List[tuple]] = {
    "positive_prompt": [],
    "negative_prompt": [],

    "seed": [
        ("73", "inputs", "seed"),   # rgthree seed node
    ],
    "width": [
        ("99", "inputs", "value1"),
    ],
    "height": [
        ("99", "inputs", "value2"),
    ],

    # Mapping (styles → comp → angle → character → action → location)
    "mapping_styles": [
        ("93", "inputs", "mapping"),
    ],

    # Optional: override the action/location mapping text node
    "mapping_actions": [
        ("95", "inputs", "text"),   # Text Multiline for actions/locations
    ],

    # LoRA mapping strings for the main BranchingWildcard node 93
    "image_lora_mapping": [
        ("93", "inputs", "image_lora_mapping"),
    ],
    "lora_mapping": [
        ("93", "inputs", "lora_mapping"),
    ],

    # Path for the first BranchingWildcard (styles/chars/etc.)
    "path": [
        ("93", "inputs", "path"),
    ],

    # Path for the second BranchingWildcard (locations).
    # NOTE: this assumes node id 92 is your location BranchingWildcard; adjust if needed.
    "location_path": [
        ("92", "inputs", "path"),
    ],

    # Explicit checkpoint override for node #83 (Checkpoint Loader)
    "checkpoint": [
        ("83", "inputs", "ckpt_name"),
    ],
}

PARAM_MAP: Dict[str, Dict[str, List[tuple]]] = {
    "image_first": IMAGE_FIRST_PARAM_MAP,
}

DEFAULTS = {
    "seed": -1,
    "width": 768,
    "height": 1360,
}

# -------------------------------------------------------------------
# FastAPI app
# -------------------------------------------------------------------
app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# -------------------------------------------------------------------
# Models
# -------------------------------------------------------------------
class LoRAItem(BaseModel):
    name: str
    strength_model: float = 1.0
    strength_clip: float = 1.0

class StageParams(BaseModel):
    positive_prompt: Optional[str] = None
    negative_prompt: Optional[str] = None
    seed: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None

    mapping_styles: Optional[str] = None
    mapping_actions: Optional[str] = None

    image_lora_mapping: Optional[str] = None
    lora_mapping: Optional[str] = None

    # Path used by the first BranchingWildcard (styles/chars/etc.)
    path: Optional[str] = None

    # Path used by the second BranchingWildcard (locations)
    location_path: Optional[str] = None

    # Optional explicit checkpoint override for node #83
    checkpoint: Optional[str] = None

    # Generic LoRA list if you still want injection elsewhere
    loras: Optional[List[LoRAItem]] = None

class RunPayload(BaseModel):
    stage: str
    params: StageParams

# -------------------------------------------------------------------
# Helpers
# -------------------------------------------------------------------
def comfyui_from_header(req: Request) -> str:
    return (req.headers.get("x-comfyui-url") or ENV_COMFYUI_URL).strip()

def load_workflow(stage: str) -> Dict[str, Any]:
    path = WORKFLOW_FILES.get(stage)
    if not path:
        raise ValueError(f"No workflow configured for stage '{stage}'")
    if not os.path.exists(path):
        raise FileNotFoundError(path)

    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)

def apply_param_map(graph: Dict[str, Any], stage: str, p: StageParams) -> None:
    mapping = PARAM_MAP.get(stage, {})
    for key, maps in mapping.items():
        # Ignore params not provided
        val = getattr(p, key, None)
        if val is None:
            continue
        for nid, section, field in maps:
            node = graph.get(nid)
            if not node:
                continue
            if section not in node:
                continue
            if field not in node[section]:
                # If the field doesn't exist yet and this is a plain value, we can still set it
                node[section][field] = val
            else:
                node[section][field] = val

def ensure_seed(seed: Optional[int]) -> int:
    if seed is None or seed < 0:
        return int(time.time_ns() & 0x7FFFFFFF)
    return seed

async def wait_for_prompt(
    client: httpx.AsyncClient,
    comfyui_url: str,
    prompt_id: str,
    stage: str,
    params: StageParams,
    roots: Optional[List[str]] = None,
    timeout_s: int = 600,
) -> Dict[str, Any]:
    """
    Poll ComfyUI /history until the prompt finishes or timeout.
    We also collect any images produced by the configured "stage roots".
    """
    if roots is None:
        roots = STAGE_ROOTS.get(stage, [])

    t0 = time.time()
    images: List[str] = []
    status_str = "running"

    while True:
        if time.time() - t0 > timeout_s:
            status_str = "timeout"
            break

        try:
            r = await client.get(f"{comfyui_url}/history/{prompt_id}", timeout=30)
            r.raise_for_status()
        except httpx.HTTPError:
            await asyncio.sleep(0.5)
            continue

        hist = r.json()
        # ComfyUI returns a dict keyed by prompt_id
        prompt_hist = hist.get(prompt_id)
        if not prompt_hist:
            await asyncio.sleep(0.5)
            continue

        status = prompt_hist.get("status", {})
        status_str = status.get("status", "unknown")

        # Collect any images from the configured root nodes
        out_images: List[str] = []
        outputs = prompt_hist.get("outputs", {})
        for root_node_id in roots:
            node_out = outputs.get(root_node_id)
            if not node_out:
                continue
            imgs = node_out.get("images", [])
            for im in imgs:
                # Build a "view" URL
                # Example typical ComfyUI structure:
                #   im["filename"], im["subfolder"], im["type"] == "output"
                fn = im.get("filename")
                sub = im.get("subfolder", "")
                img_type = im.get("type", "output")
                if fn:
                    out_images.append(f"/view?filename={fn}&subfolder={sub}&type={img_type}")

        if out_images:
            images.extend(out_images)

        if status_str in ("success", "error", "completed", "stopped", "canceled"):
            break

        await asyncio.sleep(0.5)

    return {
        "stage": stage,
        "seed": params.seed,
        "status": status_str,
        "outputs": images,
        "prompt_id": prompt_id,
    }

# -------------------------------------------------------------------
# API routes
# -------------------------------------------------------------------
@app.get("/api/config")
async def api_config(stage: str = Query("image_first")):
    """
    Return some basic info like default width/height for the given stage.
    Useful for sizing the preview image UI.
    """
    if stage not in WORKFLOW_FILES:
        return JSONResponse({"error": f"Unknown stage '{stage}'"}, status_code=400)

    try:
        graph = load_workflow(stage)
    except FileNotFoundError as e:
        return JSONResponse({"error": f"Workflow not found: {e}"}, status_code=500)
    except Exception as e:
        return JSONResponse({"error": f"Failed to load workflow: {e}"}, status_code=500)

    width = DEFAULTS["width"]
    height = DEFAULTS["height"]

    node_99 = graph.get("99")
    if isinstance(node_99, dict):
        ins = node_99.get("inputs", {})
        width = int(ins.get("value1", width))
        height = int(ins.get("value2", height))

    return {"stage": stage, "width": width, "height": height}

@app.post("/api/run")
async def api_run(request: Request, payload: RunPayload):
    stage = payload.stage
    params = payload.params

    if stage not in WORKFLOW_FILES:
        return JSONResponse({"error": f"Unknown stage '{stage}'"}, status_code=400)

    comfyui_url = comfyui_from_header(request)

    try:
        graph = load_workflow(stage)
    except Exception as e:
        return JSONResponse({"error": f"Failed to load workflow: {e}"}, status_code=500)

    # Apply parameter mapping (including checkpoint)
    apply_param_map(graph, stage, params)

    # Build payload
    prompt_id = str(uuid.uuid4())
    payload_json = {
        "prompt": graph,
        "client_id": f"storyboard-{prompt_id}",
        "extra_pnginfo": {"workflow": graph},
    }

    async with httpx.AsyncClient() as client:
        try:
            r = await client.post(f"{comfyui_url}/prompt", json=payload_json, timeout=60)
            r.raise_for_status()
            resp = r.json()
            pid = resp.get("prompt_id", prompt_id)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

        # Wait until ComfyUI returns images (poll /history)
        images = []
        start_time = time.time()
        while True:
            if time.time() - start_time > 300:
                break
            await asyncio.sleep(0.5)
            try:
                h = await client.get(f"{comfyui_url}/history/{pid}", timeout=30)
                h.raise_for_status()
                hist = h.json().get(pid, {})
            except Exception:
                continue

            outputs = hist.get("outputs", {})
            for node in outputs.values():
                imgs = node.get("images", [])
                for im in imgs:
                    fn = im.get("filename")
                    sub = im.get("subfolder", "")
                    t = im.get("type", "output")
                    if fn:
                        images.append(f"/view?filename={fn}&subfolder={sub}&type={t}")
            status = hist.get("status", {}).get("status", "")
            if images or status in ("success", "completed", "error"):
                break

        return {
            "stage": stage,
            "status": "completed" if images else "timeout",
            "outputs": images,
            "prompt_id": pid,
        }

@app.get("/api/history/{prompt_id}")
async def api_history(request: Request, prompt_id: str):
    """
    Thin wrapper around ComfyUI /history/{prompt_id} so the front-end can get
    result images and status.
    """
    comfyui_url = comfyui_from_header(request)

    async with httpx.AsyncClient() as client:
        try:
            r = await client.get(f"{comfyui_url}/history/{prompt_id}", timeout=30)
            r.raise_for_status()
            return r.json()
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"HTTP error talking to ComfyUI: {e}"}, status_code=502)
        except Exception as e:
            return JSONResponse({"error": f"Failed to fetch history: {e}"}, status_code=500)

@app.get("/api/system-ping")
async def api_system_ping(request: Request):
    """
    Simple health check against ComfyUI's /system endpoint.
    """
    comfyui_url = comfyui_from_header(request)
    async with httpx.AsyncClient() as client:
        try:
            r = await client.get(f"{comfyui_url}/system", timeout=10)
            r.raise_for_status()
            return r.json()
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"HTTP error talking to ComfyUI: {e}"}, status_code=502)
        except Exception as e:
            return JSONResponse({"error": f"Failed to reach ComfyUI: {e}"}, status_code=500)

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("storyboard_server:app", host="0.0.0.0", port=9100, reload=False)
