"""
Pydantic request/response models shared across routes.
"""
from typing import List, Optional
from pydantic import BaseModel


class LoRAItem(BaseModel):
    name: str
    strength_model: float = 1.0
    strength_clip: float = 1.0


class StageParams(BaseModel):
    positive_prompt: Optional[str] = None
    negative_prompt: Optional[str] = None
    seed: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None

    mapping_styles: Optional[str] = None

    image_lora_mapping: Optional[str] = None
    lora_mapping: Optional[str] = None

    path: Optional[str] = None
    checkpoint: Optional[str] = None
    output_prefix: Optional[str] = None
    loras: Optional[List[LoRAItem]] = None

    # Per-arch sampler settings (mapped to arch-specific nodes in param_maps).
    steps: Optional[int] = None
    cfg: Optional[float] = None
    sampler: Optional[str] = None

    # Model architecture: "illustrious" (default/SDXL), "flux", "anima", "z-image"
    model_arch: Optional[str] = None

    # Flux-specific
    flux_guidance: Optional[float] = None

    # Inter-step references (set by backend, not user)
    latent_filename: Optional[str] = None   # Step 2 loads this latent file
    input_image: Optional[str] = None       # Step 3 loads this image file
    save_latent_prefix: Optional[str] = None  # Step 1 saves latent with this prefix

    # ── Direct (BW-free) path — frontend-resolved prompt + literal LoRA
    # stack. Ignored by the bundled BranchingWildcard workflows; bindable on
    # user workflows via the feature slots (resolved_prompt → text encode,
    # lora_stack → a CR LoRA Stack node).
    resolved_prompt: Optional[str] = None
    lora_stack: Optional[List[dict]] = None  # [{path, strength}]
    # Composite pose map from the composition builder's pose stage. Sent as a
    # data URL; the queue route uploads it to ComfyUI input/ and replaces the
    # value with the filename before injection (bind to a ControlNet /
    # pose-conditioned workflow's LoadImage via the feature slot).
    pose_image: Optional[str] = None
    # Scene depth map (data URL or filename; uploaded like pose_image).
    # Drives depth-conditioned workflows — bundled krea2 firstpass activates
    # its Control-LoRA branch when this is present (strip_krea2_control), and
    # the union-ControlNet firstpasses (SDXL/Z-Image/Flux) keep their depth
    # chain (strip_controlnet).
    depth_image: Optional[str] = None
    # Scene canny/edge map (uploaded like depth/pose). Feeds the union
    # ControlNet branch's canny chain when present; other archs drop it.
    canny_image: Optional[str] = None
    # Regional pass (phase 2 of the two-phase multi-character pipeline,
    # regionalConditioningWith_v20): the APPROVED phase-1 base image (data URL
    # / view URL / filename; uploaded like the control maps).
    # build_regional_pass rewires the pose/depth ControlNet branches to
    # preprocess THIS image in-graph (DWPose 0.9 / DepthAnything 0.45) and
    # swaps the empty latent for VAEEncode(base) — denoise stays 1.0, so the
    # base contributes structure only, reference-exact.
    base_image: Optional[str] = None
    # Regional / masked prompting: [{prompt, mask}] where mask is a white-on-
    # black region image (data URL or filename, uploaded like the control
    # maps). build_regions splices a ConditioningSetMask/Combine chain onto the
    # base positive (node 29) — model-agnostic across every arch.
    regions: Optional[List[dict]] = None  # [{prompt, mask}]
    # Regional prompting: the background/location prompt, applied to the INVERTED
    # union of the character masks (build_regions). Node 29 stays style-only.
    background_prompt: Optional[str] = None
    # Regional prompting via Attention Couple (ppm) instead of ConditioningSetMask
    # — hard attention separation (illustrious/anima). Region prompts carry style.
    attention_couple: Optional[bool] = None
    # Per-character detail pass (second pass only) — the real per-region LoRA
    # isolation. [{mask, prompt, loras, body?, face?, hand?, denoise?, hand_denoise?}]
    # where mask = white-on-black silhouette and loras = that character's
    # [{path, strength}]. build_detailers replaces the whole-frame FaceDetailers
    # with a per-character DetailerForEach chain, each sampled with ONLY that
    # character's LoRA. None/empty → the shipped global face+hand pass runs.
    detail_regions: Optional[List[dict]] = None
    # Per-control ControlNet strengths (bound to the union apply nodes
    # 222 depth / 232 pose / 242 canny). None → the workflow's baked defaults
    # (depth 0.8, pose 0.9, canny 0.7).
    depth_strength: Optional[float] = None
    pose_strength: Optional[float] = None
    canny_strength: Optional[float] = None
    # Per-control apply timing window (start/end percent of sampling).
    depth_start: Optional[float] = None
    depth_end: Optional[float] = None
    pose_start: Optional[float] = None
    pose_end: Optional[float] = None
    canny_start: Optional[float] = None
    canny_end: Optional[float] = None


class VideoParams(BaseModel):
    positive_prompt: Optional[str] = None
    negative_prompt: Optional[str] = None
    seed: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None
    length: Optional[int] = None           # number of frames (e.g. 97)
    steps: Optional[int] = None            # sampling steps
    cfg: Optional[float] = None            # classifier-free guidance
    frame_rate: Optional[int] = None       # output FPS
    ltx_model: Optional[str] = None        # LTX checkpoint name
    # Image references (set by backend)
    start_image: Optional[str] = None      # filename in ComfyUI input/
    end_image: Optional[str] = None        # filename in ComfyUI input/ (transition only)


class EditParams(BaseModel):
    positive_prompt: Optional[str] = None
    negative_prompt: Optional[str] = None
    edit_instruction: Optional[str] = None  # For instruct-based editing
    seed: Optional[int] = None
    steps: Optional[int] = None
    cfg: Optional[float] = None
    denoise: Optional[float] = None
    checkpoint: Optional[str] = None        # Inpaint model name
    flux_model: Optional[str] = None        # Flux UNET name
    qwen_model: Optional[str] = None        # Qwen VL model name
    camera_prompt: Optional[str] = None     # Camera angle prompt (<sks> ...)
    lora_name: Optional[str] = None         # Camera LoRA filename
    lora_strength: Optional[float] = None   # Camera LoRA strength
    # Image references (set by backend)
    source_image: Optional[str] = None      # filename in ComfyUI input/
    mask_image: Optional[str] = None        # filename in ComfyUI input/ (inpaint only)
    ref_image1: Optional[str] = None        # reference image 1 filename in input/
    ref_image2: Optional[str] = None        # reference image 2 filename in input/


class PromptGenParams(BaseModel):
    keywords: Optional[str] = None
    source_image: Optional[str] = None      # filename in ComfyUI input/
    ollama_url: Optional[str] = None
    ollama_model: Optional[str] = None
    ollama_seed: Optional[int] = None
    ollama_enable_seed: Optional[bool] = None  # False when seed is -1 (random)
    ollama_temperature: Optional[float] = None
    ollama_enable_num_ctx: Optional[bool] = None
    ollama_num_ctx: Optional[int] = None
    system_prompt: Optional[str] = None
    resize_width: Optional[int] = None
    resize_height: Optional[int] = None


class WanSviChainParams(BaseModel):
    """Parameters for Wan SVI chained video generation."""
    positive_prompt: Optional[str] = None
    negative_prompt: Optional[str] = None
    seed: Optional[int] = None
    megapixels: Optional[float] = None
    length: Optional[int] = None           # frames per segment (e.g. 41)
    high_steps: Optional[int] = None
    low_steps: Optional[int] = None
    cfg: Optional[float] = None
    motion_latent_count: Optional[int] = None
    slots_to_cut: Optional[int] = None
    frame_rate: Optional[int] = None
    crf: Optional[int] = None
    # Model overrides
    high_noise_unet: Optional[str] = None
    low_noise_unet: Optional[str] = None


class RunPayload(BaseModel):
    stage: str
    params: StageParams
