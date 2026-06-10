"""
POST /api/queue – Queue a workflow in ComfyUI and return immediately.
The frontend handles progress tracking via WebSocket.

For step 1 (image_first): automatically sets a unique latent save prefix.
For step 2 (image_second): requires `latent_filename` in params.
For step 3 (image_third): requires `input_image` in params.
"""
import uuid
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
import httpx

from app.config import WORKFLOW_FILES
from app.models import RunPayload
from app.workflow import load_workflow, apply_param_map
from app.comfy_client import queue_prompt
from app.utils import comfyui_from_header, client_id_from_header, preview_method_from_header

router = APIRouter()


# Map model_arch values to stage suffixes for workflow selection
_MODEL_ARCH_SUFFIX = {
    "illustrious": "",       # default — no suffix
    "flux": "_flux",
    "anima": "_anima",
    "z-image": "_zimage",
}


@router.post("/api/queue")
async def api_queue(request: Request, payload: RunPayload):
    stage = payload.stage
    params = payload.params

    # Resolve model-arch-specific workflow for image_first
    resolved_stage = stage
    if stage == "image_first" and params.model_arch:
        suffix = _MODEL_ARCH_SUFFIX.get(params.model_arch, "")
        if suffix:
            resolved_stage = f"image_first{suffix}"

    if resolved_stage not in WORKFLOW_FILES:
        return JSONResponse({"error": f"Unknown stage '{resolved_stage}'"}, status_code=400)

    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)

    # For step 1: inject a unique latent prefix so step 2 can find it
    latent_prefix = None
    if stage == "image_first":
        latent_prefix = f"SB_latent/{uuid.uuid4().hex[:12]}"
        params.save_latent_prefix = latent_prefix

    try:
        graph = load_workflow(resolved_stage)
    except Exception as e:
        return JSONResponse({"error": f"Failed to load workflow: {e}"}, status_code=500)

    apply_param_map(graph, resolved_stage, params)

    async with httpx.AsyncClient() as client:
        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    result = {
        "stage": stage,
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }

    # Return the latent prefix so the frontend can pass it to step 2
    if latent_prefix:
        result["latent_prefix"] = latent_prefix

    return result
