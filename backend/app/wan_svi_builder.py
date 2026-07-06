"""
Template-based workflow builder for Wan SVI single-shot video generation.

Loads workflows/wan_svi_segment.json (the kijai WanVideoWrapper SVIPro graph)
and configures it for a single shot image.

NOTE: This base template is single-shot — one anchor LoadImage, no end-frame
node. The MULTI-shot chain (board drag-select of 2+ different anchors) is NOT
representable here and stays out of scope; build_segment_workflows raises for
multi-shot input.

Single-anchor EXTEND (segment_index >= 1) IS supported via a second template,
wan_svi_chain_segment.json (Gen-3 = this graph + LoadLatent 2322 /
ImageBatchExtendWithOverlap 2323 / VHS_LoadVideo 2325 / VHS_VideoCombine 2326).
It keeps the same anchor image and appends a new segment that continues from the
previous segment's saved latent (node 2319) + combined video, joined by a
last-5-frames overlap blend. Per-segment the pose LoRA (via the wildcard) and
prompt change; continuity rides the latent + overlap.

Single-shot mode (N == 1):
  "first_frame": the shot image is the anchor (first frame).
  "last_frame":  same image used as the anchor (this graph has no separate
                 end-frame path, so both modes resolve to the anchor image).

Key node IDs in wan_svi_segment.json (kijai WanVideoWrapper):
  2315  LoadImage              — anchor image
  2320  ImageResizeKJv2        — output width/height
  660   WanVideoTextEncode     — positive_prompt + negative_prompt
  2316  WanVideoSVIProEmbeds   — num_frames, motion_latent_count
  664   INTConstant "Steps"    — total sampler steps
  651   INTConstant "Split"    — high/low boundary (start_step of low pass)
  665   CreateCFGScheduleFloatList — cfg_scale_start / cfg_scale_end
  1884  Seed (rgthree)         — wildcard/seed
  2049  WanVideoSamplerv2      — high-noise pass seed
  2051  WanVideoSamplerv2      — low-noise pass seed
  662   WanVideoModelLoader    — high-noise UNET
  663   WanVideoModelLoader    — low-noise UNET
  2318  WanVideoVAELoader      — VAE
  646   LoadWanVideoT5TextEncoder — T5 text encoder
  30    VHS_VideoCombine       — frame_rate, crf, filename_prefix (video output)
"""
import copy
import json
import os
from typing import Any, Dict, List, Optional

from app.config import PROJECT_DIR


# ── Default settings (match the authored wan_svi_segment.json) ──────────────

WAN_SVI_DEFAULTS = {
    "length": 81,                 # num_frames (must be 4n+1)
    "width": 1280,                # output width  (hardware cap: <= 1280x720)
    "height": 720,                # output height
    "steps_total": 8,             # node 664
    "split_step": 4,              # node 651 (high/low boundary)
    "cfg_scale_start": 2.0,       # node 665
    "cfg_scale_end": 1.0,         # node 665
    "motion_latent_count": 2,     # node 2316
    "frame_rate": 16,             # node 30
    "crf": 19,                    # node 30
    "high_noise_unet": "DasiwaWAN22I2V14BTruevision_boundbiteHighV10.safetensors",
    "low_noise_unet": "DasiwaWAN22I2V14BTruevision_boundbiteLowV10.safetensors",
    "vae_name": "wan_2.1_vae.safetensors",
    "t5_name": "umt5-xxl-enc-bf16.safetensors",
}

# Default negative prompt (Chinese + English, from the reference workflow).
DEFAULT_NEGATIVE_PROMPT = (
    "色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，"
    "整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，"
    "画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，"
    "静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走"
)

_TEMPLATE_PATH = os.path.join(PROJECT_DIR, "workflows", "wan_svi_segment.json")
_CHAIN_TEMPLATE_PATH = os.path.join(PROJECT_DIR, "workflows", "wan_svi_chain_segment.json")


