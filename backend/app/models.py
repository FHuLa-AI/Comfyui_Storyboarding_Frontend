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
