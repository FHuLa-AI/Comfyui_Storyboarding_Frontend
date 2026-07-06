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
    "image_first_krea2": os.path.join(PROJECT_DIR, "workflows", "image_firstpass_krea2.json"),
    "image_second": os.path.join(PROJECT_DIR, "workflows", "image_secondpass.json"),
    "image_second_flux": os.path.join(PROJECT_DIR, "workflows", "image_secondpass_flux.json"),
    "image_second_anima": os.path.join(PROJECT_DIR, "workflows", "image_secondpass_anima.json"),
    "image_second_zimage": os.path.join(PROJECT_DIR, "workflows", "image_secondpass_zimage.json"),
    "image_second_krea2": os.path.join(PROJECT_DIR, "workflows", "image_secondpass_krea2.json"),
    "image_third": os.path.join(PROJECT_DIR, "workflows", "image_thirdpass.json"),
    # Per-character detail pass (regional LoRA isolation): decodes the step-1 AC
    # latent and runs ONLY the per-character detailers — no LatentUpscaleBy /
    # global re-diffusion (that lives in image_second and destroys the regional
    # composition). Modeled on regionalConditioningWith_v20's detailer phase.
    "image_detail": os.path.join(PROJECT_DIR, "workflows", "image_detail.json"),
    "video_prompt": os.path.join(PROJECT_DIR, "workflows", "video_prompt.json"),
    "video_single": os.path.join(PROJECT_DIR, "workflows", "video_single.json"),
    "video_transition": os.path.join(PROJECT_DIR, "workflows", "video_transition.json"),
    "edit_inpaint": os.path.join(PROJECT_DIR, "workflows", "edit_inpaint.json"),
    "edit_instruct": os.path.join(PROJECT_DIR, "workflows", "edit_instruct.json"),
    # Character replacement (M1-HAILMARY): edit_instruct minus the
    # multiple-angles LoRA — swaps a generic figure for a referenced character.
    "edit_replace": os.path.join(PROJECT_DIR, "workflows", "edit_replace.json"),
    "edit_camera": os.path.join(PROJECT_DIR, "workflows", "edit_camera.json"),
    "edit_outpaint": os.path.join(PROJECT_DIR, "workflows", "edit_outpaint.json"),
    # Swappable workflows — user exports from ComfyUI and drops in workflows/
    "sam_segment": os.path.join(PROJECT_DIR, "workflows", "sam_segment.json"),
    "bg_remove": os.path.join(PROJECT_DIR, "workflows", "bg_remove.json"),
    # Reference preprocessing (pose/depth/lineart/canny extraction) — starters
    # bundled; swap via the feature workflow slots or replace the files.
    "preprocess_pose": os.path.join(PROJECT_DIR, "workflows", "preprocess_pose.json"),
    "preprocess_depth": os.path.join(PROJECT_DIR, "workflows", "preprocess_depth.json"),
    "preprocess_lineart": os.path.join(PROJECT_DIR, "workflows", "preprocess_lineart.json"),
    "preprocess_canny": os.path.join(PROJECT_DIR, "workflows", "preprocess_canny.json"),
    # vid2vid — user-supplied (engine-specific); export in API format and bind
    # via the feature slot, or place as workflows/vid2vid.json.
    "vid2vid": os.path.join(PROJECT_DIR, "workflows", "vid2vid.json"),
    # SVI / LTX chain — editable templates loaded by their builders
    "wan_svi_segment": os.path.join(PROJECT_DIR, "workflows", "wan_svi_segment.json"),
    # Gen-3 chain segment (= wan_svi_segment + LoadLatent/ImageBatchExtendWithOverlap/
    # VHS_LoadVideo/VHS_VideoCombine) used to append segments >= 1 onto a fixed anchor.
    "wan_svi_chain_segment": os.path.join(PROJECT_DIR, "workflows", "wan_svi_chain_segment.json"),
    "ltx_chain": os.path.join(PROJECT_DIR, "workflows", "ltx_chain.json"),
    # Character showcase — two-stage WAN pipeline (low-res 257f pass → split/
    # upscale/refine/RIFE/RTX combine). Driven by routes/video.py showcase/*.
    "showcase_first": os.path.join(PROJECT_DIR, "workflows", "wan_showcase_1st.json"),
    "showcase_second": os.path.join(PROJECT_DIR, "workflows", "wan_showcase_2nd.json"),
}

# The ComfyUI URL; override via COMFYUI_URL env var
ENV_COMFYUI_URL = os.environ.get("COMFYUI_URL", "http://127.0.0.1:8188")

# ── Server-side data (JSON files) ───────────────────────────────────
# NOTE: these were referenced by storage.py but never defined — importing
# app.storage crashed. Defined here so server-side persistence actually works.
DATA_DIR = os.path.join(BASE_DIR, "data")
ENTITIES_DIR = os.path.join(DATA_DIR, "entities")
GALLERIES_DIR = os.path.join(DATA_DIR, "galleries")
ENTITY_TYPES = ["styles", "characters", "locations", "actions"]

