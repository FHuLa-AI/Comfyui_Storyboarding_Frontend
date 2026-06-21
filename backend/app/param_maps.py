"""
Node-level parameter mapping: tells us which workflow node/field each
logical parameter controls.

Simplified workflow (single BranchingWildcard):
  Node 108 (Text Multiline) → combined mapping for ALL entity types
  Node 93  (BranchingWildcard) → resolves path, produces text + LoRA stack
  Node 37  (CR Apply LoRA Stack) → applies resolved LoRAs to model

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

    # Single combined mapping text → the Text Multiline that feeds node 93
    "mapping_styles": [("108", "inputs", "text")],

    # LoRA mappings on node 93 (the single BW node)
    "image_lora_mapping": [("93", "inputs", "image_lora_mapping")],
    "lora_mapping": [("93", "inputs", "lora_mapping")],

    # Path on node 93 — frontend sends the fully resolved path
    "path": [("93", "inputs", "path")],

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
    "mapping_styles": [("108", "inputs", "text")],
    "image_lora_mapping": [("93", "inputs", "image_lora_mapping")],
    "lora_mapping": [("93", "inputs", "lora_mapping")],
    "path": [("93", "inputs", "path")],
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
    "mapping_styles": [("108", "inputs", "text")],
    "image_lora_mapping": [("93", "inputs", "image_lora_mapping")],
    "lora_mapping": [("93", "inputs", "lora_mapping")],
    "path": [("93", "inputs", "path")],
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
    "mapping_styles": [("108", "inputs", "text")],
    "image_lora_mapping": [("93", "inputs", "image_lora_mapping")],
    "lora_mapping": [("93", "inputs", "lora_mapping")],
    "path": [("93", "inputs", "path")],
    "checkpoint": [("83", "inputs", "unet_name")],
    # Z-Image: BasicGuider (no CFG); BasicScheduler (35) steps; KSamplerSelect (20) sampler.
    "steps": [("35", "inputs", "steps")],
    "sampler": [("20", "inputs", "sampler_name")],
    "output_prefix": [("110", "inputs", "filename_prefix")],
}

IMAGE_FIRST_ZIMAGE_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_ZIMAGE_BASE_PARAMS,
    "save_latent_prefix": [("200", "inputs", "filename_prefix")],
}

# Step 2 (secondpass): base params + latent_filename for LoadLatent node 201
# Override output_prefix to point at step 2's SaveImage (node 109)
IMAGE_SECOND_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_BASE_PARAMS,
    "output_prefix": [("109", "inputs", "filename_prefix")],
    "latent_filename": [("201", "inputs", "latent")],
}

# Per-arch secondpass (Flux / Anima / Z-Image). These mirror their firstpass
# loaders but load the step-1 latent (node 201), upscale it (node 11), and refine
# with a baked denoise. Only plumbing is injected — steps/cfg/sampler/denoise stay
# in the workflow JSON so the refine settings are tuned there, not overridden by
# the firstpass arch settings. Node-ID contract: 201 latent, 109 save, 108 mapping,
# 93 BW, 82 seed, 83 UNET.
_SECOND_ARCH_COMMON: Dict[str, List[Tuple[str, str, str]]] = {
    "mapping_styles": [("108", "inputs", "text")],
    "image_lora_mapping": [("93", "inputs", "image_lora_mapping")],
    "lora_mapping": [("93", "inputs", "lora_mapping")],
    "path": [("93", "inputs", "path")],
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

# Step 3 (thirdpass): base params + input_image for LoadImage node 202
# Override output_prefix to point at step 3's SaveImage (node 79)
IMAGE_THIRD_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    **_BASE_PARAMS,
    "output_prefix": [("79", "inputs", "filename_prefix")],
    "input_image": [("202", "inputs", "image")],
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
# These are intentionally minimal — the user creates the workflow in ComfyUI
# with whatever SAM / BG-removal nodes they have installed, then exports as
# API format.  The only injected parameter is the source image filename.
#
# Default assumes LoadImage is node "1".  Adjust if your workflow differs.

SAM_SEGMENT_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    "source_image": [("1", "inputs", "image")],
}

BG_REMOVE_PARAM_MAP: Dict[str, List[Tuple[str, str, str]]] = {
    "source_image": [("1", "inputs", "image")],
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
    "image_second": IMAGE_SECOND_PARAM_MAP,
    "image_second_flux": IMAGE_SECOND_FLUX_PARAM_MAP,
    "image_second_anima": IMAGE_SECOND_ANIMA_PARAM_MAP,
    "image_second_zimage": IMAGE_SECOND_ZIMAGE_PARAM_MAP,
    "image_third": IMAGE_THIRD_PARAM_MAP,
    "video_prompt": VIDEO_PROMPT_PARAM_MAP,
    "video_single": VIDEO_SINGLE_PARAM_MAP,
    "video_transition": VIDEO_TRANSITION_PARAM_MAP,
    "edit_inpaint": EDIT_INPAINT_PARAM_MAP,
    "edit_instruct": EDIT_INSTRUCT_PARAM_MAP,
    "edit_outpaint": EDIT_OUTPAINT_PARAM_MAP,
    "edit_camera": EDIT_CAMERA_PARAM_MAP,
    "sam_segment": SAM_SEGMENT_PARAM_MAP,
    "bg_remove": BG_REMOVE_PARAM_MAP,
    "showcase_first": SHOWCASE_FIRST_PARAM_MAP,
    "showcase_second": SHOWCASE_SECOND_PARAM_MAP,
}
