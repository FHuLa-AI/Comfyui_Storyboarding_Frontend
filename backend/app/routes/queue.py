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
from app.workflow import load_workflow, apply_param_map, strip_krea2_control, \
    strip_controlnet, build_regions, build_attention_couple, build_regional_pass
from app.comfy_client import queue_prompt
from app.utils import comfyui_from_header, client_id_from_header, \
    preview_method_from_header, ensure_seed

router = APIRouter()


# Map model_arch values to stage suffixes for workflow selection
_MODEL_ARCH_SUFFIX = {
    "illustrious": "",       # default — no suffix
    "flux": "_flux",
    "anima": "_anima",
    "z-image": "_zimage",
    "krea2": "_krea2",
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

    # Whether the Attention Couple regional path actually engaged — echoed back
    # so the UI can warn when it silently fell back (missing ComfyUI-ppm, a stale
    # backend, or a non-illustrious/anima arch).
    ac_built = False

    try:
        graph = load_workflow(resolved_stage)
    except Exception as e:
        return JSONResponse({"error": f"Failed to load workflow: {e}"}, status_code=500)

    async with httpx.AsyncClient() as client:
        # Conditioning maps (pose composite / scene depth): LoadImage needs a
        # plain input/ filename, but these arrive as data URLs (builder
        # composites) or /view output URLs (preprocess extractions).
        # _upload_image_flexible handles data:/view/http and passes plain
        # filenames through untouched.
        from app.routes.sam import _upload_image_flexible
        for attr, prefix in (("pose_image", "SB_posecomp"),
                             ("depth_image", "SB_depthmap"),
                             ("canny_image", "SB_ctrlcanny"),
                             ("base_image", "SB_base")):
            val = getattr(params, attr, None)
            if val and (val.startswith("data:") or val.startswith("/view")
                        or val.startswith("http")):
                try:
                    setattr(params, attr, await _upload_image_flexible(
                        client, comfyui_url, val, prefix=prefix))
                except Exception as e:
                    return JSONResponse(
                        {"error": f"Failed to upload {attr.replace('_', ' ')}: {e}"},
                        status_code=500)

        # Regional prompting masks: each region carries a white-on-black mask
        # (data URL from the builder) → upload like the control maps.
        regions = getattr(params, "regions", None)
        if isinstance(regions, list):
            for region in regions:
                mask = region.get("mask") if isinstance(region, dict) else None
                if mask and (mask.startswith("data:") or mask.startswith("/view")
                             or mask.startswith("http")):
                    try:
                        region["mask"] = await _upload_image_flexible(
                            client, comfyui_url, mask, prefix="SB_region")
                    except Exception as e:
                        return JSONResponse(
                            {"error": f"Failed to upload region mask: {e}"},
                            status_code=500)

        # Seed convention: -1 is resolved EXPLICITLY here (and echoed back).
        # rgthree Seed nodes tolerated -1, but plain-KSampler archs (krea2)
        # reject it — and an unresolved -1 was never reproducible anyway.
        if getattr(params, "seed", None) is not None and params.seed < 0:
            params.seed = ensure_seed(params.seed)

        apply_param_map(graph, resolved_stage, params)
        # Regional pass (phase 2): pose/depth CN branches preprocess the
        # APPROVED base image in-graph; latent = VAEEncode(base). Must run
        # BEFORE the strips (it flags its rewired branches kept) and before
        # build_regions. No-op without params.base_image.
        build_regional_pass(graph, params)
        # Regional/masked prompting: splice ConditioningSetMask/Combine onto the
        # base positive (node 29). No-op when no regions. Model-agnostic.
        build_regions(graph, params)
        # No depth map → drop the optional krea2 control branch (no-op for
        # graphs without the facok nodes).
        strip_krea2_control(graph, params)
        # No control map(s) → drop the optional union-ControlNet branch
        # (SDXL/Z-Image/Flux firstpass; no-op for graphs without it).
        strip_controlnet(graph, params)
        # Regional prompting via Attention Couple (illustrious/anima) — runs
        # AFTER the strips so the guider's positive is final. No-op otherwise.
        ac_built = build_attention_couple(graph, params)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    result = {
        "stage": stage,
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
        "seed": getattr(params, "seed", None),
        "attention_couple_built": bool(ac_built),
    }

    # Return the latent prefix so the frontend can pass it to step 2
    if latent_prefix:
        result["latent_prefix"] = latent_prefix

    return result
