"""
Centralized configuration: paths, workflow files, defaults, and environment.
"""
import os
from typing import Dict, List

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # -> backend/
PROJECT_DIR = os.path.dirname(BASE_DIR)  # -> StoryBoard/ (project root)

WORKFLOW_FILES: Dict[str, str] = {
    "image_first": os.path.join(PROJECT_DIR, "workflows", "image_firstpass.json"),
    "image_first_flux": os.path.join(PROJECT_DIR, "workflows", "image_firstpass_flux.json"),
    "image_first_anima": os.path.join(PROJECT_DIR, "workflows", "image_firstpass_anima.json"),
    "image_first_zimage": os.path.join(PROJECT_DIR, "workflows", "image_firstpass_zimage.json"),
    "image_second": os.path.join(PROJECT_DIR, "workflows", "image_secondpass.json"),
    "image_third": os.path.join(PROJECT_DIR, "workflows", "image_thirdpass.json"),
    "video_prompt": os.path.join(PROJECT_DIR, "workflows", "video_prompt.json"),
    "video_single": os.path.join(PROJECT_DIR, "workflows", "video_single.json"),
    "video_transition": os.path.join(PROJECT_DIR, "workflows", "video_transition.json"),
    "edit_inpaint": os.path.join(PROJECT_DIR, "workflows", "edit_inpaint.json"),
    "edit_instruct": os.path.join(PROJECT_DIR, "workflows", "edit_instruct.json"),
    "edit_camera": os.path.join(PROJECT_DIR, "workflows", "edit_camera.json"),
    "edit_outpaint": os.path.join(PROJECT_DIR, "workflows", "edit_outpaint.json"),
    # Swappable workflows — user exports from ComfyUI and drops in workflows/
    "sam_segment": os.path.join(PROJECT_DIR, "workflows", "sam_segment.json"),
    "bg_remove": os.path.join(PROJECT_DIR, "workflows", "bg_remove.json"),
    # SVI / LTX chain — editable templates loaded by their builders
    "wan_svi_segment": os.path.join(PROJECT_DIR, "workflows", "wan_svi_segment.json"),
    "ltx_chain": os.path.join(PROJECT_DIR, "workflows", "ltx_chain.json"),
}

# The ComfyUI URL; override via COMFYUI_URL env var
ENV_COMFYUI_URL = os.environ.get("COMFYUI_URL", "http://127.0.0.1:8188")

# SaveImage node IDs per stage (used to collect output images)
STAGE_ROOTS: Dict[str, List[str]] = {
    "image_first": ["110"],
    "image_first_flux": ["110"],
    "image_first_anima": ["110"],
    "image_first_zimage": ["110"],
    "image_second": ["109"],
    "image_third": ["79"],
    "video_prompt": ["9"],       # ShowText node — text output
    "video_single": ["75"],      # SaveVideo node
    "video_transition": ["75"],     # SaveVideo node (same as video_single)
    "edit_inpaint": ["9"],
    "edit_instruct": ["9"],
    "edit_camera": ["9"],
    "edit_color_paint": ["9"],   # same output as edit_instruct
    "edit_outpaint": ["9"],      # same output as edit_instruct
    "sam_segment": ["9"],        # segment map output (adjust node ID to match your workflow)
    "bg_remove": ["9"],          # transparent PNG output (adjust node ID to match your workflow)
    "wan_svi_segment": ["video_output"],  # VHS_VideoCombine node (per-segment template)
    "ltx_chain": ["75"],                 # SaveVideo node (template-based LTX workflow)
}

# Map save-node IDs to step numbers for multi-step results
STEP_NODE_MAP: Dict[str, int] = {
    "110": 1,  # step 1 – first pass
    "109": 2,  # step 2 – second pass (upscale + face detail)
    "79":  3,  # step 3 – third pass (iterative upscale + face detail)
}

# VHS_VideoCombine output node for video stages
VIDEO_OUTPUT_NODE: str = "10"

DEFAULTS = {
    "seed": -1,
    "width": 768,
    "height": 1360,
}

EDIT_DEFAULTS = {
    "seed": -1,
    "steps": 30,
    "cfg": 7.0,
    "denoise": 0.85,
}

VIDEO_DEFAULTS = {
    "seed": -1,
    "width": 1080,
    "height": 1920,
    "length": 300,
    "cfg": 1.0,
    "frame_rate": 30,
}

PROMPT_DEFAULTS = {
    "ollama_seed": 0,
    "ollama_temperature": 0.8,
}

# Wan SVI chain defaults — see wan_svi_builder.py for full set
WAN_SVI_DEFAULTS = {
    "megapixels": 0.5,
    "length": 41,
    "high_steps": 1,
    "low_steps": 3,
    "cfg": 1,
    "motion_latent_count": 1,
    "slots_to_cut": 1,
    "frame_rate": 16,
    "crf": 19,
}
