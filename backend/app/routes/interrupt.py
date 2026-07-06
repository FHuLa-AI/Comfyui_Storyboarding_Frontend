"""
POST /api/interrupt – Interrupt the currently running generation in ComfyUI.
POST /api/queue/cancel – Delete a queued (not yet running) prompt from ComfyUI.
"""
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
import httpx

from app.utils import comfyui_from_header

router = APIRouter()


@router.post("/api/interrupt")
async def api_interrupt(request: Request):
    """Send an interrupt signal to ComfyUI to stop the currently executing prompt."""
    comfyui_url = comfyui_from_header(request)

    async with httpx.AsyncClient() as client:
        try:
            r = await client.post(f"{comfyui_url}/interrupt", timeout=10)
            r.raise_for_status()
            return {"status": "interrupted"}
        except httpx.HTTPError as e:
            return JSONResponse(
                {"error": f"Failed to interrupt ComfyUI: {e}"},
                status_code=502,
            )


@router.post("/api/queue/cancel")
async def api_queue_cancel(request: Request):
    """Delete a queued prompt from ComfyUI by prompt_id.
    Body: { "prompt_id": "..." }
    This removes prompts that are waiting in the queue but not yet executing.
    """
    comfyui_url = comfyui_from_header(request)
    body = await request.json()
    prompt_id = body.get("prompt_id")
    if not prompt_id:
        return JSONResponse({"error": "prompt_id is required"}, status_code=400)

    async with httpx.AsyncClient() as client:
        try:
            r = await client.post(
                f"{comfyui_url}/queue",
                json={"delete": [prompt_id]},
                timeout=10,
            )
            r.raise_for_status()
            return {"status": "cancelled", "prompt_id": prompt_id}
        except httpx.HTTPError as e:
            return JSONResponse(
                {"error": f"Failed to cancel prompt: {e}"},
                status_code=502,
            )
