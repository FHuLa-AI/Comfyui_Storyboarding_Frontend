"""
POST /api/refine – Run refinement steps (2 and/or 3) for an image that was
generated in step 1.

The endpoint:
  1. Re-runs step 1 with the same seed+params to reproduce the latent
     (SaveLatent node 200 saves it to output/)
  2. Copies the latent file from output/ to input/ so LoadLatent can find it
  3. Queues step 2 (secondpass) which loads the latent via LoadLatent node 201
  4. After step 2 completes, uploads the output image to ComfyUI's input/
  5. Queues step 3 (thirdpass) which loads the image via LoadImage node 202

Returns all step outputs as they complete via the history endpoint.
This is a non-blocking endpoint that returns immediately after queuing step 1.
The frontend tracks progress via WebSocket and polls for results.

Alternatively, for a simpler approach:
  - Queue only step 2 or step 3 individually with the required file references.
"""
import uuid
import asyncio
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
import httpx

from app.config import WORKFLOW_FILES
from app.models import RunPayload, StageParams
from app.workflow import (
    load_workflow, apply_param_map, build_detailers,
    build_regions, build_attention_couple, build_regional_pass,
    build_regional_upscale, strip_controlnet, strip_krea2_control,
    build_mask_debug,
)
from app.comfy_client import queue_prompt, poll_for_images
from app.utils import comfyui_from_header, client_id_from_header, \
    preview_method_from_header, ensure_seed


def _resolve_seed(params) -> None:
    """Seed convention: -1 resolves EXPLICITLY before injection — plain
    KSampler archs (krea2) reject negative seeds."""
    if getattr(params, "seed", None) is not None and params.seed < 0:
        params.seed = ensure_seed(params.seed)


async def _prepare_regional(graph, params, client, comfyui_url,
                            first_pass=False) -> None:
    """
    Regional shots (params.regions): upload the region masks (data URLs from
    the stored shot params) and rebuild the regional conditioning on THIS
    graph — refine's samplers must keep the per-character separation + LoRA
    hooks (reference phase 3), not run regional-blind (2026-07-06 rework).
    ``first_pass=True`` (the legacy full-rerun path) additionally re-uploads
    the approved base image, rebuilds the base-CN regional pass, and applies
    the control strips — full parity with /api/queue so the reproduced
    latent matches the original generation.
    No-ops harmlessly for non-regional shots.
    """
    from app.routes.sam import _upload_image_flexible
    regions = getattr(params, "regions", None)
    if isinstance(regions, list):
        for region in regions:
            mask = region.get("mask") if isinstance(region, dict) else None
            if mask and (mask.startswith("data:") or mask.startswith("/view")
                         or mask.startswith("http")):
                region["mask"] = await _upload_image_flexible(
                    client, comfyui_url, mask, prefix="SB_region")
    if first_pass:
        base = getattr(params, "base_image", None)
        if base and (base.startswith("data:") or base.startswith("/view")
                     or base.startswith("http")):
            params.base_image = await _upload_image_flexible(
                client, comfyui_url, base, prefix="SB_base")
        build_regional_pass(graph, params)
        strip_krea2_control(graph, params)
        strip_controlnet(graph, params)
    build_regions(graph, params)
    build_attention_couple(graph, params)

router = APIRouter()


async def _copy_output_to_input(client: httpx.AsyncClient, comfyui_url: str,
                                 filename: str, subfolder: str = "",
                                 file_type: str = "output") -> str:
    """
    Download a file from ComfyUI output/ and re-upload it to input/
    so LoadImage/LoadLatent can find it.
    Returns the uploaded filename.
    """
    # Download from /view
    params = {"filename": filename, "type": file_type}
    if subfolder:
        params["subfolder"] = subfolder
    dl = await client.get(f"{comfyui_url}/view", params=params, timeout=60)
    dl.raise_for_status()

    # Upload to input/
    content_type = dl.headers.get("content-type", "application/octet-stream")
    files = {"image": (filename, dl.content, content_type)}
    data = {"overwrite": "true"}
    up = await client.post(f"{comfyui_url}/upload/image", files=files, data=data, timeout=60)
    up.raise_for_status()
    result = up.json()
    return result.get("name", filename)


