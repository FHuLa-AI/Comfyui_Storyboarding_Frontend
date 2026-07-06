"""
Template-based workflow builder for LTX 2.3 sequenced video generation.

Loads workflows/ltx_chain.json as a static template and injects:
  - num_images and per-image insert_frame_N / strength_N into LTXSequencer
  - image_paths into MultiImageLoader
  - prompt, seed, dimensions, frame count, etc.

Uses WhatDreamsCost-ComfyUI nodes:
  - MultiImageLoader: loads and batches all shot images from file paths
  - LTXSequencer: inserts guide images at specific frame positions

Unlike WAN SVI (which runs per-segment), LTX chain runs a SINGLE denoise
pass over the full video length, with shot images acting as guide keyframes.

Custom nodes required:
  - WhatDreamsCost-ComfyUI (MultiImageLoader, LTXSequencer)
  - ComfyUI core LTX nodes (LTXVConditioning, EmptyLTXVLatentVideo, etc.)
"""
import copy
import json
import os
from typing import Any, Dict, List, Optional

from app.config import PROJECT_DIR


# ── Default settings ─────────────────────────────────────────────────────

LTX_CHAIN_DEFAULTS = {
    "frame_rate": 24,
    "cfg": 1.0,
    "segment_frames": 73,       # frames per segment (between two shots)
    "sigmas": "1.0, 0.995, 0.99, 0.9875, 0.975, 0.65, 0.28, 0.07, 0.0",
    "width": 1920,
    "height": 1088,
    "img_compression": 0,
    # Preview
    "preview_rate": 8,
    # NAG
    "nag_scale": 11,
    "nag_alpha": 0.25,
    "nag_tau": 2.5,
    # VAE decode
    "vae_tile_size": 512,
    "vae_overlap": 64,
    "vae_temporal_size": 2048,
    "vae_temporal_overlap": 8,
}

DEFAULT_NEGATIVE_PROMPT = (
    "text, subtitles, logo, low quality, distorted, bad anatomy, oversaturated, "
    "pixelated, low resolution, grainy, compression artifacts, jpeg artifacts, "
    "glitches, watermark, signature, copyright"
)

_TEMPLATE_PATH = os.path.join(PROJECT_DIR, "workflows", "ltx_chain.json")


def _load_template() -> Dict[str, Any]:
    """Load the editable LTX chain workflow template."""
    with open(_TEMPLATE_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def build_ltx_chain(
    shot_filenames: List[str],
    prompt: str,
    negative_prompt: Optional[str] = None,
    seed: int = 0,
    settings: Optional[Dict[str, Any]] = None,
    segment_lengths: Optional[List[int]] = None,
    single_shot_mode: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Build a ComfyUI workflow graph for LTX 2.3 sequenced video.

    Loads the template and injects:
      - MultiImageLoader.image_paths (newline-separated filenames)
      - LTXSequencer.num_images + per-image insert_frame_N / strength_N
      - Prompt, seed, dimensions, frame count, etc.

    Args:
        shot_filenames: Image filenames already uploaded to ComfyUI input/.
        prompt: Text prompt for the entire video generation.
        negative_prompt: Override the default negative prompt.
        seed: Seed for RandomNoise node.
        settings: Override dict for LTX_CHAIN_DEFAULTS keys.
        segment_lengths: Per-segment frame counts (between adjacent shots).
        single_shot_mode: None | "first_frame" | "last_frame".
    """
    s = {**LTX_CHAIN_DEFAULTS, **(settings or {})}
    neg = negative_prompt if negative_prompt is not None else DEFAULT_NEGATIVE_PROMPT
    num_shots = len(shot_filenames)

    if num_shots < 1:
        raise ValueError("Need at least 1 shot image")

    # ── Calculate frame positions ────────────────────────────────────────
    if num_shots == 1:
        total_frames = (segment_lengths[0] if segment_lengths else s["segment_frames"])
        frame_positions = [0] if single_shot_mode != "last_frame" else [total_frames - 1]
    else:
        seg_frames = []
        for i in range(num_shots - 1):
            if segment_lengths and i < len(segment_lengths):
                seg_frames.append(segment_lengths[i])
            else:
                seg_frames.append(s["segment_frames"])

        total_frames = sum(seg_frames)
        frame_positions = [0]
        cumulative = 0
        for sf in seg_frames:
            cumulative += sf
            frame_positions.append(cumulative - 1)

    # ── Load template and configure ──────────────────────────────────────
    graph = copy.deepcopy(_load_template())

    # Prompts
    graph["121"]["inputs"]["text"] = prompt
    graph["110"]["inputs"]["text"] = neg

    # Seed
    graph["115"]["inputs"]["noise_seed"] = seed

    # Frame count
    graph["112"]["inputs"]["value"] = total_frames

    # Dimensions
    graph["108"]["inputs"]["width"] = s["width"]
    graph["108"]["inputs"]["height"] = s["height"]

    # Frame rate
    graph["129"]["inputs"]["value"] = float(s["frame_rate"])
    graph["130"]["inputs"]["value"] = s["frame_rate"]

    # CFG
    graph["128"]["inputs"]["cfg"] = s["cfg"]

    # Sigmas
    graph["164"]["inputs"]["sigmas"] = s["sigmas"]

    # NAG settings
    if "222" in graph:
        graph["222"]["inputs"]["nag_scale"] = s["nag_scale"]
        graph["222"]["inputs"]["nag_alpha"] = s["nag_alpha"]
        graph["222"]["inputs"]["nag_tau"] = s["nag_tau"]

    # Preview rate
    if "220" in graph:
        graph["220"]["inputs"]["preview_rate"] = s["preview_rate"]

    # VAE decode settings
    graph["126"]["inputs"]["tile_size"] = s["vae_tile_size"]
    graph["126"]["inputs"]["overlap"] = s["vae_overlap"]
    graph["126"]["inputs"]["temporal_size"] = s["vae_temporal_size"]
    graph["126"]["inputs"]["temporal_overlap"] = s["vae_temporal_overlap"]

    # ── MultiImageLoader ─────────────────────────────────────────────────
    image_paths_str = "\n".join(shot_filenames)
    graph["multi_image_loader"]["inputs"]["image_paths"] = image_paths_str
    graph["multi_image_loader"]["inputs"]["width"] = s["width"]
    graph["multi_image_loader"]["inputs"]["height"] = s["height"]
    graph["multi_image_loader"]["inputs"]["img_compression"] = s["img_compression"]

    # ── LTXSequencer — dynamic per-image inputs ──────────────────────────
    seq = graph["ltx_sequencer"]["inputs"]
    seq["num_images"] = num_shots
    seq["frame_rate"] = s["frame_rate"]

    # Clear any existing insert_frame_N / strength_N from template
    keys_to_remove = [k for k in seq if k.startswith("insert_frame_") or k.startswith("strength_")]
    for k in keys_to_remove:
        del seq[k]

    # Set per-image frame positions and strengths (1-based indexing)
    for i in range(num_shots):
        idx = i + 1
        seq[f"insert_frame_{idx}"] = frame_positions[i]
        seq[f"strength_{idx}"] = 1.0

    return graph