# User-imported custom workflow definitions (graph + input/output bindings)
CUSTOM_WORKFLOWS_FILE = os.path.join(DATA_DIR, "custom_workflows.json")
# Bundled importable templates (definition JSONs, *.sbwf.json)
CUSTOM_WORKFLOW_TEMPLATES_DIR = os.path.join(PROJECT_DIR, "workflows", "templates")

# SaveImage node IDs per stage (used to collect output images)
STAGE_ROOTS: Dict[str, List[str]] = {
    "image_first": ["110"],
    "image_first_flux": ["110"],
    "image_first_anima": ["110"],
    "image_first_zimage": ["110"],
    "image_first_krea2": ["110"],
    "image_second": ["109"],
    "image_second_flux": ["109"],
    "image_second_anima": ["109"],
    "image_second_zimage": ["109"],
    "image_second_krea2": ["109"],
    "image_third": ["79"],
    "video_prompt": ["9"],       # ShowText node — text output
    "video_single": ["75"],      # SaveVideo node
    "video_transition": ["75"],     # SaveVideo node (same as video_single)
    "edit_inpaint": ["9"],
    "edit_instruct": ["9"],
    "edit_replace": ["9"],       # same output as edit_instruct
    "edit_camera": ["9"],
    "edit_color_paint": ["9"],   # same output as edit_instruct
    "edit_outpaint": ["9"],      # same output as edit_instruct
    "sam_segment": ["9"],        # segment map output (adjust node ID to match your workflow)
    "bg_remove": ["9"],          # transparent PNG output (adjust node ID to match your workflow)
    "preprocess_pose": ["9"],
    "preprocess_depth": ["9"],
    "preprocess_lineart": ["9"],
    "preprocess_canny": ["9"],
    "vid2vid": ["9"],            # video output node (VHS_VideoCombine / SaveVideo)
    "wan_svi_segment": ["video_output"],  # VHS_VideoCombine node (per-segment template)
    "wan_svi_chain_segment": ["2326"],    # VHS_VideoCombine — grown combined clip (own clip = node 30)
    "ltx_chain": ["75"],                 # SaveVideo node (template-based LTX workflow)
    "showcase_first": ["96"],            # VHS_VideoCombine — low-res 257f output
    "showcase_second": ["883"],          # VHS_VideoCombine — final RTX-upscaled output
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
    # Context window for the vision prompt model. The prompt (image + system)
    # is ~2k tokens; the old 4096 default left too little room and generations
    # were truncated mid-output. Enable + raise so output fits.
    "ollama_enable_num_ctx": True,
    "ollama_num_ctx": 16384,
}

# Wan SVI defaults live in wan_svi_builder.WAN_SVI_DEFAULTS (the only copy —
# a stale duplicate here, with legacy kijai-era keys nothing imported, was
# removed 2026-07-06; routes/video.py filters request settings by the
# builder's keys).

# Character showcase pipeline defaults. The prompt drives the output far more
# than the seed (Multiscene Photoshoot LoRA), so the frontend builds it from an
# action library; the negative prompt is overridable from the settings page.
SHOWCASE_DEFAULTS = {
    "seed": -1,
    "negative_prompt": (
        "deformed, contortion, cripple, broken, grotesque, weird, horror, "
        "conjoined, twins, talking, chattering"
    ),
}

# Pass 1 generates SHOWCASE_FRAME_COUNT frames. Pass 2 drops the first frame
# (VHS_SelectEveryNthImage skip_first_images=1) → SHOWCASE_FRAME_COUNT-1, then
# FL_VideoBatchSplitter (node 478) splits it into SHOWCASE_CHUNK_OUTPUTS equal
# chunks. Each chunk = (count-1)//outputs frames; the splitter requires
# frames_per_batch == that, or it errors with a frame-count mismatch. The
# exported workflow wired frames_per_batch to the 257 total by mistake, so we
# inject the correct per-chunk size (see SHOWCASE_SECOND_PARAM_MAP chunk_frames).
SHOWCASE_FRAME_COUNT = 257
SHOWCASE_CHUNK_OUTPUTS = 4
SHOWCASE_CHUNK_FRAMES = (SHOWCASE_FRAME_COUNT - 1) // SHOWCASE_CHUNK_OUTPUTS  # 64
# Before sampling, each 64-frame chunk gets the anchor image inserted at index 0
# (InsertImagesToBatchIndexed) → 65 frames. WanImageToVideo (node 489) builds the
# per-chunk conditioning, so its `length` must be that 65 — not the 257 total, or
# the conditioning latent (temporal 65) won't match the chunk latent (temporal 17)
# and sampling errors with a tensor-size mismatch. Also lost in the workflow split.
SHOWCASE_CHUNK_LENGTH = SHOWCASE_CHUNK_FRAMES + 1  # 65
