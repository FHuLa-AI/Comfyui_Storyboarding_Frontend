"""
POST /api/edit/inpaint     – Inpaint an image region using Qwen-Image-Edit-2511 + mask.
POST /api/edit/instruct    – Edit an image using text instructions (Qwen-Image-Edit-2511).
POST /api/edit/replace     – Replace a generic figure with a referenced character
                             (M1-HAILMARY; edit_replace.json, reference REQUIRED).
POST /api/edit/camera      – Change camera angle via Qwen-Image-Edit-2511 + Angles LoRA.
POST /api/edit/color-paint – Color-on-source editing: composited image (source + painted
                             color regions) sent as a single image with text instruction.
POST /api/edit/outpaint    – Outpainting: canvas-extended image (source + colored fill)
                             with instruction to fill the extended regions.

All endpoints:
  1. Upload the source image (and mask for inpainting) to ComfyUI input/
  2. Load the appropriate workflow
  3. Inject params (prompt, seed, steps, cfg, denoise, etc.)
  4. Queue the workflow and return immediately

The frontend tracks progress via WebSocket and polls /api/history for results.
"""
import uuid
import random
import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.models import EditParams
from app.workflow import load_workflow, apply_param_map
from app.comfy_client import queue_prompt
from app.utils import comfyui_from_header, client_id_from_header, preview_method_from_header


router = APIRouter()


async def _upload_image_to_input(client: httpx.AsyncClient, comfyui_url: str,
                                  image_url: str, prefix: str = "SB_edit") -> str:
    """
    Download an image from ComfyUI /view (or full URL) and upload to input/.
    """
    if image_url.startswith("/view"):
        dl_url = f"{comfyui_url}{image_url}"
    elif image_url.startswith("http"):
        dl_url = image_url
    else:
        return image_url  # already a filename in input/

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


async def _upload_image_or_data(client: httpx.AsyncClient, comfyui_url: str,
                                 image_input: str, prefix: str = "SB_edit") -> str:
    """
    Upload an image to ComfyUI input/.  Handles:
      - base64 data URL  (data:image/png;base64,...)
      - ComfyUI /view URL
      - Full http(s) URL
      - Existing filename in input/
    """
    if image_input.startswith("data:"):
        import base64
        header, b64 = image_input.split(",", 1)
        raw = base64.b64decode(b64)
        ext = ".png"
        if "jpeg" in header or "jpg" in header:
            ext = ".jpg"
        content_type = "image/jpeg" if ext == ".jpg" else "image/png"
        filename = f"{prefix}_{uuid.uuid4().hex[:8]}{ext}"
        files = {"image": (filename, raw, content_type)}
        data = {"overwrite": "true"}
        up = await client.post(f"{comfyui_url}/upload/image", files=files, data=data, timeout=60)
        up.raise_for_status()
        return up.json().get("name", filename)
    else:
        return await _upload_image_to_input(client, comfyui_url, image_input, prefix=prefix)


async def _upload_mask_data(client: httpx.AsyncClient, comfyui_url: str,
                             mask_data: str) -> str:
    """
    Upload a mask. Accepts either a ComfyUI /view URL, a data URL (base64 PNG),
    or an existing filename.
    """
    if mask_data.startswith("data:"):
        # Base64 data URL → decode and upload
        import base64
        header, b64 = mask_data.split(",", 1)
        raw = base64.b64decode(b64)
        filename = f"SB_mask_{uuid.uuid4().hex[:8]}.png"
        files = {"image": (filename, raw, "image/png")}
        data = {"overwrite": "true"}
        up = await client.post(f"{comfyui_url}/upload/image", files=files, data=data, timeout=60)
        up.raise_for_status()
        return up.json().get("name", filename)
    else:
        return await _upload_image_to_input(client, comfyui_url, mask_data, prefix="SB_mask")


QWEN_EDIT_DEFAULTS = {
    "steps": 4,
    "cfg": 1,
    "denoise": 1.0,
}


