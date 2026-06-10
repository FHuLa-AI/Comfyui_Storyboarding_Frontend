"""
POST /api/video/prompt       – Generate an LTX video prompt via Ollama (step 1).
POST /api/video/single       – Generate a video clip from a single shot image (step 2).
POST /api/video/transition   – Generate a transition video between two shot images.
POST /api/video/wan-svi-chain – Wan SVI chained multi-shot video.
POST /api/video/ltx-chain    – LTX 2.3 sequenced multi-shot video (WhatDreamsCost nodes).

Prompt generation:
  1. Upload shot image to ComfyUI input/
  2. Load the video_prompt workflow (Ollama → LTX prompt)
  3. Queue and return prompt_id — frontend polls history for text output

Video generation:
  1. Upload the shot image(s) from ComfyUI output/ to input/
  2. Load the appropriate workflow
  3. Inject params (prompt, seed, dimensions, frames, etc.)
  4. Queue the workflow and return immediately
     — frontend tracks progress via ComfyUI WebSocket, same as image gen
"""
import uuid
import random
import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.config import WORKFLOW_FILES, VIDEO_DEFAULTS, PROMPT_DEFAULTS, WAN_SVI_DEFAULTS
from app.models import VideoParams, PromptGenParams
from app.workflow import load_workflow, apply_param_map
from app.comfy_client import queue_prompt
from app.utils import comfyui_from_header, client_id_from_header, preview_method_from_header
from app.wan_svi_builder import build_segment_workflows, WAN_SVI_DEFAULTS as WAN_BUILDER_DEFAULTS
from app.ltx_chain_builder import build_ltx_chain, LTX_CHAIN_DEFAULTS


router = APIRouter()


async def _upload_image_to_input(client: httpx.AsyncClient, comfyui_url: str,
                                  image_url: str) -> str:
    """
    Download an image from ComfyUI /view (or a full URL) and re-upload to
    ComfyUI input/ so LoadImage can reference it by filename.
    Returns the uploaded filename.
    """
    # If it's a /view path, prepend the ComfyUI base URL
    if image_url.startswith("/view"):
        dl_url = f"{comfyui_url}{image_url}"
    elif image_url.startswith("http"):
        dl_url = image_url
    else:
        # Assume it's already a filename in input/ — no upload needed
        return image_url

    dl = await client.get(dl_url, timeout=60)
    dl.raise_for_status()

    # Generate a unique filename to avoid collisions
    ext = ".png"
    if "jpeg" in dl.headers.get("content-type", "") or "jpg" in dl_url:
        ext = ".jpg"
    filename = f"SB_video_input_{uuid.uuid4().hex[:8]}{ext}"

    content_type = dl.headers.get("content-type", "image/png")
    files = {"image": (filename, dl.content, content_type)}
    data = {"overwrite": "true"}
    up = await client.post(f"{comfyui_url}/upload/image", files=files, data=data, timeout=60)
    up.raise_for_status()
    result = up.json()
    return result.get("name", filename)


