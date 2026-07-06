"""
Tests for the rewritten Wan SVI single-shot workflow builder.

The wan_svi_segment.json template was replaced with the kijai WanVideoWrapper
SVIPro graph (numeric node IDs). These tests lock in that build_segment_workflows
injects parameters into the correct new nodes, applies authored defaults, and
rejects multi-shot input (which the current template cannot express).

Run from the backend/ directory:
    python -m pytest tests/test_wan_svi_builder.py -v
or directly:
    python tests/test_wan_svi_builder.py
"""
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.wan_svi_builder import (
    build_segment_workflows,
    WAN_SVI_DEFAULTS,
    _load_template,
    _load_chain_template,
)


# ── Template integrity ─────────────────────────────────────────────────────

def test_template_loads_with_expected_nodes():
    t = _load_template()
    for nid in ("2315", "2320", "660", "2316", "664", "651", "665",
                "1884", "2049", "2051", "662", "663", "2318", "646", "30",
                # BranchingWildcardNode + its text inputs
                "1899", "2311", "2312", "2004", "2313", "2314",
                # End-frame extraction: ImageFromBatch+ / Int / SaveImage
                "2322", "2323", "2324"):
        assert nid in t, f"node {nid} missing from wan_svi_segment.json"


# ── Single-shot injection ──────────────────────────────────────────────────

def test_single_shot_injects_into_new_nodes():
    wf = build_segment_workflows(
        shot_filenames=["anchor.png"],
        segment_prompts=["a cat walking"],
        seed=12345,
        single_shot_mode="first_frame",
        settings={"length": 81, "width": 1280, "height": 720,
                  "frame_rate": 24, "crf": 17, "steps_total": 8, "split_step": 4},
    )
    assert len(wf) == 1
    g = wf[0]
    assert g["2315"]["inputs"]["image"] == "anchor.png"
    assert g["2320"]["inputs"]["width"] == 1280
    assert g["2320"]["inputs"]["height"] == 720
    assert g["660"]["inputs"]["positive_prompt"] == "a cat walking"
    assert g["2316"]["inputs"]["num_frames"] == 81
    assert g["664"]["inputs"]["value"] == 8
    assert g["651"]["inputs"]["value"] == 4
    assert g["2049"]["inputs"]["seed"] == 12345
    assert g["2051"]["inputs"]["seed"] == 12345
    assert g["30"]["inputs"]["frame_rate"] == 24
    assert g["30"]["inputs"]["crf"] == 17


def test_resolution_capped_defaults_within_hw_limit():
    # Defaults must not exceed the 1280x720 hardware ceiling.
    assert WAN_SVI_DEFAULTS["width"] <= 1280
    assert WAN_SVI_DEFAULTS["height"] <= 720
    assert WAN_SVI_DEFAULTS["length"] == 81


def test_defaults_single_source_of_truth():
    # The stale duplicate WAN_SVI_DEFAULTS in app.config (legacy kijai-era
    # keys, imported by nothing) was removed 2026-07-06. The builder's dict is
    # the only copy — routes/video.py filters request settings by ITS keys, so
    # every accepted override key must live here.
    from app import config
    assert not hasattr(config, "WAN_SVI_DEFAULTS"), \
        "app.config.WAN_SVI_DEFAULTS re-introduced — wan_svi_builder is the single source"
    for key in ("length", "width", "height", "steps_total", "split_step",
                "cfg_scale_start", "cfg_scale_end", "motion_latent_count",
                "frame_rate", "crf", "high_noise_unet", "low_noise_unet",
                "vae_name", "t5_name"):
        assert key in WAN_SVI_DEFAULTS, f"missing settings key: {key}"


def test_segment_lengths_override_length():
    wf = build_segment_workflows(
        ["a.png"], ["p"], single_shot_mode="first_frame", segment_lengths=[41])
    assert wf[0]["2316"]["inputs"]["num_frames"] == 41


def test_default_negative_prompt_applied():
    wf = build_segment_workflows(["a.png"], ["p"], single_shot_mode="first_frame")
    assert wf[0]["660"]["inputs"]["negative_prompt"].strip(), "negative prompt should be non-empty"


