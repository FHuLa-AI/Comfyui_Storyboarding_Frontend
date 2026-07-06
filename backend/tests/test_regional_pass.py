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
   "no CN branches → no-op (phase 2 needs the structural lock)")
eq(len(g), 2, "graph untouched (no orphan loader/encode left behind)")

# ═════ Regional step 3: UltimateSDUpscale swap + regional conditioning ═════
with open(os.path.join(BACKEND_DIR, "..", "workflows", "image_thirdpass.json"),
          encoding="utf-8") as f:
    THIRDPASS = json.load(f)

R2 = [{"prompt": "lyra", "mask": "r1.png",
       "loras": [{"path": "lyra.safetensors", "strength": 1.0}]},
      {"prompt": "kael", "mask": "r2.png"}]

# no regions → no swap (bundled iterative path kept)
g = copy.deepcopy(THIRDPASS)
eq(build_regional_upscale(g, {}), False, "step3: no regions → iterative path kept")
ok("40" in g, "step3 no-op: IterativeImageUpscale still present")

# regional → USDU swap, inheriting the provider/iterative refs
g = copy.deepcopy(THIRDPASS)
eq(build_regional_upscale(g, {"regions": R2}), True, "step3: regional → USDU swap")
ok("40" not in g, "IterativeImageUpscale removed")
ok("97" not in g, "PixelKSampleUpscalerProvider removed (orphaned)")
usd = classes(g, "UltimateSDUpscale")
eq(len(usd), 1, "one UltimateSDUpscale")
ui = g[usd[0]]["inputs"]
eq(ui["image"], ["202", 0], "USDU reads the step-2 image (202)")
eq(ui["model"], ["37", 0], "USDU model = LoRA'd base (37)")
eq(ui["positive"], ["105", 0], "USDU positive = the anchor cond (105)")
eq(ui["negative"], ["102", 0], "USDU negative inherited")
eq(ui["vae"], ["83", 2], "USDU vae inherited")
eq(ui["upscale_model"], ["45", 0], "USDU upscale model = Remacri loader")
eq([ui["upscale_by"], ui["mode_type"], ui["denoise"]], [1.4, "Linear", 0.30],
   "USDU settings: 1.4x (iterative-path parity) Linear, denoise 0.30")
eq(ui["batch_size"], 1, "USDU batch_size present (required by current USDU)")
eq(g["87"]["inputs"]["image"], [usd[0], 0], "final FaceDetailer chains off USDU")

# …then regions + AC wire the upscale resample (guider-less fallback)
build_regions(g, {"regions": R2, "attention_couple": True}) or None
eq(build_attention_couple(g, {"regions": R2, "attention_couple": True,
                              "width": 768, "height": 1360}), True,
   "step3: AC builds on the guider-less graph")
acs = classes(g, "AttentionCouple")
eq(len(acs), 1, "one AC patch on step 3")
eq(g[usd[0]]["inputs"]["model"], [acs[0], 0], "USDU model patched with AC")
eq(g["87"]["inputs"]["model"], [acs[0], 0], "final FaceDetailer model patched with AC")
usd_pos = g[usd[0]]["inputs"]["positive"]
ok(g[usd_pos[0]]["class_type"] == "ConditioningSetPropertiesAndCombine",
   "USDU positive = the regional combine chain (base layer on top)")
ok(no_dangling(g), "step3 regional: no dangling refs")

# ── report ──────────────────────────────────────────────────────────
if failures:
    print("FAIL test_regional_pass.py")
    for f in failures:
        print("  x " + f)
    sys.exit(1)
print(f"PASS test_regional_pass.py — {passed} assertions")