@router.post("/api/video/prompt")
async def api_video_prompt(request: Request):
    """
    Generate an LTX video prompt via Ollama vision model.
    Step 1 of the two-step video flow: generates the text prompt that
    the user can review/edit before generating the actual video.

    Body: {
        "image_url": str,              // shot image (ComfyUI /view URL or filename)
        "keywords": str,               // keywords / direction for the prompt
        "ollama_url": str?,            // Ollama server URL
        "ollama_model": str?,          // Ollama model name
        "ollama_seed": int?,
        "ollama_temperature": float?,
        "resize_width": int?,          // resize image before sending to Ollama
        "resize_height": int?
    }

    Returns: { stage, prompt_id, client_id, output_node }
    Frontend polls /api/history/{prompt_id} and reads the generated text
    from raw[prompt_id].outputs[output_node].text
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    image_url = body.get("image_url")
    keywords = body.get("keywords", "")

    if not image_url:
        return JSONResponse({"error": "image_url is required"}, status_code=400)
    if not keywords:
        return JSONResponse({"error": "keywords is required"}, status_code=400)

    params_dict = {
        "keywords": keywords,
    }
    for key, default in PROMPT_DEFAULTS.items():
        params_dict[key] = body.get(key, default)
    # Optional overrides
    for key in ("ollama_url", "ollama_model", "system_prompt", "resize_width", "resize_height"):
        if body.get(key):
            params_dict[key] = body[key]

    # Handle seed: Ollama doesn't accept -1; disable seed when random
    seed_val = params_dict.get("ollama_seed", -1)
    if seed_val is None or seed_val < 0:
        params_dict["ollama_seed"] = 0
        params_dict["ollama_enable_seed"] = False
    else:
        params_dict["ollama_enable_seed"] = True

    params = PromptGenParams(**params_dict)

    async with httpx.AsyncClient() as client:
        try:
            uploaded_name = await _upload_image_to_input(client, comfyui_url, image_url)
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload image: {e}"}, status_code=500)

        params.source_image = uploaded_name

        try:
            graph = load_workflow("video_prompt")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load video_prompt workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "video_prompt", params)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "video_prompt",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
        "output_node": "9",  # ShowText node — frontend reads text from here
    }


@router.post("/api/video/single")
async def api_video_single(request: Request):
    """
    Generate a video clip from a single shot image.
    Queues the workflow and returns immediately — frontend tracks via WebSocket.

    Body: {
        "image_url": str,          // ComfyUI /view URL or filename
        "positive_prompt": str,
        "negative_prompt": str?,
        "seed": int?,
        "width": int?,
        "height": int?,
        "length": int?,            // frame count
        "steps": int?,
        "cfg": float?,
        "frame_rate": int?,
        "ltx_model": str?
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    image_url = body.get("image_url")

    if not image_url:
        return JSONResponse({"error": "image_url is required"}, status_code=400)

    # Apply defaults
    params_dict = {}
    for key, default in VIDEO_DEFAULTS.items():
        params_dict[key] = body.get(key, default)
    params_dict["positive_prompt"] = body.get("positive_prompt", "")
    params_dict["negative_prompt"] = body.get("negative_prompt",
                                               "text, subtitles, logo, low quality, distorted, bad anatomy, oversaturated, pixelated, low resolution, grainy, compression artifacts, jpeg artifacts, glitches, watermark, signature, copyright, distortedsound, saturated sound, loud sound, deformed facial features, asymmetrical face, missing facial features, extra limbs, disfigured hands, blurry teeth, disfigured teeth")
    # Override model if provided (UNETLoader now, not GGUF-only)
    ltx_model = body.get("ltx_model", "")
    if ltx_model:
        params_dict["ltx_model"] = ltx_model

    # RandomNoise nodes require seed >= 0; generate random if -1 or negative
    seed = params_dict.get("seed", -1)
    if seed is None or seed < 0:
        params_dict["seed"] = random.randint(0, 2**53)

    params = VideoParams(**params_dict)

    async with httpx.AsyncClient() as client:
        # Upload the shot image to ComfyUI input/
        try:
            uploaded_name = await _upload_image_to_input(client, comfyui_url, image_url)
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload image: {e}"}, status_code=500)

        params.start_image = uploaded_name

        # Load and configure the workflow
        try:
            graph = load_workflow("video_single")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load video_single workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "video_single", params)

        # Queue it — frontend handles progress via WebSocket
        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "video_single",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }


