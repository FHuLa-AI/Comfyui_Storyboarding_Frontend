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

from app.config import WORKFLOW_FILES, VIDEO_DEFAULTS, PROMPT_DEFAULTS, SHOWCASE_DEFAULTS, SHOWCASE_CHUNK_FRAMES, SHOWCASE_CHUNK_LENGTH
from app.models import VideoParams, PromptGenParams
from app.workflow import load_workflow, apply_param_map
from app.comfy_client import queue_prompt
from app.utils import comfyui_from_header, client_id_from_header, preview_method_from_header
from app.wan_svi_builder import build_segment_workflows, WAN_SVI_DEFAULTS as WAN_BUILDER_DEFAULTS
from app.ltx_chain_builder import build_ltx_chain, LTX_CHAIN_DEFAULTS


router = APIRouter()

# Max value for randomized generation seeds. The rgthree "Seed" node (e.g. 1884
# in the WAN graphs) rejects values above 2**50 (1125899906842624), so cap all
# randomized seeds there — well within every sampler's accepted range.
_SEED_MAX = 2**50 - 1


async def _upload_image_to_input(client: httpx.AsyncClient, comfyui_url: str,
                                  image_url: str) -> str:
    """
    Download an image from ComfyUI /view (or a full URL) and re-upload to
    ComfyUI input/ so LoadImage can reference it by filename.
    Returns the uploaded filename.
    """
    # data: URL (e.g. a client-side canvas composite like the contact sheet) —
    # decode and upload its bytes straight to input/.
    if image_url.startswith("data:"):
        import base64
        header, _, b64 = image_url.partition(",")
        content = base64.b64decode(b64)
        ext = ".jpg" if ("jpeg" in header or "jpg" in header) else ".png"
        filename = f"SB_video_input_{uuid.uuid4().hex[:8]}{ext}"
        ct = "image/jpeg" if ext == ".jpg" else "image/png"
        files = {"image": (filename, content, ct)}
        up = await client.post(f"{comfyui_url}/upload/image",
                               files=files, data={"overwrite": "true"}, timeout=60)
        up.raise_for_status()
        return up.json().get("name", filename)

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


async def _upload_video_to_input(client: httpx.AsyncClient, comfyui_url: str,
                                 video_url: str) -> str:
    """
    Download a video from ComfyUI /view (output) and re-upload to ComfyUI input/
    so VHS_LoadVideo can reference it by filename. ComfyUI's /upload/image
    endpoint stores any uploaded file in input/ regardless of extension, which is
    how VHS picks up uploaded videos. Returns the uploaded filename.
    """
    if video_url.startswith("/view"):
        dl_url = f"{comfyui_url}{video_url}"
    elif video_url.startswith("http"):
        dl_url = video_url
    else:
        # Already a filename in input/
        return video_url

    dl = await client.get(dl_url, timeout=300)
    dl.raise_for_status()

    filename = f"SB_showcase_lowres_{uuid.uuid4().hex[:8]}.mp4"
    content_type = dl.headers.get("content-type", "video/mp4")
    files = {"image": (filename, dl.content, content_type)}
    data = {"overwrite": "true"}
    up = await client.post(f"{comfyui_url}/upload/image", files=files, data=data, timeout=120)
    up.raise_for_status()
    result = up.json()
    return result.get("name", filename)