def _load_template() -> Dict[str, Any]:
    """Load the single-shot WanVideoWrapper SVIPro workflow template."""
    with open(_TEMPLATE_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def _load_chain_template() -> Dict[str, Any]:
    """Load the Gen-3 chain-segment workflow template.

    Same graph as wan_svi_segment.json plus four nodes that splice a new segment
    onto the previous one: 2322 LoadLatent (prev latent), 2323
    ImageBatchExtendWithOverlap (overlap=5 blend), 2325 VHS_LoadVideo (prev
    combined video), 2326 VHS_VideoCombine (grown combined clip).
    """
    with open(_CHAIN_TEMPLATE_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def _set(graph: Dict[str, Any], nid: str, key: str, val: Any) -> None:
    """Set inputs[key]=val on node `nid` if the node (and its inputs) exist.

    Guarded so a hand-edited graph that renames/removes a node degrades to
    "leave the authored value" rather than raising a KeyError.
    """
    node = graph.get(nid)
    if isinstance(node, dict) and isinstance(node.get("inputs"), dict):
        node["inputs"][key] = val


def _configure_single(
    graph: Dict[str, Any],
    anchor_img: str,
    prompt: str,
    neg: str,
    s: Dict[str, Any],
    seed: int,
    wildcard: Optional[Dict[str, str]] = None,
    video_prefix: str = "SB_svi/segment_000",
    endframe_int_node: Optional[str] = "2323",
) -> Dict[str, Any]:
    """Configure the single-shot SVIPro graph in-place and return it."""
    # Anchor image + output resolution
    _set(graph, "2315", "image", anchor_img)
    _set(graph, "2320", "width", int(s["width"]))
    _set(graph, "2320", "height", int(s["height"]))

    # ── BranchingWildcardNode inputs ──────────────────────────────────────
    # The two wildcard nodes (1899 HIGH, 2311 LOW) resolve a tag `path` against
    # the `mapping` tree and emit the per-tag WAN LoRA stack for each noise
    # model. They share PATH (2312) + MAPPING (2004); HIGH/LOW LoRA mappings go
    # to 2313 / 2314. Left empty the node errors, so always inject (possibly "").
    wc = wildcard or {}
    _set(graph, "2312", "text", wc.get("path", ""))
    _set(graph, "2004", "text", wc.get("mapping", ""))
    _set(graph, "2313", "text", wc.get("lora_mapping_high", ""))
    _set(graph, "2314", "text", wc.get("lora_mapping_low", ""))

    # Prompts (single node holds both positive and negative)
    _set(graph, "660", "positive_prompt", prompt)
    _set(graph, "660", "negative_prompt", neg)

    # Frame count + motion latents
    _set(graph, "2316", "num_frames", int(s["length"]))
    _set(graph, "2316", "motion_latent_count", int(s["motion_latent_count"]))

    # Step schedule: total steps + high/low boundary
    _set(graph, "664", "value", int(s["steps_total"]))
    _set(graph, "651", "value", int(s["split_step"]))

    # CFG schedule
    _set(graph, "665", "cfg_scale_start", s["cfg_scale_start"])
    _set(graph, "665", "cfg_scale_end", s["cfg_scale_end"])

    # Seeds — keep both sampler passes reproducible from the same base seed.
    _set(graph, "1884", "seed", seed)
    _set(graph, "2049", "seed", seed)
    _set(graph, "2051", "seed", seed)

    # Models / VAE / text encoder
    _set(graph, "662", "model", s["high_noise_unet"])
    _set(graph, "663", "model", s["low_noise_unet"])
    _set(graph, "2318", "model_name", s["vae_name"])
    _set(graph, "646", "model_name", s["t5_name"])

    # Video output
    _set(graph, "30", "frame_rate", int(s["frame_rate"]))
    _set(graph, "30", "crf", int(s["crf"]))
    _set(graph, "30", "filename_prefix", video_prefix)

    # End-frame extraction: the ImageFromBatch+ node reads index = num_frames - 1
    # (the last decoded frame) and SaveImage writes it. The Int feeding that index
    # differs per template (base 2323 / chain 2329); pass None to skip.
    if endframe_int_node:
        _set(graph, endframe_int_node, "value", int(s["length"]) - 1)

    return graph


def _configure_chain_segment(
    graph: Dict[str, Any],
    anchor_img: str,
    prompt: str,
    neg: str,
    s: Dict[str, Any],
    seed: int,
    prev_latent: str,
    prev_video: str,
    wildcard: Optional[Dict[str, str]] = None,
    video_prefix: str = "SB_svi/segment_001",
    combined_prefix: str = "SB_svi/combined_001",
) -> Dict[str, Any]:
    """Configure the Gen-3 chain-segment graph in-place and return it.

    The chain graph is the single-shot graph plus four nodes that append the new
    segment onto the previous one. The anchor stays the original shot image; only
    the pose LoRA (via wildcard) and prompt change per segment, while continuity
    rides the previous latent + the last-5-frames overlap blend.

    Extra nodes configured here (on top of _configure_single):
      2322 LoadLatent     — previous segment's saved latent (continuity)
      2325 VHS_LoadVideo  — previous combined video (frames to extend)
      2326 VHS_VideoCombine — grown combined clip (old + new)
      2316 motion_latent_count forced to 1 (SVIProEmbeds now takes prev_samples)

    prev_latent / prev_video must already be present in ComfyUI input/ (the route
    downloads each from /view and re-uploads it before queuing this segment).
    """
    # Shared single-shot configuration: anchor, prompts, samplers, wildcard,
    # models, and the own-clip output node 30 (this segment's standalone clip).
    _configure_single(graph, anchor_img=anchor_img, prompt=prompt, neg=neg,
                      s=s, seed=seed, wildcard=wildcard, video_prefix=video_prefix,
                      endframe_int_node="2329")

    # Continuity inputs from the previous segment.
    _set(graph, "2322", "latent", prev_latent)
    _set(graph, "2325", "video", prev_video)

    # The chain graph wires SVIProEmbeds.prev_samples, which expects a single
    # motion latent — override the single-shot default (2).
    _set(graph, "2316", "motion_latent_count", 1)

    # Grown combined clip (old + new joined by the overlap blend).
    _set(graph, "2326", "frame_rate", int(s["frame_rate"]))
    _set(graph, "2326", "crf", int(s["crf"]))
    _set(graph, "2326", "filename_prefix", combined_prefix)

    return graph


def build_segment_workflows(
    shot_filenames: List[str],
    segment_prompts: List[str],
    negative_prompt: Optional[str] = None,
    seed: int = 0,
    settings: Optional[Dict[str, Any]] = None,
    single_shot_mode: Optional[str] = None,
    segment_lengths: Optional[List[int]] = None,
    wildcard: Optional[Dict[str, str]] = None,
    segment_index: int = 0,
    prev_latent: Optional[str] = None,
    prev_video: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Build the per-segment workflow graph(s) for Wan SVI generation.

    Currently only single-shot generation is supported by the active
    wan_svi_segment template (see module docstring). Multi-shot chain input
    raises ValueError until a chain workflow is wired up.

    Args:
        shot_filenames: Image filenames already uploaded to ComfyUI input/.
        segment_prompts: Per-segment prompts (only [0] is used for single-shot).
        negative_prompt: Overrides the default negative prompt if provided.
        seed: Base seed.
        settings: Override dict for WAN_SVI_DEFAULTS keys.
        single_shot_mode: "first_frame" | "last_frame" (required here).
        segment_lengths: Per-segment frame counts; [0] overrides length.
        wildcard: BranchingWildcardNode inputs — dict with keys
            "path", "mapping", "lora_mapping_high", "lora_mapping_low".
        segment_index: 0 → base segment (Gen-2 wan_svi_segment). >= 1 → chain
            segment (Gen-3 wan_svi_chain_segment) continuing from the previous
            segment via prev_latent + prev_video.
        prev_latent: Previous segment's SaveLatent filename, already re-uploaded
            to ComfyUI input/. Required when segment_index >= 1.
        prev_video: Previous segment's combined-video filename, already
            re-uploaded to ComfyUI input/. Required when segment_index >= 1.

    Returns:
        A list with a single configured workflow graph (the requested segment).
    """
    s = {**WAN_SVI_DEFAULTS, **(settings or {})}
    neg = negative_prompt if negative_prompt is not None else DEFAULT_NEGATIVE_PROMPT

    if not single_shot_mode:
        raise ValueError(
            "Multi-shot WAN chain is not supported by the current "
            "wan_svi_segment workflow (single-shot only). Select a single shot."
        )
    if len(shot_filenames) < 1:
        raise ValueError("Single-shot mode requires at least 1 image")

    prompt = segment_prompts[0] if segment_prompts else ""
    img = shot_filenames[0]

    seg_s = s
    if segment_lengths and len(segment_lengths) > 0:
        seg_s = {**s, "length": segment_lengths[0]}

    if segment_index >= 1:
        # Chain segment: continue from the previous segment's latent + combined
        # video (Gen-3 template). Both must already be uploaded to input/.
        if not prev_latent or not prev_video:
            raise ValueError(
                "segment_index >= 1 requires prev_latent and prev_video "
                "(the previous segment's saved latent + combined video)."
            )
        graph = copy.deepcopy(_load_chain_template())
        _configure_chain_segment(
            graph, anchor_img=img, prompt=prompt, neg=neg, s=seg_s, seed=seed,
            prev_latent=prev_latent, prev_video=prev_video, wildcard=wildcard,
            video_prefix=f"SB_svi/segment_{segment_index:03d}",
            combined_prefix=f"SB_svi/combined_{segment_index:03d}",
        )
    else:
        # Base segment (0): the single-shot template. Its own clip (node 30) is
        # the "combined" video for the first segment, and it SaveLatents (2319)
        # so segment 1 can continue from it. This template has no separate
        # end-frame path, so "first_frame"/"last_frame" both resolve to the
        # single anchor image.
        graph = copy.deepcopy(_load_template())
        _configure_single(graph, anchor_img=img, prompt=prompt, neg=neg,
                          s=seg_s, seed=seed, wildcard=wildcard,
                          video_prefix="SB_svi/segment_000")

    return [graph]