@router.post("/api/video/transition")
async def api_video_transition(request: Request):
    """
    Generate a transition video between two shot images.
    Queues the workflow and returns immediately — frontend tracks via WebSocket.

    Body: {
        "start_image_url": str,    // Shot A image (ComfyUI /view URL or filename)
        "end_image_url": str,      // Shot B image (ComfyUI /view URL or filename)
        "positive_prompt": str,
        "negative_prompt": str?,
        "seed": int?,
        "width": int?,
        "height": int?,
        "length": int?,
        "steps": int?,
        "cfg": float?,
        "frame_rate": int?,
        "ltx_model": str?
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    start_url = body.get("start_image_url")
    end_url = body.get("end_image_url")

    if not start_url or not end_url:
        return JSONResponse({"error": "start_image_url and end_image_url are required"},
                            status_code=400)

    # Apply defaults
    params_dict = {}
    for key, default in VIDEO_DEFAULTS.items():
        params_dict[key] = body.get(key, default)
    params_dict["positive_prompt"] = body.get("positive_prompt", "")
    params_dict["negative_prompt"] = body.get("negative_prompt",
                                               "blurry, low quality, still frame, frames, watermark, overlay, titles, has blurbox, has subtitles")
    ltx_model = body.get("ltx_model", "")
    if ltx_model:
        params_dict["ltx_model"] = ltx_model

    # RandomNoise nodes require seed >= 0
    seed = params_dict.get("seed", -1)
    if seed is None or seed < 0:
        params_dict["seed"] = random.randint(0, 2**53)

    params = VideoParams(**params_dict)

    async with httpx.AsyncClient() as client:
        # Upload both images to ComfyUI input/
        try:
            start_name = await _upload_image_to_input(client, comfyui_url, start_url)
            end_name = await _upload_image_to_input(client, comfyui_url, end_url)
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload images: {e}"}, status_code=500)

        params.start_image = start_name
        params.end_image = end_name

        # Load and configure the workflow
        try:
            graph = load_workflow("video_transition")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load video_transition workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "video_transition", params)

        # Queue it — frontend handles progress via WebSocket
        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "video_transition",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }


@router.post("/api/video/wan-svi-chain")
async def api_wan_svi_chain(request: Request):
    """
    Generate a Wan SVI video segment (template-based, per-segment approach).

    The frontend drives the chain: call this once per segment, passing
    segment_index=0, then 1, etc.  Each segment saves its cut latent
    via SaveLatent; the next segment loads it via LoadLatent.

    This mirrors the image first-pass / second-pass pattern where the
    frontend queues each step and waits for completion.

    Body: {
        "shot_image_urls": [str, ...],   // Ordered shot images (min 1)
        "segment_prompts": [str, ...],   // Per-segment prompts
        "negative_prompt": str?,
        "single_shot_mode": str?,        // null | "first_frame" | "last_frame"
        "seed": int?,
        "segment_index": int?,           // Which segment to queue (default 0)
        "uploaded_filenames": [str, ...]?,  // Re-use filenames from prior segment call
        "segment_lengths": [int, ...]?,
        "megapixels": float?,
        "length": int?,
        "high_steps": int?,
        "low_steps": int?,
        "cfg": float?,
        "motion_latent_count": int?,
        "slots_to_cut": int?,
        "frame_rate": int?,
        "crf": int?,
        "high_noise_unet": str?,
        "low_noise_unet": str?
    }

    Returns: {
        stage, prompt_id, client_id, segment_index, num_segments,
        uploaded_filenames, output_node
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    shot_urls = body.get("shot_image_urls", [])
    segment_prompts = body.get("segment_prompts", [])
    single_shot_mode = body.get("single_shot_mode", None)
    segment_index = body.get("segment_index", 0)

    # Validation
    if len(shot_urls) < 1:
        return JSONResponse({"error": "Need at least 1 shot image"},
                            status_code=400)

    if len(shot_urls) == 1:
        if single_shot_mode not in ("first_frame", "last_frame"):
            return JSONResponse(
                {"error": "single_shot_mode must be 'first_frame' or 'last_frame' for single-shot"},
                status_code=400)
        if len(segment_prompts) < 1 or not segment_prompts[0].strip():
            return JSONResponse({"error": "segment_prompts[0] is required for single-shot"},
                                status_code=400)
    else:
        expected = len(shot_urls) - 1
        if len(segment_prompts) < expected:
            return JSONResponse(
                {"error": f"Need {expected} segment_prompts for {len(shot_urls)} shots, got {len(segment_prompts)}"},
                status_code=400)
        segment_prompts = segment_prompts[:expected]

    # Build settings dict from request body, falling back to defaults
    settings = {}
    for key in WAN_BUILDER_DEFAULTS:
        if body.get(key) is not None:
            settings[key] = body[key]

    # Handle seed
    seed = body.get("seed", -1)
    if seed is None or seed < 0:
        seed = random.randint(0, 2**53)

    negative_prompt = body.get("negative_prompt", None)
    segment_lengths = body.get("segment_lengths", None)

    async with httpx.AsyncClient() as client:
        # Re-use uploaded filenames from prior segment call, or upload now
        uploaded_filenames = body.get("uploaded_filenames", None)
        if not uploaded_filenames:
            uploaded_filenames = []
            try:
                for url in shot_urls:
                    filename = await _upload_image_to_input(client, comfyui_url, url)
                    uploaded_filenames.append(filename)
            except Exception as e:
                return JSONResponse({"error": f"Failed to upload images: {e}"},
                                    status_code=500)

        # Build all segment workflows (pure computation, fast)
        try:
            workflows = build_segment_workflows(
                shot_filenames=uploaded_filenames,
                segment_prompts=segment_prompts,
                negative_prompt=negative_prompt,
                seed=seed,
                settings=settings if settings else None,
                single_shot_mode=single_shot_mode,
                segment_lengths=segment_lengths,
            )
        except Exception as e:
            return JSONResponse({"error": f"Failed to build SVI segment workflow: {e}"},
                                status_code=500)

        num_segments = len(workflows)
        if segment_index >= num_segments:
            return JSONResponse(
                {"error": f"segment_index {segment_index} out of range (have {num_segments} segments)"},
                status_code=400)

        # Queue the requested segment
        graph = workflows[segment_index]
        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "wan_svi_segment",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
        "segment_index": segment_index,
        "num_segments": num_segments,
        "uploaded_filenames": uploaded_filenames,
        "output_node": "video_output",
    }