async def _extract_output_files(client: httpx.AsyncClient, comfyui_url: str,
                                 prompt_id: str, node_ids: list) -> dict:
    """
    From ComfyUI history, extract output filenames for specific node IDs.
    Returns {node_id: {"filename": str, "subfolder": str, "type": str}}
    """
    r = await client.get(f"{comfyui_url}/history/{prompt_id}", timeout=30)
    r.raise_for_status()
    hist = r.json()
    entry = hist.get(prompt_id, {})
    outputs = entry.get("outputs", {})

    result = {}
    for nid in node_ids:
        node_out = outputs.get(str(nid), {})
        # Check for images
        images = node_out.get("images", [])
        if images:
            result[str(nid)] = images[0]  # first image
        # Check for latents (SaveLatent outputs)
        latents = node_out.get("latents", [])
        if latents:
            result[str(nid)] = latents[0]  # first latent
    return result


@router.post("/api/refine")
async def api_refine(request: Request, payload: RunPayload):
    """
    Run refinement on an existing step-1 generation.
    Expects params to contain the same seed + mappings used for the original generation.
    Steps: re-run step 1 (to save latent) → step 2 → step 3.
    Returns immediately with prompt_id and client_id for step 1.
    The frontend should poll /api/refine/status/{refine_id} for progress.
    """
    params = payload.params
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)

    refine_id = uuid.uuid4().hex[:12]
    latent_prefix = f"SB_latent/{refine_id}"

    # Inject the latent save prefix
    params.save_latent_prefix = latent_prefix

    # Queue step 1 to regenerate and save latent
    try:
        graph = load_workflow("image_first")
    except Exception as e:
        return JSONResponse({"error": f"Failed to load step 1 workflow: {e}"}, status_code=500)

    _resolve_seed(params)
    apply_param_map(graph, "image_first", params)

    async with httpx.AsyncClient() as client:
        # Regional/control parity with /api/queue — the reproduced latent must
        # match the original generation (base-CN pass, regions, AC, strips).
        try:
            await _prepare_regional(graph, params, client, comfyui_url,
                                    first_pass=True)
        except Exception as e:
            return JSONResponse({"error": f"Failed to prepare regional refine: {e}"},
                                status_code=500)
        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error queuing step 1: {e}"}, status_code=502)

    return {
        "refine_id": refine_id,
        "step": 1,
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
        "latent_prefix": latent_prefix,
    }


