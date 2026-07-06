"""
Node-level parameter mapping: tells us which workflow node/field each
logical parameter controls.

Direct-path image workflows (BranchingWildcard retired 2026-07-04):
  Node 29 (positive text encode) ← `resolved_prompt` (client-resolved)
  Node 90 (CR LoRA Stack, literal) ← `lora_stack` (fill_lora_stack_node)
  Node 37 (CR Apply LoRA Stack) → applies the stack to model+clip

Inter-step references:
  Step 1: Node 200 (SaveLatent) – saves latent with dynamic prefix
  Step 2: Node 201 (LoadLatent) – loads latent saved by step 1
  Step 3: Node 202 (LoadImage) – loads output image from step 2

Adjust node IDs here when your ComfyUI workflow changes.
"""
from typing import Dict, List, Tuple

# Shared base params used by all steps
_BASE_PARAMS: Dict[str, List[Tuple[str, str, str]]] = {
    "positive_prompt": [],
    # Negative text lives in the from/to transition pair (27 "Negative from",
    # 28 "Negative to"); set both so the blended negative is uniform.
    "negative_prompt": [("27", "inputs", "text"), ("28", "inputs", "text")],
    # Seed lives on node 82 (Seed rgthree) → feeds node 111 (RandomNoise)
    "seed": [("82", "inputs", "seed")],
    "width": [("99", "inputs", "value1")],
    "height": [("99", "inputs", "value2")],

    # Direct path: client-resolved prompt → positive text encode (29);
    # literal LoRA stack → CR LoRA Stack (90, fill_lora_stack_node).
    "resolved_prompt": [("29", "inputs", "text")],
    "lora_stack": [("90", "inputs", "lora_stack")],

    "checkpoint": [("83", "inputs", "ckpt_name")],

    # Per-arch sampler settings: BasicScheduler (35) steps, Cfg Literal (25) cfg,
    # KSamplerSelect (20) sampler_name.
    "steps": [("35", "inputs", "steps")],
    "cfg": [("25", "inputs", "float")],
    "sampler": [("20", "inputs", "sampler_name")],

    # Output subfolder — SaveImage filename_prefix supports slashes for subfolders
    # e.g. "characters/warrior/berserker/img" → output/characters/warrior/berserker/img_00001.png
    "output_prefix": [("110", "inputs", "filename_prefix")],
}

# Step 1 (firstpass): base params + save_latent_prefix
IMAGE_FIRST_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_BASE_PARAMS,
    "save_latent_prefix": [("200", "inputs", "filename_prefix")],
    # Optional union-ControlNet branch (nodes 210–242, SDXL). Each map feeds
    # its LoadImage; strip_controlnet removes the unused chains so the workflow
    # runs without the controlnet-union-sdxl model installed.
    "depth_image": [("220", "inputs", "image")],
    "pose_image":  [("230", "inputs", "image")],
    "canny_image": [("240", "inputs", "image")],
    # Per-control strengths (baked defaults when unset).
    "depth_strength": [("222", "inputs", "strength")],
    "pose_strength":  [("232", "inputs", "strength")],
    "canny_strength": [("242", "inputs", "strength")],
    "depth_start": [("222", "inputs", "start_percent")],
    "depth_end":   [("222", "inputs", "end_percent")],
    "pose_start":  [("232", "inputs", "start_percent")],
    "pose_end":    [("232", "inputs", "end_percent")],
    "canny_start": [("242", "inputs", "start_percent")],
    "canny_end":   [("242", "inputs", "end_percent")],
}

# ── Flux.1 Dev firstpass ──────────────────────────────────────────────────
# Uses UNETLoader (83) + DualCLIPLoader (84) + VAELoader (85) + FluxGuidance (86)
# No negative prompt.  checkpoint → unet_name.
_FLUX_BASE_PARAMS: Dict[str, List[Tuple[str, str, str]]] = {
    "positive_prompt": [],
    "negative_prompt": [],
    "seed": [("82", "inputs", "seed")],
    "width": [("99", "inputs", "value1")],
    "height": [("99", "inputs", "value2")],
    "resolved_prompt": [("29", "inputs", "text")],
    "lora_stack": [("90", "inputs", "lora_stack")],
    "checkpoint": [("83", "inputs", "unet_name")],
    "output_prefix": [("110", "inputs", "filename_prefix")],
    "flux_guidance": [("86", "inputs", "guidance")],
    # Flux: cfg maps to FluxGuidance; steps on BasicScheduler (35); sampler on KSamplerSelect (20).
    "steps": [("35", "inputs", "steps")],
    "cfg": [("86", "inputs", "guidance")],
    "sampler": [("20", "inputs", "sampler_name")],
}

IMAGE_FIRST_FLUX_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_FLUX_BASE_PARAMS,
    "save_latent_prefix": [("200", "inputs", "filename_prefix")],
    # Optional union-ControlNet branch (210–242). strip_controlnet removes the
    # unused chains; runs without the flux union model installed.
    "depth_image": [("220", "inputs", "image")],
    "pose_image":  [("230", "inputs", "image")],
    "canny_image": [("240", "inputs", "image")],
    "depth_strength": [("222", "inputs", "strength")],
    "pose_strength":  [("232", "inputs", "strength")],
    "canny_strength": [("242", "inputs", "strength")],
    "depth_start": [("222", "inputs", "start_percent")],
    "depth_end":   [("222", "inputs", "end_percent")],
    "pose_start":  [("232", "inputs", "start_percent")],
    "pose_end":    [("232", "inputs", "end_percent")],
    "canny_start": [("242", "inputs", "start_percent")],
    "canny_end":   [("242", "inputs", "end_percent")],
}

# ── Anima (Lumina2) firstpass ────���────────────────────────────────────────
# Uses UNETLoader (83) + CLIPLoader (84) + VAELoader (85)
# Supports negative prompt via CFGGuider.  checkpoint → unet_name.
_ANIMA_BASE_PARAMS: Dict[str, List[Tuple[str, str, str]]] = {
    "positive_prompt": [],
    # Single CLIPTextEncode negative (node 27) feeding the CFGGuider.
    "negative_prompt": [("27", "inputs", "text")],
    "seed": [("82", "inputs", "seed")],
    "width": [("99", "inputs", "value1")],
    "height": [("99", "inputs", "value2")],
    "resolved_prompt": [("29", "inputs", "text")],
    "lora_stack": [("90", "inputs", "lora_stack")],
    "checkpoint": [("83", "inputs", "unet_name")],
    "output_prefix": [("110", "inputs", "filename_prefix")],
    # Anima: CFGGuider with Cfg Literal (25); BasicScheduler (35); KSamplerSelect (20).
    "steps": [("35", "inputs", "steps")],
    "cfg": [("25", "inputs", "float")],
    "sampler": [("20", "inputs", "sampler_name")],
}

IMAGE_FIRST_ANIMA_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_ANIMA_BASE_PARAMS,
    "save_latent_prefix": [("200", "inputs", "filename_prefix")],
}

# ── Z-Image Turbo firstpass ──────��────────────────────────────────────────
# Uses UNETLoader (83) + CLIPLoader (84) + VAELoader (85) + BasicGuider
# No negative prompt.  8 steps, CFG 1.0.  checkpoint �� unet_name.
_ZIMAGE_BASE_PARAMS: Dict[str, List[Tuple[str, str, str]]] = {
    "positive_prompt": [],
    "negative_prompt": [],
    "seed": [("82", "inputs", "seed")],
    "width": [("99", "inputs", "value1")],
    "height": [("99", "inputs", "value2")],
    "resolved_prompt": [("29", "inputs", "text")],
    "lora_stack": [("90", "inputs", "lora_stack")],
    "checkpoint": [("83", "inputs", "unet_name")],
    # Z-Image: BasicGuider (no CFG); BasicScheduler (35) steps; KSamplerSelect (20) sampler.
    "steps": [("35", "inputs", "steps")],
    "sampler": [("20", "inputs", "sampler_name")],
    "output_prefix": [("110", "inputs", "filename_prefix")],
}

IMAGE_FIRST_ZIMAGE_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_ZIMAGE_BASE_PARAMS,
    "save_latent_prefix": [("200", "inputs", "filename_prefix")],
    # Optional union-ControlNet branch (210–242). strip_controlnet removes the
    # unused chains; runs without the Z-Image union ControlNet installed.
    "depth_image": [("220", "inputs", "image")],
    "pose_image":  [("230", "inputs", "image")],
    "canny_image": [("240", "inputs", "image")],
    "depth_strength": [("222", "inputs", "strength")],
    "pose_strength":  [("232", "inputs", "strength")],
    "canny_strength": [("242", "inputs", "strength")],
    "depth_start": [("222", "inputs", "start_percent")],
    "depth_end":   [("222", "inputs", "end_percent")],
    "pose_start":  [("232", "inputs", "start_percent")],
    "pose_end":    [("232", "inputs", "end_percent")],
    "canny_start": [("242", "inputs", "start_percent")],
    "canny_end":   [("242", "inputs", "end_percent")],
}

# ── Krea 2 Turbo firstpass — the FIRST fully direct-path arch ───────────────
# No BranchingWildcard anywhere: the client-resolved `resolved_prompt` feeds
# CLIPTextEncode (29) directly and `lora_stack` fills a literal CR LoRA Stack
# (90). Plain KSampler (61): 12 steps, CFG 1.0, euler/beta. Loaders follow the
# official template: UNETLoader (83, krea2_turbo_fp8_scaled) + CLIPLoader
# (84, qwen3vl_4b_fp8_scaled, type "krea2") + Qwen Image VAE (85).
_KREA2_BASE_PARAMS: Dict[str, List[Tuple[str, str, str]]] = {
    "positive_prompt":  [],
    "resolved_prompt":  [("29", "inputs", "text")],
    "negative_prompt":  [("27", "inputs", "text")],
    "lora_stack":       [("90", "inputs", "lora_stack")],
    "seed":             [("61", "inputs", "seed")],
    "checkpoint":       [("83", "inputs", "unet_name")],
}

IMAGE_FIRST_KREA2_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_KREA2_BASE_PARAMS,
    # Optional depth control (facok pack): the branch (202/203/204/205) is
    # stripped by strip_krea2_control when no depth_image is provided.
    "depth_image":      [("202", "inputs", "image")],
    "width":            [("14", "inputs", "width")],
    "height":           [("14", "inputs", "height")],
    "steps":            [("61", "inputs", "steps")],
    "cfg":              [("61", "inputs", "cfg")],
    "sampler":          [("61", "inputs", "sampler_name")],
    "output_prefix":    [("110", "inputs", "filename_prefix")],
    "save_latent_prefix": [("200", "inputs", "filename_prefix")],
}

# Step 2 (secondpass): base params + latent_filename for LoadLatent node 201
# Override output_prefix to point at step 2's SaveImage (node 109)
IMAGE_SECOND_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_BASE_PARAMS,
    "output_prefix": [("109", "inputs", "filename_prefix")],
    "latent_filename": [("201", "inputs", "latent")],
    # Refine steps are baked in the workflow (BasicScheduler node 5) — the
    # firstpass steps target (35) doesn't exist here. Dead target removed.
    "steps": [],
}

# Per-arch secondpass (Flux / Anima / Z-Image). These mirror their firstpass
# loaders but load the step-1 latent (node 201), upscale it (node 11), and refine
# with a baked denoise. Only plumbing is injected — steps/cfg/sampler/denoise stay
# in the workflow JSON so the refine settings are tuned there, not overridden by
# the firstpass arch settings. Node-ID contract: 201 latent, 109 save, 29 prompt,
# 90 LoRA stack, 82 seed, 83 UNET.
_SECOND_ARCH_COMMON: Dict[str, List[Tuple[str, str, str]]] = {
    "resolved_prompt": [("29", "inputs", "text")],
    "lora_stack": [("90", "inputs", "lora_stack")],
    "seed": [("82", "inputs", "seed")],
    "checkpoint": [("83", "inputs", "unet_name")],
    "output_prefix": [("109", "inputs", "filename_prefix")],
    "latent_filename": [("201", "inputs", "latent")],
}

IMAGE_SECOND_FLUX_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = dict(_SECOND_ARCH_COMMON)

IMAGE_SECOND_ANIMA_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_SECOND_ARCH_COMMON,
    "negative_prompt": [("27", "inputs", "text")],
}

IMAGE_SECOND_ZIMAGE_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = dict(_SECOND_ARCH_COMMON)

# Krea 2 refine: direct-path plumbing only (steps/cfg/sampler/denoise are
# baked in the workflow JSON, matching the other archs' refine philosophy).
IMAGE_SECOND_KREA2_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_KREA2_BASE_PARAMS,
    "output_prefix":   [("109", "inputs", "filename_prefix")],
    "latent_filename": [("201", "inputs", "latent")],
}

# Step 3 (thirdpass): base params + input_image for LoadImage node 202
# Override output_prefix to point at step 3's SaveImage (node 79)
IMAGE_THIRD_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_BASE_PARAMS,
    "output_prefix": [("79", "inputs", "filename_prefix")],
    "input_image": [("202", "inputs", "image")],
    # Upscale steps/sampler are baked in the FaceDetailer/upscaler nodes —
    # the firstpass targets (35/20) don't exist here. Dead targets removed.
    "steps": [],
    "sampler": [],
}

# ── Prompt generation workflow (Ollama → LTX prompt) ───────────────────────
#
# Node layout (video_prompt.json):
#   Node 1  – OllamaConnectivityV2 (url, model)
#   Node 2  – LoadImage            (input image)
#   Node 3  – ImageResizeKJv2      (resize for Ollama vision)
#   Node 4  – Text Multiline       (keywords text)
#   Node 5  – Text Concatenate     (combines keywords)
#   Node 6  – Text Multiline       (system prompt)
#   Node 7  – OllamaOptionsV2      (seed, temperature, etc.)
#   Node 8  – OllamaGenerateV2     (generates prompt)
#   Node 9  – ShowText|pysssss     (output — generated prompt text)

VIDEO_PROMPT_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    "keywords":           [("4", "inputs", "text")],
    "source_image":       [("2", "inputs", "image")],
    "ollama_url":         [("1", "inputs", "url")],
    "ollama_model":       [("1", "inputs", "model")],
    "ollama_seed":        [("7", "inputs", "seed")],
    "ollama_enable_seed": [("7", "inputs", "enable_seed")],
    "ollama_temperature": [("7", "inputs", "temperature")],
    "ollama_enable_num_ctx": [("7", "inputs", "enable_num_ctx")],
    "ollama_num_ctx":     [("7", "inputs", "num_ctx")],
    "system_prompt":      [("6", "inputs", "text")],
    "resize_width":       [("3", "inputs", "width")],
    "resize_height":      [("3", "inputs", "height")],
}

# ── Video workflows (LTX 2.3 — single-pass with LTX2 Sampling Preview Override) ──
#
# Node layout (video_single.json):
#   Node 195  – LoadImage              (input image)
#   Node 197  – ImageResizeKJv2        (resize input, nvidia_rtx_vsr)
#   Node 121  – CLIPTextEncode         (positive prompt)
#   Node 110  – CLIPTextEncode         (negative prompt)
#   Node 146  – DualCLIPLoader         (gemma + ltx text projection)
#   Node 215  – UNETLoader             (LTX diffusion model)
#   Node 132  – LoraLoaderModelOnly    (distilled LoRA, from 215)
#   Node 184  – LoraLoaderModelOnly    (optional LoRAs, from 132)
#   Node 220  – LTX2SamplingPreviewOverride (preview override, from 184)
#   Node 222  – LTX2_NAG               (normalised attention guidance, from 220)
#   Node 128  – CFGGuider              (from 222)
#   Node 174  – VAELoaderKJ            (video VAE)
#   Node 175  – VAELoaderKJ            (audio VAE)
#   Node 221  – VAELoader              (TAE VAE for preview)
#   Node 112  – PrimitiveInt           (frame count)
#   Node 129  – PrimitiveFloat         (frame rate float)
#   Node 130  – PrimitiveInt           (frame rate int)
#   Node 115  – RandomNoise            (seed)
#   Node 172  – SamplerCustomAdvanced  (single-pass sampler)
#   Node 209  – RTXVideoSuperResolution (2× upscale output)
#   Node 75   – SaveVideo              (output)

_VIDEO_BASE_PARAMS: Dict[str, List[Tuple[str, str, str]]] = {
    "positive_prompt":   [("121", "inputs", "text")],
    "negative_prompt":   [("110", "inputs", "text")],
    "seed":              [("115", "inputs", "noise_seed")],
    "width":             [("197", "inputs", "width")],
    "height":            [("197", "inputs", "height")],
    "length":            [("112", "inputs", "value")],
    "cfg":               [("128", "inputs", "cfg")],
    "frame_rate":        [("129", "inputs", "value"), ("130", "inputs", "value")],
    "ltx_model":         [("215", "inputs", "unet_name")],
    "ltx_lora":          [("132", "inputs", "lora_name")],
    "ltx_lora_strength": [("132", "inputs", "strength_model")],
    "ltx_lora2":         [("184", "inputs", "lora_name")],
    "ltx_lora2_strength":[("184", "inputs", "strength_model")],
    "nag_scale":         [("222", "inputs", "nag_scale")],
    "clip_name1":        [("146", "inputs", "clip_name1")],
    "clip_name2":        [("146", "inputs", "clip_name2")],
    "video_vae":         [("174", "inputs", "vae_name")],
    "audio_vae":         [("175", "inputs", "vae_name")],
    "upscale_model":     [("101", "inputs", "model_name")],
    # Input image — filename uploaded to ComfyUI input/
    "start_image":       [("195", "inputs", "image")],
}

VIDEO_SINGLE_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_VIDEO_BASE_PARAMS,
}

# video_transition.json mirrors video_single.json (same LTX 2.3 pipeline).
# The start frame (Shot A) is used for img-to-video conditioning.
# The transition from A → B is guided by the prompt.
VIDEO_TRANSITION_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_VIDEO_BASE_PARAMS,
    # end_image is uploaded by the backend but not injected into the workflow —
    # it is available for future end-frame conditioning when the right node is identified.
}

# ── Image editing workflows (all Qwen-Image-Edit-2511 based) ────────────────
#
# Shared Qwen-Edit node layout (edit_instruct.json / edit_inpaint.json):
#   Node 41  – LoadImage                          (source image)
#   Node 93  – CLIPLoader                         (qwen_2.5_vl_7b clip)
#   Node 95  – VAELoader                          (qwen_image_vae)
#   Node 108 – UNETLoader                         (Qwen-Image-Edit-2511 model)
#   Node 102 – LoraLoaderModelOnly                (lightning 4-step LoRA, from 108)
#   Node 94  – ModelSamplingAuraFlow              (shift, from 102)
#   Node 98  – CFGNorm                            (from 94)
#   Node 107 – FluxKontextImageScale              (preprocessor, from 41)
#   Node 112 – TextEncodeQwenImageEditPlus        (positive prompt + image)
#   Node 100 – TextEncodeQwenImageEditPlus        (negative/empty prompt + image)
#   Node 97  – FluxKontextMultiReferenceLatentMethod (positive cond, from 112)
#   Node 96  – FluxKontextMultiReferenceLatentMethod (negative cond, from 100)
#   Node 105 – VAEEncode                          (latent from image)
#   Node 106 – KSampler                           (4 steps, euler, simple, denoise 1)
#   Node 103 – VAEDecode                          (decode output)
#   Node 9   – SaveImage                          (output)
#
# edit_inpaint.json adds:
#   Node 42  – LoadImage                          (mask image)
#   Node 110 – SetLatentNoiseMask                 (latent from 105 + mask from 42)
#   KSampler (106) latent_image connects to 110 instead of 105

_QWEN_EDIT_BASE: Dict[str, List[Tuple[str, str, str]]] = {
    "edit_instruction": [("112", "inputs", "prompt")],
    "seed":             [("106", "inputs", "seed")],
    "steps":            [("106", "inputs", "steps")],
    "cfg":              [("106", "inputs", "cfg")],
    "denoise":          [("106", "inputs", "denoise")],
    "source_image":     [("41", "inputs", "image")],
    "shift":            [("94", "inputs", "shift")],
    "unet_name":        [("108", "inputs", "unet_name")],
    "lightning_lora_name":     [("102", "inputs", "lora_name")],
    "lightning_lora_strength": [("102", "inputs", "strength_model")],
}

EDIT_INSTRUCT_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_QWEN_EDIT_BASE,
}

# edit_replace.json — character replacement (M1-HAILMARY). A copy of
# edit_instruct with the multiple-angles LoRA (node 113) removed (it biases
# re-angling; replace edits must hold the framing). Same node IDs otherwise,
# so the base map applies unchanged and _inject_reference_images (encoder 112)
# keeps working.
EDIT_REPLACE_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_QWEN_EDIT_BASE,
}

# edit_outpaint.json — same as edit_instruct but FluxKontextImageScale (107)
# is removed.  LoadImage (41) feeds directly into VAEEncode (105) and the
# TextEncodeQwenImageEditPlus nodes (100, 112).  The param map is identical
# because the same node IDs are used for source_image, prompt, sampler, etc.
EDIT_OUTPAINT_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_QWEN_EDIT_BASE,
}

EDIT_INPAINT_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_QWEN_EDIT_BASE,
    "positive_prompt":  [("112", "inputs", "prompt")],
    "mask_image":       [("42", "inputs", "image")],
}

# edit_camera.json (Qwen-Image-Edit-2511 + Multiple-Angles-LoRA):
#   Node 41  – LoadImage                          (source image)
#   Node 93  – CLIPLoader                         (qwen_2.5_vl_7b clip)
#   Node 95  – VAELoader                          (qwen_image_vae)
#   Node 108 – UNETLoader                         (Qwen-Image-Edit-2511 model)
#   Node 109 – LoraLoaderModelOnly                (angles LoRA, from 108)
#   Node 102 – LoraLoaderModelOnly                (lightning 4-step LoRA, from 109)
#   Node 94  – ModelSamplingAuraFlow              (shift, from 102)
#   Node 98  – CFGNorm                            (from 94)
#   Node 107 – FluxKontextImageScale              (preprocessor, from 41)
#   Node 112 – TextEncodeQwenImageEditPlus        (positive prompt + image)
#   Node 100 – TextEncodeQwenImageEditPlus        (negative/empty prompt + image)
#   Node 97  – FluxKontextMultiReferenceLatentMethod (positive cond, from 112)
#   Node 96  – FluxKontextMultiReferenceLatentMethod (negative cond, from 100)
#   Node 105 – VAEEncode                          (latent from image)
#   Node 106 – KSampler                           (4 steps, euler, simple, denoise 1)
#   Node 103 – VAEDecode                          (decode output)
#   Node 9   – SaveImage                          (output)
EDIT_CAMERA_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    "camera_prompt":    [("112", "inputs", "prompt")],
    "seed":             [("106", "inputs", "seed")],
    "steps":            [("106", "inputs", "steps")],
    "cfg":              [("106", "inputs", "cfg")],
    "denoise":          [("106", "inputs", "denoise")],
    "source_image":     [("41", "inputs", "image")],
    "lora_strength":    [("109", "inputs", "strength_model")],
    "lora_name":        [("109", "inputs", "lora_name")],
    "lightning_lora_name":     [("102", "inputs", "lora_name")],
    "lightning_lora_strength": [("102", "inputs", "strength_model")],
    "shift":            [("94", "inputs", "shift")],
    "unet_name":        [("108", "inputs", "unet_name")],
}

# ── SAM segmentation + background removal (swappable workflows) ─────────────
#
# The bundled sam_segment.json targets ComfyUI's NATIVE SAM 3.1 nodes
# (LoadImage 1 → CheckpointLoaderSimple 2 → CLIPTextEncode 3 → SAM3_Detect 4
# → JoinImageWithAlpha 5 → SaveImage 9): concept prompt + optional point
# refinement, one RGBA cutout per detected instance. Coords are JSON strings
# like '[{"x": 50, "y": 120}]' in source-image pixels; they are only injected
# when the request provides points (SAM3_Detect treats absent inputs as
# "no points"). As always, users can bind their own workflow via the slot.

SAM_SEGMENT_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    "source_image":     [("1", "inputs", "image")],
    "prompt":           [("3", "inputs", "text")],
    "positive_coords":  [("4", "inputs", "positive_coords")],
    "negative_coords":  [("4", "inputs", "negative_coords")],
    "threshold":        [("4", "inputs", "threshold")],
    "individual_masks": [("4", "inputs", "individual_masks")],
}

BG_REMOVE_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    "source_image": [("1", "inputs", "image")],
}

# ── Reference preprocessing (pose/depth/lineart/canny) ──────────────────────
# Bundled starter workflows use LoadImage (1) → preprocessor (2) → SaveImage (9).
_PREPROCESS_BASE: Dict[str, List[Tuple[str, str, str]]] = {
    "source_image": [("1", "inputs", "image")],
    "resolution":   [("2", "inputs", "resolution")],
}

PREPROCESS_POSE_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = dict(_PREPROCESS_BASE)
PREPROCESS_DEPTH_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = dict(_PREPROCESS_BASE)
PREPROCESS_LINEART_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = dict(_PREPROCESS_BASE)
PREPROCESS_CANNY_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_PREPROCESS_BASE,
    "low_threshold":  [("2", "inputs", "low_threshold")],
    "high_threshold": [("2", "inputs", "high_threshold")],
}

# ── vid2vid (user-supplied workflow, engine-specific) ───────────────────────
# Convention: VHS_LoadVideo (1) source, CLIPTextEncode (6/7) prompts,
# sampler seed/denoise on node 3, output on node 9. Users with different
# graphs bind their nodes via the feature workflow slot instead.
VID2VID_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    "source_video":    [("1", "inputs", "video")],
    "positive_prompt": [("6", "inputs", "text")],
    "negative_prompt": [("7", "inputs", "text")],
    "seed":            [("3", "inputs", "seed")],
    "denoise":         [("3", "inputs", "denoise")],
}

# ── Character showcase (two-stage WAN pipeline) ─────────────────────────────
#
# Pass 1 (wan_showcase_1st.json) — contact sheet → 257-frame low-res video:
#   Node 6   – CLIPTextEncode    (positive / showcase prompt)
#   Node 7   – CLIPTextEncode    (negative prompt)
#   Node 133 – PrimitiveInt      (seed)
#   Node 884 – LoadImage         (multiview contact sheet)
#   Node 824 – easy int          (frame count = 257; chunk math depends on 4n+1)
#   Node 96  – VHS_VideoCombine  (low-res output → input to pass 2)
#
# Frame count is intentionally NOT exposed: nodes 822/825/826 derive the 4-way
# split from 257 (must stay 4n+1), so changing it would desync pass 2's splitter.
SHOWCASE_FIRST_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    "positive_prompt": [("6", "inputs", "text")],
    "negative_prompt": [("7", "inputs", "text")],
    "seed":            [("133", "inputs", "value")],
    "source_image":    [("884", "inputs", "image")],
}

