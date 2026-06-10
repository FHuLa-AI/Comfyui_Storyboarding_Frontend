"""
Template-based workflow builder for Wan SVI2Pro-FLF chained video generation.

Loads workflows/wan_svi_segment.json as a single-segment template and
configures it per-segment.  For multi-shot chains the backend runs
the template once per segment, using ComfyUI's built-in SaveLatent /
LoadLatent to chain the cut latent between runs.

Multi-shot chain (N >= 2 shots):
  Segment 0: anchor=shot[0], end=shot[1], prev_samples=vae_anchor (no prev latent)
  Segment K: anchor=shot[K], end=shot[K+1], prev_samples=LoadLatent(seg K-1 output)
  Each segment saves its WanCutLastSlot latent via SaveLatent for the next segment.

Single-shot mode (N == 1):
  "first_frame": shot image is the anchor (first frame), no end constraint.
  "last_frame":  shot image is the end target (last frame), anchor is the same
                 image but use_end_samples locks the ending.

Custom nodes required:
  - ComfyUI-Wan-SVI2Pro-FLF (WanImageToVideoSVIProFLF, WanCutLastSlot)
  - ComfyUI-VideoHelperSuite (VHS_VideoCombine)
  - Various utility nodes (rgthree, pysssss, etc.)
"""
import copy
import json
import os
from typing import Any, Dict, List, Optional

from app.config import PROJECT_DIR


# ── Default settings (match the reference workflow) ─────────────────────────

WAN_SVI_DEFAULTS = {
    "megapixels": 0.5,
    "length": 41,            # frames per segment (stride 4 → 11 latent slots)
    "high_steps": 1,
    "low_steps": 3,
    "cfg": 1,
    "sampler_name": "euler",
    "scheduler": "simple",
    "motion_latent_count": 1,
    "slots_to_cut": 1,
    "frame_rate": 16,
    "crf": 19,
    "vae_tile_size": 512,
    "vae_overlap": 64,
    "vae_temporal_size": 1000,
    "vae_temporal_overlap": 8,
    # Model paths — users override in settings
    "high_noise_unet": "DasiwaWAN22I2V14BTruevision_boundbiteHighV10.safetensors",
    "low_noise_unet": "DasiwaWAN22I2V14BTruevision_boundbiteLowV10.safetensors",
    "high_lcm_lora": "WAN\\lcm\\Wan21_I2V_14B_lightx2v_cfg_step_distill_lora_rank64.safetensors",
    "low_lcm_lora": "WAN\\lcm\\wan2.2_t2v_A14b_high_noise_lora_rank64_lightx2v_4step_1217.safetensors",
    "svi_high_lora": "WAN\\control\\SVI_Wan2.2-I2V-A14B_high_noise_lora_v2.0_pro.safetensors",
    "svi_low_lora": "WAN\\control\\SVI_Wan2.2-I2V-A14B_low_noise_lora_v2.0_pro.safetensors",
    "clip_name": "t5\\umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    "vae_name": "wan_2.1_vae.safetensors",
}

# Default negative prompt (Chinese + English mix from the reference workflow)
DEFAULT_NEGATIVE_PROMPT = (
    "色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，"
    "整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，"
    "画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，"
    "静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走"
)

_TEMPLATE_PATH = os.path.join(PROJECT_DIR, "workflows", "wan_svi_segment.json")