@router.post("/api/refine/step2")
async def api_refine_step2(request: Request):
    """
    Queue step 2 after step 1 has completed.
    Body: { "step1_prompt_id": str, "params": StageParams, "latent_prefix": str }
    The latent file from step 1's SaveLatent is copied to input/ then loaded.
    """
    body = await request.json()
    step1_prompt_id = body.get("step1_prompt_id")
    latent_prefix = body.get("latent_prefix")
    params_dict = body.get("params", {})
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)

    if not step1_prompt_id or not latent_prefix:
        return JSONResponse({"error": "step1_prompt_id and latent_prefix required"}, status_code=400)

    params = StageParams(**params_dict)

    async with httpx.AsyncClient() as client:
        # Find the latent file saved by step 1 (node 200 = SaveLatent)
        outputs = await _extract_output_files(client, comfyui_url, step1_prompt_id, ["200"])
        latent_info = outputs.get("200")

        if not latent_info:
            return JSONResponse({"error": "Could not find latent output from step 1. "
                                "Check that SaveLatent node 200 exists in the firstpass workflow."},
                                status_code=404)

        latent_filename = latent_info.get("filename", "")
        latent_subfolder = latent_info.get("subfolder", "")
        latent_type = latent_info.get("type", "output")

        # Copy latent from output/ to input/ so LoadLatent can find it
        try:
            uploaded_name = await _copy_output_to_input(
                client, comfyui_url, latent_filename, latent_subfolder, latent_type
            )
        except Exception as e:
            return JSONResponse({"error": f"Failed to copy latent to input: {e}"}, status_code=500)

        # Set the latent filename for step 2's LoadLatent node
        params.latent_filename = uploaded_name

        # Resolve the arch-specific secondpass workflow (mirrors the firstpass
        # selection). Illustrious/SDXL → "image_second" (no suffix).
        _ARCH_SUFFIX = {"flux": "_flux", "anima": "_anima", "z-image": "_zimage",
                        "krea2": "_krea2"}
        # Regional detail shots run the composition-safe DETAIL stage instead: it
        # decodes the step-1 Attention Couple latent and runs ONLY the per-character
        # detailers — no LatentUpscaleBy / global re-diffusion (which re-imagines
        # the whole frame and collapses the regional composition). image_secondpass
        # is left untouched for its own hires-refine purpose. illustrious only (the
        # arch that ships the FaceDetailer template build_detailers replaces).
        _detail = getattr(params, "detail_regions", None)
        if isinstance(_detail, list) and _detail and (params.model_arch or "") == "illustrious":
            second_stage = "image_detail"
        else:
            second_stage = "image_second" + _ARCH_SUFFIX.get(params.model_arch or "", "")

        # Queue step 2
        try:
            graph = load_workflow(second_stage)
        except Exception as e:
            return JSONResponse({"error": f"Failed to load step 2 workflow: {e}"}, status_code=500)

        _resolve_seed(params)
        apply_param_map(graph, second_stage, params)

        # Regional shots: the step-2 upscale SAMPLER keeps the per-character
        # separation + LoRA hooks (masked conds + AC patch on its model) —
        # previously it re-sampled regional-blind and washed identity before
        # the detailers repaired it (2026-07-06 rework). Runs BEFORE
        # build_detailers (the per-char detailer chain replaces the shipped
        # FaceDetailers afterwards, on its own per-char stacks).
        try:
            await _prepare_regional(graph, params, client, comfyui_url)
        except Exception as e:
            return JSONResponse({"error": f"Failed to prepare regional step 2: {e}"},
                                status_code=500)

        # Per-character detail-pass masks arrive as data URLs (builder
        # silhouettes) — upload to ComfyUI input/ so each DetailerForEach's
        # LoadImage can find them, exactly like the first-pass region masks
        # (queue.py). Must run BEFORE build_detailers reads region["mask"].
        detail_regions = getattr(params, "detail_regions", None)
        if isinstance(detail_regions, list):
            from app.routes.sam import _upload_image_flexible
            for region in detail_regions:
                mask = region.get("mask") if isinstance(region, dict) else None
                if mask and (mask.startswith("data:") or mask.startswith("/view")
                             or mask.startswith("http")):
                    try:
                        region["mask"] = await _upload_image_flexible(
                            client, comfyui_url, mask, prefix="SB_detailmask")
                    except Exception as e:
                        return JSONResponse(
                            {"error": f"Failed to upload detail mask: {e}"}, status_code=500)

        # Per-character detail pass (regional LoRA isolation): when the shot has
        # detail_regions, swap the whole-frame FaceDetailers for a per-character
        # DetailerForEach chain. No-op when detail_regions is empty or the arch's
        # second pass has no FaceDetailer template.
        build_detailers(graph, params)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error queuing step 2: {e}"}, status_code=502)

    return {
        "step": 2,
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }


@router.post("/api/refine/preview_masks")
async def api_refine_preview_masks(request: Request):
    """
    Debug: render the EXACT masks the identity pass will use (per character:
    the soft-subtracted identity box + the face gate) as images, without any
    sampling. Body: { "params": StageParams } where params carries
    detail_regions (data-URL masks OK) and input_image (the image refine will
    run on — /view URL or data URL OK). Returns prompt_id/client_id; the
    outputs are the mask images (SB_maskdbg/<n>_identity|face).
    """
    body = await request.json()
    params = StageParams(**body.get("params", {}))
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)

    if not getattr(params, "detail_regions", None):
        return JSONResponse({"error": "params.detail_regions required"}, status_code=400)
    if not getattr(params, "input_image", None):
        return JSONResponse({"error": "params.input_image required"}, status_code=400)

    from app.routes.sam import _upload_image_flexible
    async with httpx.AsyncClient() as client:
        try:
            img = params.input_image
            if img.startswith("data:") or img.startswith("/view") or img.startswith("http"):
                params.input_image = await _upload_image_flexible(
                    client, comfyui_url, img, prefix="SB_maskdbg_src")
            for region in params.detail_regions:
                mask = region.get("mask") if isinstance(region, dict) else None
                if mask and (mask.startswith("data:") or mask.startswith("/view")
                             or mask.startswith("http")):
                    region["mask"] = await _upload_image_flexible(
                        client, comfyui_url, mask, prefix="SB_maskdbg_m")
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload mask-debug inputs: {e}"},
                                status_code=500)

        graph = build_mask_debug(params)
        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error queuing mask debug: {e}"}, status_code=502)

    return {
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
        "count": len(params.detail_regions),
    }


@router.post("/api/refine/step3")
async def api_refine_step3(request: Request):
    """
    Queue step 3 after step 2 has completed.
    Body: { "step2_prompt_id": str, "params": StageParams }
    The output image from step 2's SaveImage is uploaded to input/ then loaded.
    """
    body = await request.json()
    step2_prompt_id = body.get("step2_prompt_id")
    params_dict = body.get("params", {})
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)

    if not step2_prompt_id:
        return JSONResponse({"error": "step2_prompt_id required"}, status_code=400)

    params = StageParams(**params_dict)

    async with httpx.AsyncClient() as client:
        # Find the output image from step 2 (node 109 = SaveImage)
        outputs = await _extract_output_files(client, comfyui_url, step2_prompt_id, ["109"])
        img_info = outputs.get("109")

        if not img_info:
            return JSONResponse({"error": "Could not find image output from step 2. "
                                "Check that SaveImage node 109 exists in the secondpass workflow."},
                                status_code=404)

        img_filename = img_info.get("filename", "")
        img_subfolder = img_info.get("subfolder", "")
        img_type = img_info.get("type", "output")

        # Upload step 2 output to input/ so LoadImage can find it
        try:
            uploaded_name = await _copy_output_to_input(
                client, comfyui_url, img_filename, img_subfolder, img_type
            )
        except Exception as e:
            return JSONResponse({"error": f"Failed to copy image to input: {e}"}, status_code=500)

        # Set the image filename for step 3's LoadImage node
        params.input_image = uploaded_name

        # Queue step 3
        try:
            graph = load_workflow("image_third")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load step 3 workflow: {e}"}, status_code=500)

        _resolve_seed(params)
        apply_param_map(graph, "image_third", params)

        # Regional shots: swap the iterative upscaler for UltimateSDUpscale
        # (2×, Linear — reference Phase3_Upscaler) FIRST so the regional
        # builders then wire the masked conds + AC patch into the upscale
        # resample. Non-regional shots keep the bundled iterative path.
        try:
            build_regional_upscale(graph, params)
            await _prepare_regional(graph, params, client, comfyui_url)
        except Exception as e:
            return JSONResponse({"error": f"Failed to prepare regional step 3: {e}"},
                                status_code=500)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error queuing step 3: {e}"}, status_code=502)

    return {
        "step": 3,
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }
