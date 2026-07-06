"""
POST /api/run – queue a workflow in ComfyUI and wait for images.
"""
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
import httpx

from app.config import WORKFLOW_FILES
from app.models import RunPayload
from app.workflow import load_workflow, apply_param_map
from app.comfy_client import queue_prompt, poll_for_images
from app.utils import comfyui_from_header, client_id_from_header, preview_method_from_header

router = APIRouter()


@router.post("/api/run")
async def api_run(request: Request, payload: RunPayload):
    stage = payload.stage
    params = payload.params

    if stage not in WORKFLOW_FILES:
        return JSONResponse({"error": f"Unknown stage '{stage}'"}, status_code=400)

    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)

    try:
        graph = load_workflow(stage)
    except Exception as e:
        return JSONResponse({"error": f"Failed to load workflow: {e}"}, status_code=500)

    apply_param_map(graph, stage, params)

    async with httpx.AsyncClient() as client:
        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
            pid = qr["prompt_id"]
            cid = qr["client_id"]
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

        result = await poll_for_images(client, comfyui_url, pid, stage)

    return {
        "stage": stage,
        "status": result["status"],
        "outputs": result["outputs"],
        "prompt_id": result["prompt_id"],
        "client_id": cid,
    }
