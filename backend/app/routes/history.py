"""
GET /api/history/{prompt_id} – proxy to ComfyUI /history, returns parsed image URLs.
Supports ?by_node=true to return outputs keyed by node ID (for multi-step workflows).
"""
from fastapi import APIRouter, Request, Query
from fastapi.responses import JSONResponse
import httpx

from app.utils import comfyui_from_header
from app.config import STEP_NODE_MAP

router = APIRouter()


@router.get("/api/history/{prompt_id}")
async def api_history(request: Request, prompt_id: str, by_node: bool = Query(False)):
    comfyui_url = comfyui_from_header(request)

    async with httpx.AsyncClient() as client:
        try:
            r = await client.get(f"{comfyui_url}/history/{prompt_id}", timeout=30)
            r.raise_for_status()
            hist = r.json()
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"HTTP error talking to ComfyUI: {e}"}, status_code=502)
        except Exception as e:
            return JSONResponse({"error": f"Failed to fetch history: {e}"}, status_code=500)

    entry = hist.get(prompt_id, {})
    outputs = entry.get("outputs", {})
    status = entry.get("status", {}).get("status", "unknown")

    # Flat list of all output image URLs (backward compat)
    images = []
    # Step-keyed dict: { "1": [url,...], "2": [...], "3": [...] }
    steps = {}

    for node_id, node_out in outputs.items():
        node_images = []
        for im in node_out.get("images", []):
            fn = im.get("filename")
            sub = im.get("subfolder", "")
            t = im.get("type", "output")
            if fn:
                url = f"/view?filename={fn}&subfolder={sub}&type={t}"
                node_images.append(url)
                images.append(url)

        # Map node ID to step number if known
        step = STEP_NODE_MAP.get(node_id)
        if step and node_images:
            steps[str(step)] = node_images

    result = {
        "prompt_id": prompt_id,
        "status": status,
        "outputs": images,
        "raw": hist,
    }

    if by_node or steps:
        result["steps"] = steps

    return result