def _inject_reference_images(graph: dict, ref_filenames: list[str]) -> None:
    """Dynamically add LoadImage nodes for reference images and wire them
    into the positive TextEncodeQwenImageEditPlus node (112).

    Qwen supports up to 3 reference images (image1, image2, image3).
    image1 is already wired to the source image preprocessor (node 107).
    The two extra references are added as image2 and image3.

    New LoadImage nodes get the next free numeric node IDs (max existing
    id + 1, ...) so this never collides with workflow-specific nodes — e.g.
    the edit_instruct graph already uses 113/114 for loader nodes.

    The same references are NOT wired to the negative encoder (node 100)
    — Qwen negative conditioning should remain empty/source-only.
    """
    if not ref_filenames:
        return

    pos_node = graph.get("112")
    if not pos_node:
        return

    numeric_ids = [int(k) for k in graph.keys() if str(k).isdigit()]
    next_id = (max(numeric_ids) + 1) if numeric_ids else 200

    for i, filename in enumerate(ref_filenames[:2]):
        if not filename:
            continue
        node_id = str(next_id)
        next_id += 1
        image_key = f"image{i + 2}"  # image2, image3

        # Add a LoadImage node
        graph[node_id] = {
            "inputs": {"image": filename, "upload": "image"},
            "class_type": "LoadImage",
            "_meta": {"title": f"Reference Image {i + 1}"},
        }

        # Wire into positive encoder
        pos_node["inputs"][image_key] = [node_id, 0]


def _inject_camera_canvas(graph: dict, width: int, height: int) -> None:
    """Force the camera-edit output to a target width x height (aspect).

    By default the output resolution follows the pixels fed into VAEEncode
    (node 105) — the aspect-preserving FluxKontextImageScale output (node 107)
    — so every view inherits the source image's aspect (typically 16:9). The
    KSampler runs at denoise=1, meaning the base latent is fully re-noised and
    only its *shape* matters, not its content. So we add an EmptyImage of the
    requested size and route it into VAEEncode, which makes the output exactly
    width x height. The source preprocessor (node 107) stays wired to the text
    encoders (112/100), so reference/likeness conditioning is unaffected.

    No-op if width/height are missing or the expected VAEEncode node is absent
    (keeps older/edited graphs working).
    """
    if not width or not height:
        return
    vae_encode = graph.get("105")
    if not vae_encode or "inputs" not in vae_encode:
        return

    numeric_ids = [int(k) for k in graph.keys() if str(k).isdigit()]
    next_id = (max(numeric_ids) + 1) if numeric_ids else 200
    node_id = str(next_id)

    graph[node_id] = {
        "inputs": {
            "width": int(width),
            "height": int(height),
            "batch_size": 1,
            "color": 0,
        },
        "class_type": "EmptyImage",
        "_meta": {"title": "Camera Canvas (target aspect)"},
    }
    # Route the sized canvas into VAEEncode so the sampled latent — and thus
    # the decoded output — adopts the target dimensions.
    vae_encode["inputs"]["pixels"] = [node_id, 0]


def _resolve_seed(val) -> int:
    """Generate a random seed if the value is missing, None, or negative."""
    if val is None or (isinstance(val, (int, float)) and val < 0):
        return random.randint(0, 2**53 - 1)
    return int(val)