async def _upload_latent_to_input(client: httpx.AsyncClient, comfyui_url: str,
                                  latent_ref: str) -> str:
    """
    Download a SaveLatent .latent from ComfyUI /view (output/latents) and
    re-upload it to ComfyUI input/ so LoadLatent can reference it by filename.
    ComfyUI's /upload/image endpoint stores any uploaded file in input/
    regardless of extension. Accepts a /view URL, a full http URL, or a bare
    filename (already in input/). Returns the uploaded filename.
    """
    if latent_ref.startswith("/view"):
        dl_url = f"{comfyui_url}{latent_ref}"
    elif latent_ref.startswith("http"):
        dl_url = latent_ref
    else:
        # Already a filename in input/
        return latent_ref

    dl = await client.get(dl_url, timeout=120)
    dl.raise_for_status()

    filename = f"SB_svi_prev_{uuid.uuid4().hex[:8]}.latent"
    files = {"image": (filename, dl.content, "application/octet-stream")}
    data = {"overwrite": "true"}
    up = await client.post(f"{comfyui_url}/upload/image", files=files, data=data, timeout=120)
    up.raise_for_status()
    return up.json().get("name", filename)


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

    # Handle seed: Ollama doesn't accept -1. When random is requested, pick a
    # fresh random seed each call (disabling the seed is unreliable — many
    # Ollama setups treat a missing/0 seed as deterministic, which makes a
    # failing prompt fail identically every time). Keep enable_seed on so the
    # randomized value is actually used.
    seed_val = params_dict.get("ollama_seed", -1)
    if seed_val is None or seed_val < 0:
        params_dict["ollama_seed"] = random.randint(0, 2**31 - 1)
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
        params_dict["seed"] = random.randint(0, _SEED_MAX)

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
        params_dict["seed"] = random.randint(0, _SEED_MAX)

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
        "prev_latent": str?,             // Prev segment SaveLatent (/view URL or filename); required for segment_index >= 1
        "prev_video": str?,              // Prev segment combined video (/view URL or filename); required for segment_index >= 1
        "uploaded_filenames": [str, ...]?,  // Re-use filenames from prior segment call
        "segment_lengths": [int, ...]?,
        // Setting overrides — accepted keys are exactly WAN_SVI_DEFAULTS
        // (wan_svi_builder.py); anything else is dropped:
        "length": int?,
        "width": int?,
        "height": int?,
        "steps_total": int?,
        "split_step": int?,
        "cfg_scale_start": float?,
        "cfg_scale_end": float?,
        "motion_latent_count": int?,
        "frame_rate": int?,
        "crf": int?,
        "high_noise_unet": str?,
        "low_noise_unet": str?,
        "vae_name": str?,
        "t5_name": str?
    }

    Returns: {
        stage, prompt_id, client_id, segment_index, num_segments,
        uploaded_filenames, output_node, combined_node, latent_node, endframe_node
    }
    combined_node is "30" for segment 0 (own clip) and "2326" for chain
    segments (grown combined clip); latent_node "2319" is the SaveLatent whose
    filename should be fed back as prev_latent for the next segment. endframe_node
    ("2324" seg 0 / "2328" chain) is the SaveImage of this segment's last frame.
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
        seed = random.randint(0, _SEED_MAX)

    negative_prompt = body.get("negative_prompt", None)
    segment_lengths = body.get("segment_lengths", None)

    # BranchingWildcardNode inputs (per-tag high/low WAN LoRA resolution).
    wildcard = {
        "path": body.get("wildcard_path", ""),
        "mapping": body.get("wildcard_mapping", ""),
        "lora_mapping_high": body.get("lora_mapping_high", ""),
        "lora_mapping_low": body.get("lora_mapping_low", ""),
    }

    # Previous-segment artifacts (chain segments, segment_index >= 1): the prior
    # call's SaveLatent file (node 2319) and combined video (node 2326, or 30 on
    # segment 0). Each is a /view URL or filename; re-uploaded to input/ below.
    prev_latent = body.get("prev_latent", None)
    prev_video = body.get("prev_video", None)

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

        # Chain segments (>= 1): bring the previous segment's latent + combined
        # video into ComfyUI input/ so LoadLatent (2322) and VHS_LoadVideo (2325)
        # can reference them by filename.
        prev_latent_name = None
        prev_video_name = None
        if segment_index >= 1:
            if not prev_latent or not prev_video:
                return JSONResponse(
                    {"error": "prev_latent and prev_video are required for segment_index >= 1"},
                    status_code=400)
            try:
                prev_latent_name = await _upload_latent_to_input(client, comfyui_url, prev_latent)
                prev_video_name = await _upload_video_to_input(client, comfyui_url, prev_video)
            except Exception as e:
                return JSONResponse(
                    {"error": f"Failed to upload previous-segment artifacts: {e}"},
                    status_code=500)

        # Build the requested segment's workflow (pure computation, fast).
        # segment 0 → Gen-2 base graph; segment >= 1 → Gen-3 chain graph that
        # continues from prev_latent + prev_video.
        try:
            workflows = build_segment_workflows(
                shot_filenames=uploaded_filenames,
                segment_prompts=segment_prompts,
                negative_prompt=negative_prompt,
                seed=seed,
                settings=settings if settings else None,
                single_shot_mode=single_shot_mode,
                segment_lengths=segment_lengths,
                wildcard=wildcard,
                segment_index=segment_index,
                prev_latent=prev_latent_name,
                prev_video=prev_video_name,
            )
        except Exception as e:
            return JSONResponse({"error": f"Failed to build SVI segment workflow: {e}"},
                                status_code=500)

        # build_segment_workflows returns exactly the requested segment's graph.
        graph = workflows[0]

        # Queue it. animated_preview=True sets the VHS WrappedPreviewer flag so
        # the WAN sampler streams every decoded frame per step (animated
        # in-progress preview) instead of a single static latent preview —
        # matching the showcase WAN passes.
        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method, animated_preview=True)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    # Segment 0 (Gen-2) emits its own clip on node 30; chain segments (Gen-3)
    # emit the grown combined clip on node 2326. Both SaveLatent on node 2319 —
    # feed that filename back as prev_latent for the next segment.
    is_chain = segment_index >= 1
    combined_node = "2326" if is_chain else "30"
    endframe_node = "2328" if is_chain else "2324"
    return {
        "stage": "wan_svi_chain_segment" if is_chain else "wan_svi_segment",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
        "segment_index": segment_index,
        "num_segments": len(workflows),
        "uploaded_filenames": uploaded_filenames,
        "output_node": combined_node,    # back-compat: primary video output node
        "combined_node": combined_node,  # grown combined clip (own clip on seg 0)
        "latent_node": "2319",           # SaveLatent — feed back as prev_latent
        "endframe_node": endframe_node,  # SaveImage — last decoded frame of segment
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
        seed = random.randint(0, _SEED_MAX)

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


# ── Character showcase (two-stage WAN pipeline) ─────────────────────────────
#
# The frontend drives the two passes (like the image first→second flow):
#   1. POST /api/video/showcase/pass1 with the multiview contact-sheet image +
#      prompt → low-res 257-frame video (output node 96).
#   2. After pass 1 completes, the frontend reads the output video URL and calls
#      POST /api/video/showcase/pass2 with that video + the same sheet + prompt →
#      split/upscale/refine/RIFE/RTX final video (output node 883).

@router.post("/api/video/showcase/pass1")
async def api_showcase_pass1(request: Request):
    """
    Showcase pass 1 — generate the low-res 257-frame video from a multiview
    contact sheet. Returns immediately; the frontend tracks via WebSocket.

    Body: {
        "image_url": str,          // contact-sheet image (/view URL or filename)
        "positive_prompt": str,    // assembled showcase prompt
        "negative_prompt": str?,
        "seed": int?
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    image_url = body.get("image_url")
    positive_prompt = body.get("positive_prompt", "")

    if not image_url:
        return JSONResponse({"error": "image_url is required"}, status_code=400)
    if not positive_prompt.strip():
        return JSONResponse({"error": "positive_prompt is required"}, status_code=400)

    seed = body.get("seed", SHOWCASE_DEFAULTS["seed"])
    if seed is None or seed < 0:
        seed = random.randint(0, _SEED_MAX)

    params = {
        "positive_prompt": positive_prompt,
        "negative_prompt": body.get("negative_prompt") or SHOWCASE_DEFAULTS["negative_prompt"],
        "seed": seed,
    }

    async with httpx.AsyncClient() as client:
        try:
            params["source_image"] = await _upload_image_to_input(client, comfyui_url, image_url)
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload image: {e}"}, status_code=500)

        try:
            graph = load_workflow("showcase_first")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load showcase_first workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "showcase_first", params)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method, animated_preview=True)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "showcase_first",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
        "seed": seed,
        "output_node": "96",
    }


@router.post("/api/video/showcase/pass2")
async def api_showcase_pass2(request: Request):
    """
    Showcase pass 2 — take the low-res video from pass 1 plus the contact sheet
    and produce the final split/upscale/refine/RTX video. Returns immediately.

    Body: {
        "image_url": str,          // same contact-sheet image
        "video_url": str,          // pass-1 output video (/view URL)
        "positive_prompt": str,    // same showcase prompt as pass 1
        "negative_prompt": str?,
        "seed": int?
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    image_url = body.get("image_url")
    video_url = body.get("video_url")
    positive_prompt = body.get("positive_prompt", "")

    if not image_url or not video_url:
        return JSONResponse({"error": "image_url and video_url are required"}, status_code=400)
    if not positive_prompt.strip():
        return JSONResponse({"error": "positive_prompt is required"}, status_code=400)

    seed = body.get("seed", SHOWCASE_DEFAULTS["seed"])
    if seed is None or seed < 0:
        seed = random.randint(0, _SEED_MAX)

    params = {
        "positive_prompt": positive_prompt,
        "negative_prompt": body.get("negative_prompt") or SHOWCASE_DEFAULTS["negative_prompt"],
        "seed": seed,
        # Restore the per-chunk frame count the original workflow computed from
        # the frame count via a math-node chain ((frames-1)//4); that chain was
        # lost when the workflow was split, leaving frames_per_batch wired to the
        # 257 total, which made FL_VideoBatchSplitter expect 257*4=1028 frames.
        "chunk_frames": SHOWCASE_CHUNK_FRAMES,
        # WanImageToVideo conditioning length per chunk (chunk + inserted anchor).
        "chunk_length": SHOWCASE_CHUNK_LENGTH,
    }

    async with httpx.AsyncClient() as client:
        try:
            params["source_image"] = await _upload_image_to_input(client, comfyui_url, image_url)
            params["input_video"] = await _upload_video_to_input(client, comfyui_url, video_url)
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload inputs: {e}"}, status_code=500)

        try:
            graph = load_workflow("showcase_second")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load showcase_second workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "showcase_second", params)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method, animated_preview=True)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "showcase_second",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
        "seed": seed,
        "output_node": "883",
    }