@router.post("/api/video/ltx-chain")
async def api_ltx_chain(request: Request):
    """
    Generate a sequenced LTX 2.3 video from shot images using
    WhatDreamsCost LTXSequencer — single denoise pass with guide
    images at calculated frame positions.

    Body: {
        "shot_image_urls": [str, ...],   // Ordered shot images (min 1)
        "prompt": str,                   // Text prompt for the entire video
        "negative_prompt": str?,         // Optional negative prompt
        "single_shot_mode": str?,        // null | "first_frame" | "last_frame"
        "seed": int?,                    // Base seed (-1 = random)
        "segment_lengths": [int, ...],   // Per-segment frame counts (optional)
        "width": int?,
        "height": int?,
        "frame_rate": int?,
        "cfg": float?,
        "sigmas": str?,
        "unet_name": str?,
        "lora_1_name": str?,
        "lora_1_strength": float?,
        "lora_2_name": str?,
        "lora_2_strength": float?
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    shot_urls = body.get("shot_image_urls", [])
    prompt = body.get("prompt", "")
    single_shot_mode = body.get("single_shot_mode", None)

    # Validation
    if len(shot_urls) < 1:
        return JSONResponse({"error": "Need at least 1 shot image"}, status_code=400)
    if not prompt.strip():
        return JSONResponse({"error": "prompt is required"}, status_code=400)

    if len(shot_urls) == 1:
        if single_shot_mode not in ("first_frame", "last_frame"):
            return JSONResponse(
                {"error": "single_shot_mode must be 'first_frame' or 'last_frame' for single-shot"},
                status_code=400)

    # Build settings dict from request body
    settings = {}
    for key in LTX_CHAIN_DEFAULTS:
        if body.get(key) is not None:
            settings[key] = body[key]

    # Handle seed
    seed = body.get("seed", -1)
    if seed is None or seed < 0:
        seed = random.randint(0, 2**53)

    negative_prompt = body.get("negative_prompt", None)
    segment_lengths = body.get("segment_lengths", None)

    async with httpx.AsyncClient() as client:
        # Upload all shot images to ComfyUI input/
        uploaded_filenames = []
        try:
            for url in shot_urls:
                filename = await _upload_image_to_input(client, comfyui_url, url)
                uploaded_filenames.append(filename)
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload images: {e}"},
                                status_code=500)

        # Build workflow from template
        try:
            graph = build_ltx_chain(
                shot_filenames=uploaded_filenames,
                prompt=prompt,
                negative_prompt=negative_prompt,
                seed=seed,
                settings=settings if settings else None,
                segment_lengths=segment_lengths,
                single_shot_mode=single_shot_mode,
            )
        except Exception as e:
            return JSONResponse({"error": f"Failed to build LTX chain workflow: {e}"},
                                status_code=500)

        # Queue the workflow
        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "ltx_chain",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
        "num_shots": len(shot_urls),
        "total_frames": sum(segment_lengths) if segment_lengths else None,
        "output_node": "75",
    }