def test_custom_negative_prompt_used():
    wf = build_segment_workflows(
        ["a.png"], ["p"], single_shot_mode="first_frame", negative_prompt="blurry")
    assert wf[0]["660"]["inputs"]["negative_prompt"] == "blurry"


def test_model_paths_injected():
    wf = build_segment_workflows(
        ["a.png"], ["p"], single_shot_mode="first_frame",
        settings={"high_noise_unet": "H.safetensors", "low_noise_unet": "L.safetensors"})
    assert wf[0]["662"]["inputs"]["model"] == "H.safetensors"
    assert wf[0]["663"]["inputs"]["model"] == "L.safetensors"


# ── BranchingWildcardNode injection (path / mapping / high+low LoRAs) ───────

def test_wildcard_inputs_injected():
    wf = build_segment_workflows(
        ["a.png"], ["p"], single_shot_mode="first_frame",
        wildcard={
            "path": "Styles/noir/Full/side/hero",
            "mapping": "hero:a hero",
            "lora_mapping_high": "hero:hero_high.safetensors@1.0",
            "lora_mapping_low": "hero:hero_low.safetensors@1.0",
        })
    g = wf[0]
    assert g["2312"]["inputs"]["text"] == "Styles/noir/Full/side/hero"   # PATH
    assert g["2004"]["inputs"]["text"] == "hero:a hero"                   # MAPPING
    assert g["2313"]["inputs"]["text"] == "hero:hero_high.safetensors@1.0"  # HIGH
    assert g["2314"]["inputs"]["text"] == "hero:hero_low.safetensors@1.0"   # LOW


def test_wildcard_defaults_to_empty_strings():
    # No wildcard provided → text nodes are set to "" (never left unset).
    wf = build_segment_workflows(["a.png"], ["p"], single_shot_mode="first_frame")
    g = wf[0]
    for nid in ("2312", "2004", "2313", "2314"):
        assert g[nid]["inputs"]["text"] == ""


def test_wildcard_seed_shared_with_samplers():
    wf = build_segment_workflows(
        ["a.png"], ["p"], seed=999, single_shot_mode="first_frame")
    g = wf[0]
    assert g["1884"]["inputs"]["seed"] == 999  # wildcard seed
    assert g["2049"]["inputs"]["seed"] == 999  # high sampler
    assert g["2051"]["inputs"]["seed"] == 999  # low sampler


# ── Multi-shot is rejected (chain not supported by this template) ──────────

def test_multi_shot_raises():
    try:
        build_segment_workflows(["a.png", "b.png"], ["p"], single_shot_mode=None)
    except ValueError:
        return
    assert False, "multi-shot input should raise ValueError"


# ── Gen-3 chain segment (segment_index >= 1) ───────────────────────────────

def test_chain_template_loads_with_expected_nodes():
    t = _load_chain_template()
    # The 4 added nodes + SaveLatent that the chain relies on.
    for nid in ("2319", "2322", "2323", "2325", "2326",
                # End-frame extraction: ImageFromBatch+ / SaveImage / Int
                "2327", "2328", "2329"):
        assert nid in t, f"node {nid} missing from wan_svi_chain_segment.json"


def test_segment0_uses_base_template():
    # Base segment must use the Gen-2 template — none of the chain-only nodes
    # (VHS_LoadVideo 2325 / grown VHS_VideoCombine 2326). Note: node 2322 now
    # exists in BOTH templates but as different nodes — ImageFromBatch+ (endframe
    # extraction) in the base vs LoadLatent in the chain — so it can't be used to
    # tell them apart.
    wf = build_segment_workflows(
        ["anchor.png"], ["walk"], single_shot_mode="first_frame", segment_index=0)
    g = wf[0]
    assert "2325" not in g and "2326" not in g, "segment 0 must use the base template"
    assert g["2322"]["class_type"] == "ImageFromBatch+", \
        "base node 2322 is the endframe ImageFromBatch, not the chain's LoadLatent"
    assert g["30"]["inputs"]["filename_prefix"] == "SB_svi/segment_000"


