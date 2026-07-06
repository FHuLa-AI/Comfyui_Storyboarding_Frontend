"""
Reference preprocessing + vid2vid (phases 4 + 6).

  POST /api/preprocess/{kind}   kind ∈ pose | depth | lineart | canny
      { image_url, resolution?, low_threshold?, high_threshold? }
      → { prompt_id, client_id, stage }

  POST /api/video/vid2vid
      { video_url, positive_prompt?, negative_prompt?, seed?, denoise? }
      → { prompt_id, client_id, stage, seed }

Both follow the swappable-workflow pattern (see sam.py): starter workflows
are bundled (workflows/preprocess_*.json — requires comfyui_controlnet_aux);
vid2vid is engine-specific so the user supplies workflows/vid2vid.json or
binds a workflow via the feature slot. The runtime switch (workflow.py)
applies here too — a bound slot replaces the bundled file automatically.
"""
import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.workflow import load_workflow, apply_param_map
from app.comfy_client import queue_prompt
from app.utils import comfyui_from_header, client_id_from_header, \
    preview_method_from_header, ensure_seed
from app.routes.sam import _upload_image_flexible
from app.routes.custom_workflows import _upload_media_flexible

router = APIRouter()

PREPROCESS_KINDS = {"pose", "depth", "lineart", "canny"}


@router.post("/api/preprocess/{kind}")
async def api_preprocess(request: Request, kind: str):
    if kind not in PREPROCESS_KINDS:
        return JSONResponse(
            {"error": f"Unknown preprocessor '{kind}'. "
                      f"Available: {sorted(PREPROCESS_KINDS)}"}, status_code=400)

    body = await request.json()
    image_url = body.get("image_url")
    if not image_url:
        return JSONResponse({"error": "image_url is required"}, status_code=400)

    stage = f"preprocess_{kind}"
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)

    async with httpx.AsyncClient() as client:
        try:
            source_name = await _upload_image_flexible(
                client, comfyui_url, image_url, prefix=f"SB_prep_{kind}")
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload image: {e}"}, status_code=500)

        try:
            graph = load_workflow(stage)
        except FileNotFoundError:
            return JSONResponse(
                {"error": f"{stage}.json not found. The bundled starter needs the "
                          "comfyui_controlnet_aux node pack — or export your own "
                          "preprocessor workflow and bind it via the feature slot."},
                status_code=404)
        except Exception as e:
            return JSONResponse({"error": f"Failed to load workflow: {e}"}, status_code=500)

        params = {"source_image": source_name}
        for key in ("resolution", "low_threshold", "high_threshold"):
            if body.get(key) is not None:
                params[key] = body[key]
        apply_param_map(graph, stage, params)

        try:
            qr = await queue_prompt(client, comfyui_url, graph,
                                    client_id=shared_client_id,
                                    preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {"stage": stage, "prompt_id": qr["prompt_id"], "client_id": qr["client_id"]}


@router.post("/api/video/vid2vid")
async def api_vid2vid(request: Request):
    body = await request.json()
    video_url = body.get("video_url")
    if not video_url:
        return JSONResponse({"error": "video_url is required"}, status_code=400)

    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)

    async with httpx.AsyncClient() as client:
        try:
            video_name = await _upload_media_flexible(
                client, comfyui_url, video_url, prefix="SB_v2v", is_video=True)
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload video: {e}"}, status_code=500)

        try:
            graph = load_workflow("vid2vid")
        except FileNotFoundError:
            return JSONResponse(
                {"error": "No vid2vid workflow configured. Build one in ComfyUI "
                          "(video input → restyle → video output), export in API "
                          "format, and bind it to the vid2vid feature slot in "
                          "Settings (or place it as workflows/vid2vid.json)."},
                status_code=404)
        except Exception as e:
            return JSONResponse({"error": f"Failed to load workflow: {e}"}, status_code=500)

        # Seed is ALWAYS resolved explicitly (-1 → real seed) and echoed back.
        seed = ensure_seed(body.get("seed"))
        params = {"source_video": video_name, "seed": seed}
        for key in ("positive_prompt", "negative_prompt", "denoise"):
            if body.get(key) is not None:
                params[key] = body[key]
        apply_param_map(graph, "vid2vid", params)

        try:
            qr = await queue_prompt(client, comfyui_url, graph,
                                    client_id=shared_client_id,
                                    preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {"stage": "vid2vid", "prompt_id": qr["prompt_id"],
            "client_id": qr["client_id"], "seed": seed}