@router.post("/api/edit/inpaint")
async def api_edit_inpaint(request: Request):
    """
    Inpaint a masked region using Qwen-Image-Edit-2511.
    Body: {
        "image_url": str,           // source image (ComfyUI /view URL or filename)
        "mask": str,                // mask image (data URL, /view URL, or filename)
        "positive_prompt": str,     // what to paint in the masked area
        "seed": int?,
        "steps": int?,              // default 4 (lightning)
        "cfg": float?,              // default 1
        "denoise": float?           // default 1
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    image_url = body.get("image_url")
    mask = body.get("mask")

    if not image_url:
        return JSONResponse({"error": "image_url is required"}, status_code=400)
    if not mask:
        return JSONResponse({"error": "mask is required"}, status_code=400)

    params_dict = {}
    for key, default in QWEN_EDIT_DEFAULTS.items():
        params_dict[key] = body.get(key, default)
    params_dict["seed"] = _resolve_seed(body.get("seed"))
    params_dict["edit_instruction"] = body.get("positive_prompt", "")
    params_dict["positive_prompt"] = body.get("positive_prompt", "")

    params = EditParams(**params_dict)

    async with httpx.AsyncClient() as client:
        try:
            source_name = await _upload_image_or_data(client, comfyui_url, image_url,
                                                       prefix="SB_inpaint_src")
            mask_name = await _upload_mask_data(client, comfyui_url, mask)
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload images: {e}"}, status_code=500)

        params.source_image = source_name
        params.mask_image = mask_name

        try:
            graph = load_workflow("edit_inpaint")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load inpaint workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "edit_inpaint", params)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "edit_inpaint",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }


@router.post("/api/edit/instruct")
async def api_edit_instruct(request: Request):
    """
    Edit an image using text instructions (Qwen-Image-Edit-2511).
    Body: {
        "image_url": str,           // source image (ComfyUI /view URL or filename)
        "edit_instruction": str,    // natural language edit instruction
        "reference_images": [str]?, // up to 2 reference images (data URLs, /view URLs, or filenames)
        "seed": int?,
        "steps": int?,              // default 4 (lightning)
        "cfg": float?,              // default 1
        "denoise": float?           // default 1
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    image_url = body.get("image_url")
    instruction = body.get("edit_instruction")
    reference_images = body.get("reference_images") or []

    if not image_url:
        return JSONResponse({"error": "image_url is required"}, status_code=400)
    if not instruction:
        return JSONResponse({"error": "edit_instruction is required"}, status_code=400)

    params_dict = {}
    for key, default in QWEN_EDIT_DEFAULTS.items():
        params_dict[key] = body.get(key, default)
    params_dict["seed"] = _resolve_seed(body.get("seed"))
    params_dict["edit_instruction"] = instruction

    params = EditParams(**params_dict)

    async with httpx.AsyncClient() as client:
        try:
            source_name = await _upload_image_or_data(client, comfyui_url, image_url,
                                                       prefix="SB_edit_src")
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload image: {e}"}, status_code=500)

        # Upload reference images if provided
        ref_filenames = []
        for i, ref_url in enumerate(reference_images[:2]):
            if not ref_url:
                continue
            try:
                ref_name = await _upload_image_or_data(
                    client, comfyui_url, ref_url, prefix=f"SB_ref{i+1}")
                ref_filenames.append(ref_name)
            except Exception as e:
                return JSONResponse(
                    {"error": f"Failed to upload reference image {i+1}: {e}"},
                    status_code=500)

        params.source_image = source_name

        try:
            graph = load_workflow("edit_instruct")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load instruct workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "edit_instruct", params)

        # Inject reference image nodes if provided
        if ref_filenames:
            _inject_reference_images(graph, ref_filenames)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "edit_instruct",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }


@router.post("/api/edit/replace")
async def api_edit_replace(request: Request):
    """
    Replace one (generic) person in the image with the character from the
    reference image (M1-HAILMARY). Same contract as /api/edit/instruct but
    loads edit_replace.json (no multiple-angles LoRA — the framing must hold)
    and the reference image is REQUIRED.
    Body: {
        "image_url": str,           // source image (ComfyUI /view URL, data URL or filename)
        "edit_instruction": str,    // built frontend-side (live prompt iteration)
        "reference_images": [str],  // 1–2 refs; at least one required
        "seed": int?, "steps": int?, "cfg": float?, "denoise": float?
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    image_url = body.get("image_url")
    instruction = body.get("edit_instruction")
    reference_images = [r for r in (body.get("reference_images") or []) if r]

    if not image_url:
        return JSONResponse({"error": "image_url is required"}, status_code=400)
    if not instruction:
        return JSONResponse({"error": "edit_instruction is required"}, status_code=400)
    if not reference_images:
        return JSONResponse({"error": "at least one reference image is required"},
                            status_code=400)

    params_dict = {}
    for key, default in QWEN_EDIT_DEFAULTS.items():
        params_dict[key] = body.get(key, default)
    params_dict["seed"] = _resolve_seed(body.get("seed"))
    params_dict["edit_instruction"] = instruction

    params = EditParams(**params_dict)

    async with httpx.AsyncClient() as client:
        try:
            source_name = await _upload_image_or_data(client, comfyui_url, image_url,
                                                       prefix="SB_replace_src")
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload image: {e}"}, status_code=500)

        ref_filenames = []
        for i, ref_url in enumerate(reference_images[:2]):
            try:
                ref_name = await _upload_image_or_data(
                    client, comfyui_url, ref_url, prefix=f"SB_replref{i+1}")
                ref_filenames.append(ref_name)
            except Exception as e:
                return JSONResponse(
                    {"error": f"Failed to upload reference image {i+1}: {e}"},
                    status_code=500)

        params.source_image = source_name

        try:
            graph = load_workflow("edit_replace")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load replace workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "edit_replace", params)
        _inject_reference_images(graph, ref_filenames)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "edit_replace",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }


CAMERA_DEFAULTS = {
    "steps": 4,
    "cfg": 1,
    "denoise": 1.0,
}


@router.post("/api/edit/camera")
async def api_edit_camera(request: Request):
    """
    Edit an image using 3D camera angle control.
    Uses Qwen-Image-Edit-2511 with Multiple-Angles-LoRA + Lightning-4step LoRA.
    Body: {
        "image_url": str,           // source image (ComfyUI /view URL or filename)
        "camera_prompt": str,       // e.g. "<sks> front view eye-level shot medium shot"
        "reference_images": [str]?, // up to 2 extra references (e.g. original ref image)
        "lora_strength": float?,    // Angles LoRA strength (default 1.0)
        "seed": int?,
        "steps": int?,              // default 4 (lightning)
        "cfg": float?,              // default 1
        "denoise": float?           // default 1
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    image_url = body.get("image_url")
    camera_prompt = body.get("camera_prompt")
    reference_images = body.get("reference_images") or []

    if not image_url:
        return JSONResponse({"error": "image_url is required"}, status_code=400)
    if not camera_prompt:
        return JSONResponse({"error": "camera_prompt is required"}, status_code=400)

    params_dict = {}
    for key, default in CAMERA_DEFAULTS.items():
        params_dict[key] = body.get(key, default)
    params_dict["seed"] = _resolve_seed(body.get("seed"))
    params_dict["camera_prompt"] = camera_prompt
    params_dict["lora_strength"] = body.get("lora_strength", 1.0)
    if body.get("lora_name"):
        params_dict["lora_name"] = body["lora_name"]

    params = EditParams(**params_dict)

    async with httpx.AsyncClient() as client:
        try:
            source_name = await _upload_image_or_data(client, comfyui_url, image_url,
                                                       prefix="SB_camera_src")
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload image: {e}"}, status_code=500)

        # Upload extra reference images (e.g. the original character reference)
        ref_filenames = []
        for i, ref_url in enumerate(reference_images[:2]):
            if not ref_url:
                continue
            try:
                ref_name = await _upload_image_or_data(
                    client, comfyui_url, ref_url, prefix=f"SB_camref{i+1}")
                ref_filenames.append(ref_name)
            except Exception as e:
                return JSONResponse(
                    {"error": f"Failed to upload reference image {i+1}: {e}"},
                    status_code=500)

        params.source_image = source_name

        try:
            graph = load_workflow("edit_camera")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load camera workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "edit_camera", params)

        # Inject extra reference image nodes (image2/image3 on the encoder)
        if ref_filenames:
            _inject_reference_images(graph, ref_filenames)

        # Optional: force a target output aspect (width/height) for this view.
        # Used by the character-views feature to generate each view at its
        # final crop aspect (e.g. 5:6 faces, 5:12 full body) instead of 16:9.
        cv_w = body.get("width")
        cv_h = body.get("height")
        if cv_w and cv_h:
            _inject_camera_canvas(graph, cv_w, cv_h)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "edit_camera",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }


@router.post("/api/edit/color-paint")
async def api_edit_color_paint(request: Request):
    """
    Color-on-source editing: the frontend paints a solid color onto the source
    image to mark regions, then provides an instruction referencing the colored
    area (e.g., "replace the red painted area with a garden").

    The composited image (source + color) is sent as a base64 data URL or a
    /view URL.  Routes through the edit_instruct workflow.

    Body: {
        "composited_image": str,    // base64 data URL or /view URL of composited image
        "edit_instruction": str,    // instruction referencing colored regions
        "reference_images": [str]?, // up to 2 reference images
        "seed": int?,
        "steps": int?,              // default 4 (lightning)
        "cfg": float?,              // default 1
        "denoise": float?           // default 1
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    composited = body.get("composited_image")
    instruction = body.get("edit_instruction")
    reference_images = body.get("reference_images") or []

    if not composited:
        return JSONResponse({"error": "composited_image is required"}, status_code=400)
    if not instruction:
        return JSONResponse({"error": "edit_instruction is required"}, status_code=400)

    params_dict = {}
    for key, default in QWEN_EDIT_DEFAULTS.items():
        params_dict[key] = body.get(key, default)
    params_dict["seed"] = _resolve_seed(body.get("seed"))
    params_dict["edit_instruction"] = instruction

    params = EditParams(**params_dict)

    async with httpx.AsyncClient() as client:
        try:
            source_name = await _upload_image_or_data(client, comfyui_url, composited,
                                                       prefix="SB_colorpaint")
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload composited image: {e}"},
                                status_code=500)

        # Upload reference images if provided
        ref_filenames = []
        for i, ref_url in enumerate(reference_images[:2]):
            if not ref_url:
                continue
            try:
                ref_name = await _upload_image_or_data(
                    client, comfyui_url, ref_url, prefix=f"SB_cpref{i+1}")
                ref_filenames.append(ref_name)
            except Exception as e:
                return JSONResponse(
                    {"error": f"Failed to upload reference image {i+1}: {e}"},
                    status_code=500)

        params.source_image = source_name

        try:
            graph = load_workflow("edit_instruct")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load instruct workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "edit_instruct", params)

        # Inject reference image nodes if provided
        if ref_filenames:
            _inject_reference_images(graph, ref_filenames)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "edit_color_paint",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }


@router.post("/api/edit/outpaint")
async def api_edit_outpaint(request: Request):
    """
    Outpainting / canvas extension.  The frontend expands the canvas in one or
    more directions, fills the extended region with a solid color, and provides
    an instruction to fill in the new area.

    The expanded+filled image is sent as a base64 data URL.
    Routes through the edit_outpaint workflow (same as edit_instruct but
    without FluxKontextImageScale, which would center-crop the composited
    image and destroy the user's placement).

    Body: {
        "composited_image": str,    // base64 data URL of expanded canvas
        "edit_instruction": str,    // e.g. "extend the scene naturally into the colored area"
        "original_width": int?,     // original image width (for metadata)
        "original_height": int?,    // original image height (for metadata)
        "seed": int?,
        "steps": int?,              // default 4 (lightning)
        "cfg": float?,              // default 1
        "denoise": float?           // default 1
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)
    composited = body.get("composited_image")
    instruction = body.get("edit_instruction")

    if not composited:
        return JSONResponse({"error": "composited_image is required"}, status_code=400)
    if not instruction:
        return JSONResponse({"error": "edit_instruction is required"}, status_code=400)

    params_dict = {}
    for key, default in QWEN_EDIT_DEFAULTS.items():
        params_dict[key] = body.get(key, default)
    params_dict["seed"] = _resolve_seed(body.get("seed"))
    params_dict["edit_instruction"] = instruction

    params = EditParams(**params_dict)

    async with httpx.AsyncClient() as client:
        try:
            source_name = await _upload_image_or_data(client, comfyui_url, composited,
                                                       prefix="SB_outpaint")
        except Exception as e:
            return JSONResponse({"error": f"Failed to upload outpaint image: {e}"},
                                status_code=500)

        params.source_image = source_name

        try:
            graph = load_workflow("edit_outpaint")
        except Exception as e:
            return JSONResponse({"error": f"Failed to load outpaint workflow: {e}"},
                                status_code=500)

        apply_param_map(graph, "edit_outpaint", params)

        try:
            qr = await queue_prompt(client, comfyui_url, graph, client_id=shared_client_id, preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "edit_outpaint",
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
    }

# ---- Chinese prompt translation via Ollama ----

@router.post("/api/edit/translate-zh")
async def api_edit_translate_zh(request: Request):
    """
    Translate an English edit instruction to Chinese for better Qwen results.
    Body: {
        "text": str,               // English text to translate
        "ollama_url": str?,        // Ollama server URL (default from settings)
        "ollama_model": str?       // Ollama model name
    }
    """
    body = await request.json()
    text = body.get("text", "").strip()
    if not text:
        return JSONResponse({"error": "text is required"}, status_code=400)

    ollama_url = body.get("ollama_url", "http://127.0.0.1:11434")
    ollama_model = body.get("ollama_model", "huihui_ai/qwen3-vl-abliterated:8b")

    system_prompt = (
        "You are a translator. Translate the following English text to Chinese. "
        "This is an image editing instruction for an AI model. "
        "Keep it concise and natural. Output ONLY the Chinese translation, nothing else."
    )

    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            resp = await client.post(
                f"{ollama_url}/api/generate",
                json={
                    "model": ollama_model,
                    "prompt": text,
                    "system": system_prompt,
                    "stream": False,
                    "options": {"temperature": 0.3},
                },
            )
            resp.raise_for_status()
            data = resp.json()
            translated = data.get("response", "").strip()
            if not translated:
                return JSONResponse({"error": "Empty translation response"}, status_code=500)
            return {"translated": translated, "original": text}
        except Exception as e:
            return JSONResponse({"error": f"Translation failed: {e}"}, status_code=500)


# ---- Draft a per-arch prompt from canonical traits via Ollama ----

@router.post("/api/draft_prompt")
async def api_draft_prompt(request: Request):
    """
    Draft an arch-specific image prompt (desc1) from an entity's arch-neutral
    canonical traits. The frontend supplies the dialect instructions per arch.
    Body: {
        "canonical": str,          // arch-neutral trait text (the input)
        "system_prompt": str,      // arch dialect instructions
        "ollama_url": str?,        // default from settings
        "ollama_model": str?,
        "temperature": float?
    }
    Returns: { "text": str }
    """
    body = await request.json()
    canonical = (body.get("canonical") or "").strip()
    system_prompt = (body.get("system_prompt") or "").strip()
    if not canonical:
        return JSONResponse({"error": "canonical is required"}, status_code=400)
    if not system_prompt:
        return JSONResponse({"error": "system_prompt is required"}, status_code=400)

    ollama_url = body.get("ollama_url", "http://127.0.0.1:11434")
    ollama_model = body.get("ollama_model", "huihui_ai/qwen3-vl-abliterated:8b")
    temperature = body.get("temperature", 0.7)

    async with httpx.AsyncClient(timeout=60.0) as client:
        try:
            resp = await client.post(
                f"{ollama_url}/api/generate",
                json={
                    "model": ollama_model,
                    "prompt": canonical,
                    "system": system_prompt,
                    "stream": False,
                    "options": {"temperature": temperature},
                },
            )
            resp.raise_for_status()
            data = resp.json()
            drafted = (data.get("response") or "").strip()
            if not drafted:
                return JSONResponse({"error": "Empty draft response"}, status_code=500)
            return {"text": drafted}
        except Exception as e:
            return JSONResponse({"error": f"Draft failed: {e}"}, status_code=500)