def test_segment1_uses_chain_template_and_injects_prev():
    wf = build_segment_workflows(
        ["anchor.png"], ["cast a spell"],
        single_shot_mode="first_frame",
        segment_index=1,
        prev_latent="prev.latent",
        prev_video="prev.mp4",
    )
    g = wf[0]
    assert g["2322"]["inputs"]["latent"] == "prev.latent"     # LoadLatent
    assert g["2325"]["inputs"]["video"] == "prev.mp4"         # VHS_LoadVideo
    assert "2326" in g                                        # grown combined clip
    assert g["2316"]["inputs"]["motion_latent_count"] == 1    # prev_samples wired
    assert g["30"]["inputs"]["filename_prefix"] == "SB_svi/segment_001"
    assert g["2326"]["inputs"]["filename_prefix"] == "SB_svi/combined_001"


def test_chain_segment_requires_prev_artifacts():
    # segment_index >= 1 needs BOTH prev_latent and prev_video.
    for kwargs in ({"prev_latent": "p.latent"}, {"prev_video": "p.mp4"}, {}):
        try:
            build_segment_workflows(
                ["a.png"], ["p"], single_shot_mode="first_frame",
                segment_index=1, **kwargs)
        except ValueError:
            continue
        assert False, f"segment_index 1 without both prev artifacts should raise ({kwargs})"


def test_chain_segment_injects_wildcard():
    wf = build_segment_workflows(
        ["a.png"], ["p"], single_shot_mode="first_frame",
        segment_index=1, prev_latent="p.latent", prev_video="p.mp4",
        wildcard={
            "path": "Styles/anime/Full/side/cast",
            "mapping": "cast:casting",
            "lora_mapping_high": "cast:cast_high.safetensors@1.0",
            "lora_mapping_low": "cast:cast_low.safetensors@1.0",
        })
    g = wf[0]
    assert g["2312"]["inputs"]["text"] == "Styles/anime/Full/side/cast"
    assert g["2313"]["inputs"]["text"] == "cast:cast_high.safetensors@1.0"
    assert g["2314"]["inputs"]["text"] == "cast:cast_low.safetensors@1.0"


def test_chain_segment_respects_segment_lengths():
    wf = build_segment_workflows(
        ["a.png"], ["p"], single_shot_mode="first_frame",
        segment_index=1, prev_latent="p.latent", prev_video="p.mp4",
        segment_lengths=[33])
    assert wf[0]["2316"]["inputs"]["num_frames"] == 33


# ── End-frame extraction (Int -> ImageFromBatch last index) ────────────────

def test_segment0_sets_endframe_int_to_last_index():
    # Base segment: node 2323 (Int) = num_frames - 1 so ImageFromBatch grabs the
    # last decoded frame; SaveImage node 2324 is present.
    wf = build_segment_workflows(
        ["a.png"], ["p"], single_shot_mode="first_frame", segment_lengths=[81])
    g = wf[0]
    assert g["2323"]["inputs"]["value"] == 80
    assert "2324" in g


def test_chain_segment_sets_endframe_int_to_last_index():
    # Chain segment: node 2329 (Int) = num_frames - 1; SaveImage node 2328 present.
    # Node 2323 is the overlap-blend node here and must NOT get a spurious value.
    wf = build_segment_workflows(
        ["a.png"], ["p"], single_shot_mode="first_frame",
        segment_index=1, prev_latent="p.latent", prev_video="p.mp4",
        segment_lengths=[33])
    g = wf[0]
    assert g["2329"]["inputs"]["value"] == 32
    assert "2328" in g
    assert "value" not in g["2323"]["inputs"], "overlap node 2323 must be untouched"


if __name__ == "__main__":
    failures = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"PASS {name}")
            except AssertionError as e:
                failures += 1
                print(f"FAIL {name}: {e}")
            except Exception as e:  # noqa: BLE001
                failures += 1
                print(f"ERROR {name}: {type(e).__name__}: {e}")
    print(f"\n{'ALL PASSED' if not failures else str(failures) + ' FAILED'}")
    sys.exit(1 if failures else 0)
