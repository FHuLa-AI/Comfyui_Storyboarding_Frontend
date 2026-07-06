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
        # Honor the ACTUAL mime type — mislabeling webp/avif bytes as PNG can
        # make ComfyUI's upload validation fail with a 500.
        mime = header[5:].split(";")[0].strip() or "image/png"
        ext_map = {"image/jpeg": ".jpg", "image/jpg": ".jpg", "image/png": ".png",
                   "image/webp": ".webp", "image/avif": ".avif", "image/gif": ".gif"}
        ext = ext_map.get(mime, ".png")
        content_type = mime if mime in ext_map else "image/png"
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


def build_sam_params(body: dict, source_name: str) -> dict:
    """
    Assemble the sam_segment param dict from a request body. Pure — unit
    tested. Points arrive as [{"x": .., "y": ..}, ...] in SOURCE-image
    pixels and are serialized to the JSON-string format SAM3_Detect expects;
    absent values stay absent so the workflow's own defaults apply.
    """
    import json as _json

    params = {"source_image": source_name}
    prompt = (body.get("prompt") or "").strip()
    if prompt:
        params["prompt"] = prompt

    for body_key, param_key in (("positive_points", "positive_coords"),
                                ("negative_points", "negative_coords")):
        pts = body.get(body_key)
        if pts:
            params[param_key] = _json.dumps(
                [{"x": int(round(p["x"])), "y": int(round(p["y"]))} for p in pts])

    if body.get("threshold") is not None:
        params["threshold"] = float(body["threshold"])
    if body.get("individual_masks") is not None:
        params["individual_masks"] = bool(body["individual_masks"])
    return params


def strip_conditioning_for_points(graph: dict, params: dict) -> bool:
    """
    SAM3_Detect runs text and point prompts as SEPARATE paths and unions the
    masks — points never refine a text detection. Points select ONE subject.
    So when the request has points but no prompt, drop the text-conditioning
    link from any SAM3_Detect node, otherwise the workflow's baked-in prompt
    ("person") would add everyone back. Pure — unit tested.
    """
    has_points = "positive_coords" in params or "negative_coords" in params
    if not has_points or "prompt" in params:
        return False
    changed = False
    for node in graph.values():
        if isinstance(node, dict) and node.get("class_type") == "SAM3_Detect" \
                and "conditioning" in node.get("inputs", {}):
            del node["inputs"]["conditioning"]
            changed = True
    return changed


@router.post("/api/sam/segment")
async def api_sam_segment(request: Request):
    """
    Promptable segmentation (SAM 3.1 bundled). Returns prompt_id for
    WebSocket tracking. With the bundled workflow the output is one RGBA
    cutout image per detected instance.

    Body: {
        "image_url": str,             // /view URL, http URL, data URL, or filename
        "prompt": str?,               // concept prompt, e.g. "person" or "cat, person:3"
        "positive_points": [{x,y}]?,  // refine: include these spots (source px)
        "negative_points": [{x,y}]?,  // refine: exclude these spots (source px)
        "threshold": float?,          // detection confidence (default 0.5)
        "individual_masks": bool?     // one output per instance (default true)
    }

    Workflow: sam_segment.json (swappable via the feature slot)
      Bundled: LoadImage 1 → ckpt 2 → CLIPTextEncode 3 → SAM3_Detect 4 →
      JoinImageWithAlpha 5 → SaveImage 9. Needs an up-to-date ComfyUI with
      native SAM 3.1 and sam3.1_multiplex_fp16.safetensors in checkpoints.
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

        sam_params = build_sam_params(body, source_name)
        apply_param_map(graph, "sam_segment", sam_params)
        strip_conditioning_for_points(graph, sam_params)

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