def _load_template() -> Dict[str, Any]:
    """Load the editable single-segment workflow template."""
    with open(_TEMPLATE_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def _configure_segment(
    graph: Dict[str, Any],
    seg: int,
    anchor_img: str,
    end_img: Optional[str],
    prompt: str,
    neg: str,
    s: Dict[str, Any],
    seed: int,
    prev_latent_file: Optional[str],
    use_end: bool = True,
    latent_save_prefix: str = "SB_svi_chain/segment_out",
) -> Dict[str, Any]:
    """
    Configure a copy of the template for one segment.

    Args:
        graph: Deep copy of the template to modify in-place.
        seg: Segment index (0-based).
        anchor_img: Filename of the anchor (first-frame) image in ComfyUI input/.
        end_img: Filename of the end image, or None.
        prompt: Positive prompt text.
        neg: Negative prompt text.
        s: Merged settings dict.
        seed: Seed for this segment.
        prev_latent_file: Path to saved latent from previous segment, or None for seg 0.
        use_end: Whether to wire end_samples.
        latent_save_prefix: Prefix for SaveLatent output.

    Returns:
        The modified graph dict (same object passed in).
    """
    # ── Images ────────────────────────────────────────────────────────────
    graph["load_anchor"]["inputs"]["image"] = anchor_img

    if end_img and use_end:
        graph["load_end"]["inputs"]["image"] = end_img
        graph["svi"]["inputs"]["use_end_samples"] = 1
        graph["svi"]["inputs"]["end_samples"] = ["vae_end", 0]
    else:
        # Remove end image nodes — not needed
        for nid in ("load_end", "resize_end", "vae_end"):
            graph.pop(nid, None)
        graph["svi"]["inputs"]["use_end_samples"] = 0
        # Remove end_samples key if present
        graph["svi"]["inputs"].pop("end_samples", None)

    # ── Previous latent (segment chaining) ────────────────────────────────
    is_first = prev_latent_file is None
    if is_first:
        # First segment: prev_samples = anchor latent, no LoadLatent needed
        graph["svi"]["inputs"]["prev_samples"] = ["vae_anchor", 0]
        graph["svi"]["inputs"]["motion_latent_count"] = 0
        # Remove the LoadLatent node — not used for segment 0
        graph.pop("load_prev_latent", None)
    else:
        # Subsequent segments: load the saved latent from previous segment
        graph["load_prev_latent"]["inputs"]["latent"] = prev_latent_file
        graph["svi"]["inputs"]["prev_samples"] = ["load_prev_latent", 0]
        graph["svi"]["inputs"]["motion_latent_count"] = s["motion_latent_count"]

    # ── Prompts ───────────────────────────────────────────────────────────
    graph["positive"]["inputs"]["text"] = prompt
    graph["negative"]["inputs"]["text"] = neg

    # ── Seed ──────────────────────────────────────────────────────────────
    graph["seed"]["inputs"]["seed"] = seed

    # ── Per-segment settings ──────────────────────────────────────────────
    graph["svi"]["inputs"]["length"] = s["length"]
    graph["megapixels"]["inputs"]["value"] = s["megapixels"]
    graph["high_steps"]["inputs"]["value"] = s["high_steps"]
    graph["low_steps"]["inputs"]["value"] = s["low_steps"]
    graph["ksampler_config"]["inputs"]["steps_total"] = s["high_steps"] + s["low_steps"]
    graph["ksampler_config"]["inputs"]["refiner_step"] = s["high_steps"]
    graph["ksampler_config"]["inputs"]["cfg"] = s["cfg"]
    graph["ksampler_config"]["inputs"]["sampler_name"] = s["sampler_name"]
    graph["ksampler_config"]["inputs"]["scheduler"] = s["scheduler"]
    graph["ksamp_high"]["inputs"]["cfg"] = s["cfg"]
    graph["ksamp_low"]["inputs"]["cfg"] = s["cfg"]
    graph["cut_last_slot"]["inputs"]["slots_to_cut"] = s["slots_to_cut"]

    # Model paths
    graph["unet_high"]["inputs"]["unet_name"] = s["high_noise_unet"]
    graph["unet_low"]["inputs"]["unet_name"] = s["low_noise_unet"]
    graph["lcm_lora_high"]["inputs"]["lora_name"] = s["low_lcm_lora"]
    graph["lcm_lora_low"]["inputs"]["lora_name"] = s["high_lcm_lora"]
    graph["svi_lora_high"]["inputs"]["lora_name"] = s["svi_high_lora"]
    graph["svi_lora_low"]["inputs"]["lora_name"] = s["svi_low_lora"]
    graph["clip_loader"]["inputs"]["clip_name"] = s["clip_name"]
    graph["vae_loader"]["inputs"]["vae_name"] = s["vae_name"]

    # VAE decode settings
    graph["vae_decode"]["inputs"]["tile_size"] = s["vae_tile_size"]
    graph["vae_decode"]["inputs"]["overlap"] = s["vae_overlap"]
    graph["vae_decode"]["inputs"]["temporal_size"] = s["vae_temporal_size"]
    graph["vae_decode"]["inputs"]["temporal_overlap"] = s["vae_temporal_overlap"]

    # Frame rate
    graph["fps_int"]["inputs"]["value"] = s["frame_rate"]

    # CRF
    graph["video_output"]["inputs"]["crf"] = s["crf"]

    # Save latent with unique prefix per segment
    graph["save_cut_latent"]["inputs"]["filename_prefix"] = latent_save_prefix

    # Video output prefix per segment
    graph["video_output"]["inputs"]["filename_prefix"] = f"SB_svi_chain/segment_{seg:03d}"

    return graph


def build_segment_workflows(
    shot_filenames: List[str],
    segment_prompts: List[str],
    negative_prompt: Optional[str] = None,
    seed: int = 0,
    settings: Optional[Dict[str, Any]] = None,
    single_shot_mode: Optional[str] = None,
    segment_lengths: Optional[List[int]] = None,
) -> List[Dict[str, Any]]:
    """
    Build a list of per-segment workflow graphs for Wan SVI generation.

    The backend queues these one at a time, waiting for each to complete
    before queuing the next.  SaveLatent / LoadLatent chain the cut
    latent between segments.

    Args:
        shot_filenames: Image filenames already uploaded to ComfyUI input/.
        segment_prompts: Per-segment prompts.
        negative_prompt: Overrides the default negative prompt if provided.
        seed: Base seed (increments per segment).
        settings: Override dict for WAN_SVI_DEFAULTS keys.
        single_shot_mode: None | "first_frame" | "last_frame".
        segment_lengths: Per-segment frame counts.

    Returns:
        List of workflow graph dicts, one per segment.
    """
    s = {**WAN_SVI_DEFAULTS, **(settings or {})}
    neg = negative_prompt if negative_prompt is not None else DEFAULT_NEGATIVE_PROMPT
    template = _load_template()

    workflows = []

    if single_shot_mode:
        # ── Single-shot: one segment ────────────────────────────────────
        if len(shot_filenames) < 1:
            raise ValueError("Single-shot mode requires at least 1 image")
        prompt = segment_prompts[0] if segment_prompts else ""
        img = shot_filenames[0]

        seg_s = s
        if segment_lengths and len(segment_lengths) > 0:
            seg_s = {**s, "length": segment_lengths[0]}

        graph = copy.deepcopy(template)

        if single_shot_mode == "first_frame":
            _configure_segment(
                graph, 0, anchor_img=img, end_img=None,
                prompt=prompt, neg=neg, s=seg_s, seed=seed,
                prev_latent_file=None, use_end=False,
                latent_save_prefix="SB_svi_chain/seg_000",
            )
        else:
            # "last_frame" — image anchors AND ends
            _configure_segment(
                graph, 0, anchor_img=img, end_img=img,
                prompt=prompt, neg=neg, s=seg_s, seed=seed,
                prev_latent_file=None, use_end=True,
                latent_save_prefix="SB_svi_chain/seg_000",
            )

        workflows.append(graph)

    else:
        # ── Multi-shot chain ────────────────────────────────────────────
        if len(shot_filenames) < 2:
            raise ValueError("Chain mode requires at least 2 shot images")
        num_segments = len(shot_filenames) - 1

        # Pad prompts if fewer than needed
        prompts = list(segment_prompts)
        while len(prompts) < num_segments:
            prompts.append(prompts[-1] if prompts else "")

        for seg in range(num_segments):
            anchor_img = shot_filenames[seg]
            end_img = shot_filenames[seg + 1]

            seg_s = s
            if segment_lengths and seg < len(segment_lengths):
                seg_s = {**s, "length": segment_lengths[seg]}

            # Previous segment's saved latent file path
            # SaveLatent appends _00001_.latent to the prefix
            prev_latent_file = None
            if seg > 0:
                prev_latent_file = f"SB_svi_chain/seg_{seg - 1:03d}_00001_.latent"

            graph = copy.deepcopy(template)
            _configure_segment(
                graph, seg,
                anchor_img=anchor_img,
                end_img=end_img,
                prompt=prompts[seg],
                neg=neg,
                s=seg_s,
                seed=seed + seg,
                prev_latent_file=prev_latent_file,
                use_end=True,
                latent_save_prefix=f"SB_svi_chain/seg_{seg:03d}",
            )

            workflows.append(graph)

    return workflows