# Pass 2 (wan_showcase_2nd.json) — load pass-1 video + sheet, split into 4,
# upscale + ClownsharKSampler refine + RIFE, re-batch, RTX super-res, combine:
#   Node 6   – CLIPTextEncode        (positive — same showcase prompt)
#   Node 7   – CLIPTextEncode        (negative)
#   Nodes 655/665/666/667 – ClownsharKSampler_Beta (per-chunk refiners; seed)
#   Node 884 – LoadImage             (multiview contact sheet, anchor)
#   Node 887 – VHS_LoadVideo         (the low-res mp4 from pass 1; `video` filename)
#   Node 883 – VHS_VideoCombine      (final RTX-upscaled output)
SHOWCASE_SECOND_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    "positive_prompt": [("6", "inputs", "text")],
    "negative_prompt": [("7", "inputs", "text")],
    "seed": [
        ("655", "inputs", "seed"),
        ("665", "inputs", "seed"),
        ("666", "inputs", "seed"),
        ("667", "inputs", "seed"),
    ],
    "source_image": [("884", "inputs", "image")],
    "input_video":  [("887", "inputs", "video")],
    # Per-chunk frame count for FL_VideoBatchSplitter (node 478). Must equal
    # (loaded_frames)//output_count or the splitter errors. The exported graph
    # wired this to the 257 total; the route injects the correct value.
    "chunk_frames": [("478", "inputs", "frames_per_batch")],
    # Per-chunk conditioning length for WanImageToVideo (node 489) = chunk frames
    # + 1 inserted anchor. Must match the chunk latent or sampling tensor-mismatch
    # errors. Also wired to the 257 total in the exported graph.
    "chunk_length": [("489", "inputs", "length")],
}


PARAM_MAP: Dict[str, Dict[str, List[Tuple[str, str, str]]]] = {
    "image_first": IMAGE_FIRST_PARAM_MAP,
    "image_first_flux": IMAGE_FIRST_FLUX_PARAM_MAP,
    "image_first_anima": IMAGE_FIRST_ANIMA_PARAM_MAP,
    "image_first_zimage": IMAGE_FIRST_ZIMAGE_PARAM_MAP,
    "image_first_krea2": IMAGE_FIRST_KREA2_PARAM_MAP,
    "image_second": IMAGE_SECOND_PARAM_MAP,
    "image_second_flux": IMAGE_SECOND_FLUX_PARAM_MAP,
    "image_second_anima": IMAGE_SECOND_ANIMA_PARAM_MAP,
    "image_second_zimage": IMAGE_SECOND_ZIMAGE_PARAM_MAP,
    "image_second_krea2": IMAGE_SECOND_KREA2_PARAM_MAP,
    "image_third": IMAGE_THIRD_PARAM_MAP,
    # Detail pass reuses the second-pass plumbing (same node ids: 83 ckpt, 90 LoRA
    # stack, 201 latent, 29 prompt, 82 seed, 109 save). apply_param_map skips the
    # re-sample targets (20/35/99) that image_detail.json omits.
    "image_detail": IMAGE_SECOND_PARAM_MAP,
    "video_prompt": VIDEO_PROMPT_PARAM_MAP,
    "video_single": VIDEO_SINGLE_PARAM_MAP,
    "video_transition": VIDEO_TRANSITION_PARAM_MAP,
    "edit_inpaint": EDIT_INPAINT_PARAM_MAP,
    "edit_instruct": EDIT_INSTRUCT_PARAM_MAP,
    "edit_replace": EDIT_REPLACE_PARAM_MAP,
    "edit_outpaint": EDIT_OUTPAINT_PARAM_MAP,
    "edit_camera": EDIT_CAMERA_PARAM_MAP,
    "sam_segment": SAM_SEGMENT_PARAM_MAP,
    "bg_remove": BG_REMOVE_PARAM_MAP,
    "preprocess_pose": PREPROCESS_POSE_PARAM_MAP,
    "preprocess_depth": PREPROCESS_DEPTH_PARAM_MAP,
    "preprocess_lineart": PREPROCESS_LINEART_PARAM_MAP,
    "preprocess_canny": PREPROCESS_CANNY_PARAM_MAP,
    "vid2vid": VID2VID_PARAM_MAP,
    "showcase_first": SHOWCASE_FIRST_PARAM_MAP,
    "showcase_second": SHOWCASE_SECOND_PARAM_MAP,
}
