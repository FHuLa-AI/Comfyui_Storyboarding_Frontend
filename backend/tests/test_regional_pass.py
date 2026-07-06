"""
Tests for build_regional_pass — phase 2 of the two-phase multi-character
pipeline (reference: regionalConditioningWith_v20 "Phase2_Generating image").

Contract (screenshot 03-5 of the reference):
  - pose CN image ← DWPreprocessor(approved base), strength 0.90 default
  - depth CN image ← DepthAnythingV2Preprocessor(approved base), 0.45 default
  - explicit pose_strength / depth_strength params WIN over the defaults
  - sampler latent ← VAEEncode(base) (denoise stays 1.0 → size template)
  - rewired branches tagged sb_regional → strip_controlnet keeps them even
    though pose_image/depth_image params are absent on a phase-2 call; the
    canny branch still strips as usual
  - no base_image → no-op; graph without CN branches → no-op

Runs against the REAL bundled illustrious firstpass graph.

Run from G:\\StoryBoard:
    backend\\run_tests.bat regional_pass
"""
import copy
import json
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from app.workflow import (   # noqa: E402
    build_regional_pass, strip_controlnet,
    build_regional_upscale, build_regions, build_attention_couple,
)

passed = 0
failures = []


def eq(a, b, msg):
    global passed
    if a == b:
        passed += 1
    else:
        failures.append(f"{msg} (expected {b!r}, got {a!r})")


def ok(cond, msg):
    global passed
    if cond:
        passed += 1
    else:
        failures.append(msg)


def classes(g, ct):
    return [k for k, n in g.items() if n.get("class_type") == ct]


def no_dangling(g):
    ids = set(g)
    for n in g.values():
        for v in (n.get("inputs") or {}).values():
            if isinstance(v, list) and len(v) == 2 and isinstance(v[0], str) and v[0] not in ids:
                return False
    return True


with open(os.path.join(BACKEND_DIR, "..", "workflows", "image_firstpass.json"),
          encoding="utf-8") as f:
    FIRSTPASS = json.load(f)


# ── no base_image → no-op ───────────────────────────────────────────
g = copy.deepcopy(FIRSTPASS)
before = len(g)
eq(build_regional_pass(g, {}), False, "no base_image → no-op")
eq(len(g), before, "graph untouched")

# ── full build on the real illustrious firstpass ────────────────────
g = copy.deepcopy(FIRSTPASS)
eq(build_regional_pass(g, {"base_image": "SB_base_001.png"}), True, "regional pass built")

# POSE is NOT extracted from the base (DWPose fails on dark/stylized renders;
# the stage skeleton composite arrives via the normal pose_image param).
eq(classes(g, "DWPreprocessor"), [], "NO DWPose on the base (stage composite is ground truth)")
da = classes(g, "DepthAnythingV2Preprocessor")
eq(len(da), 1, "one DepthAnythingV2Preprocessor")
loads = [k for k in classes(g, "LoadImage")
         if g[k]["inputs"].get("image") == "SB_base_001.png"]
eq(len(loads), 1, "the approved base is loaded once")
base_load = loads[0]
eq(g[da[0]]["inputs"]["image"], [base_load, 0], "DepthAnything reads the BASE image")

# Depth apply rewired + reference strength default; pose branch untouched.
eq(g["222"]["inputs"]["image"], [da[0], 0], "depth apply fed by DepthAnything(base)")
eq(g["222"]["inputs"]["strength"], 0.45, "depth strength defaults to the reference 0.45")
ok(g["222"]["_meta"].get("sb_regional"), "depth apply tagged sb_regional")
eq(g["232"]["inputs"]["image"], ["230", 0], "pose apply untouched (stage composite path)")
ok(not (g["232"].get("_meta") or {}).get("sb_regional"), "pose apply NOT regional-tagged")
ok("220" not in g, "orphaned depth stage-map LoadImage pruned (220)")
ok("230" in g, "pose LoadImage kept (bound via pose_image)")

# Latent stays EMPTY (clean noise): VAEEncode(base)-as-template left a
# low-frequency residue under the sample (ghosting/mud, live-confirmed);
# structure comes from the CNs.
eq(classes(g, "VAEEncode"), [], "NO VAEEncode — latent stays empty")
eq(g["96"]["inputs"]["latent_image"], ["14", 0], "sampler latent = EmptyLatentImage (untouched)")

# Canny branch untouched (still strippable)
eq(g["242"]["inputs"]["image"], ["240", 0], "canny branch untouched")

# ── strip keeps depth (sb_regional) + pose (pose_image param), strips canny ──
strip_controlnet(g, {"base_image": "SB_base_001.png", "pose_image": "posecomp.png"})
ok("232" in g and "222" in g, "strip keeps depth (sb_regional) + pose (pose_image param)")
ok("242" not in g, "strip removes the canny apply (no canny_image)")
ok(no_dangling(g), "post-strip: no dangling refs")

# …and without pose_image the pose branch strips normally.
g = copy.deepcopy(FIRSTPASS)
build_regional_pass(g, {"base_image": "b.png"})
strip_controlnet(g, {"base_image": "b.png"})
ok("232" not in g, "no pose_image → pose branch stripped (regional keeps only depth)")
ok("222" in g, "depth branch survives the strip")
ok(no_dangling(g), "post-strip (no pose): no dangling refs")

# ── explicit depth strength wins over the reference default ─────────
g = copy.deepcopy(FIRSTPASS)
g["222"]["inputs"]["strength"] = 0.6   # apply_param_map already injected it
build_regional_pass(g, {"base_image": "b.png", "depth_strength": 0.6})
eq(g["222"]["inputs"]["strength"], 0.6, "explicit depth_strength wins")

# ── graph without CN branches → no-op ───────────────────────────────
g = {"96": {"class_type": "SamplerCustomAdvanced",
            "inputs": {"latent_image": ["14", 0]}},
     "14": {"class_type": "EmptyLatentImage", "inputs": {}}}
eq(build_regional_pass(g, {"base_image": "b.png"}), False,
   "no CN branches → no-o