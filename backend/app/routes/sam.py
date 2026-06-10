"""
POST /api/sam/segment   – Run SAM auto-segmentation on an image.
POST /api/edit/remove-bg – Remove background from an image.

Both use swappable workflow JSONs.  Design your workflow in ComfyUI,
export as API format, and place as:
  workflows/sam_segment.json   (SAM auto-segmenter → SaveImage)
  workflows/bg_remove.json     (background removal → SaveImage)

The only injected parameter is the source image filename on the LoadImage node.
"""
import uuid
import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.workflow import load_workflow, apply_param_map
from app.comfy_client import queue_prompt
from app.utils import comfyui_from_header, client_id_from_header, preview_method_from_header

router = APIRouter()


async def _upload_image_flexible(client: httpx.AsyncClient, comfyui_url: str,
                                  image_input: str, prefix: str) -> str:
    """Upload an image from data URL, /view URL, http URL, or return filename."""
    import base64

    if image_input.startswith("data:"):
        header, b64 = image_input.split(",", 1)
        raw = base64.b64decode(b64)
        ext = ".jpg" if ("jpeg" in header or "jpg" in header) else ".png"
        content_type = "image/jpeg" if ext == ".jpg" else "image/png"
        filename = f"{prefix}_{uuid.uuid4().hex[:8]}{ext}"
        files = {"image": (filename, raw, content_type)}
        data = {"overwrite": "true"}
        up = await client.post(f"{comfyui_url}/upload/image", files=files, data=data, timeout=60)
        up.raise_for_status()
        return up.json().get("name", filename)

    if image_input.startswith("/view"):
        dl_url = f"{comfyui_url}{image_input}"
    elif image_input.startswith("http"):
        dl_url = image_input
    else:
        return image_input  # already a filename

    dl = await client.get(dl_url, timeout=60)
    dl.raise_for_status()

    ext = ".png"
    if "jpeg" in dl.headers.get("content-type", "") or "jpg" in dl_url:
        ext = ".jpg"
    filename = f"{prefix}_{uuid.uuid4().hex[:8]}{ext}"

    content_type = dl.headers.get("content-type", "image/png")
    files = {"image": (filename, dl.content, content_type)}
    data = {"overwrite": "true"}
    up = await client.post(f"{comfyui_url}/upload/image", files=files, data=data, timeout=60)
    up.raise_for_status()
    return up.json().get("name", filename)


@router.post("/api/sam/segment")
async def api_sam_segment(request: Request):
    """
    Run SAM auto-segmentation.  Returns prompt_id for WebSocket tracking.
    The workflow output is a color-coded segment map image.

    Body: {
        "image_url": str    // source image (/view URL, http URL, data URL, or filename)
    }

    Workflow: sam_segment.json
      Required nodes:
        - LoadImage node (ID configurable in param map) — receives source image
        - SAM model loader + auto-segmenter
        - SaveImage node — outputs the segment map
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    image_url = body.get("image_url")

    if not image_url:
        return JSONResponse({"error": "image_url is required"}, status_code=400)

    async with httpx.AsyncClient() as client:
        try:
            source_name = await _upload_image_flexible(client, comfyui_url, image_url,
                                                        prefix="SB_sam_src")
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload image: {e}"}, status_code=500)

        try:
            graph = load_workflow("sam_segment")
        except FileNotFoundError:
            return JSONResponse(
                {"error": "sam_segment.json workflow not found. Create it in ComfyUI "
                          "with your SAM nodes, export as API format, and place in workflows/."},
                status_code=404)
        except Exception as e:
            return JSONResponse({"error": f"Failed to load SAM workflow: {e}"}, status_code=500)

        apply_param_map(graph, "sam_segment", {"source_image": source_name})

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "sam_segment",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }


@router.post("/api/edit/remove-bg")
async def api_edit_remove_bg(request: Request):
    """
    Remove background from an image using a swappable workflow.

    Body: {
        "image_url": str    // source image (/view URL, http URL, data URL, or filename)
    }

    Workflow: bg_remove.json
      Required nodes:
        - LoadImage node (ID configurable in param map) — receives source image
        - Background removal node (RMBG, BiRefNet, InSPyReNet, etc.)
        - SaveImage node — outputs the transparent PNG
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    image_url = body.get("image_url")

    if not image_url:
        return JSONResponse({"error": "image_url is required"}, status_code=400)

    async with httpx.AsyncClient() as client:
        try:
            source_name = await _upload_image_flexible(client, comfyui_url, image_url,
                                                        prefix="SB_rmbg_src")
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload image: {e}"}, status_code=500)

        try:
            graph = load_workflow("bg_remove")
        except FileNotFoundError:
            return JSONResponse(
                {"error": "bg_remove.json workflow not found. Create it in ComfyUI "
                          "with your background removal nodes, export as API format, "
                          "and place in workflows/."},
                status_code=404)
        except Exception as e:
            return JSONResponse({"error": f"Failed to load bg removal workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "bg_remove", {"source_image": source_name})

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "bg_remove",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }
