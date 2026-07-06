"""
Tests for the Krea 2 arch (first fully direct-path arch, no BranchingWildcard):
  - bundled workflow JSONs: valid, node contract matches the param maps,
    correct loaders (CLIPLoader type "krea2"), Turbo sampler settings
  - param maps registered; every target lands on an existing node+section
  - fill_lora_stack_node fills the CR LoRA Stack in the bundled graphs
  - stage registration: WORKFLOW_FILES, STAGE_ROOTS, queue/refine suffix maps

Run from G:\\StoryBoard:
    python backend\\tests\\test_krea2.py
"""
import json
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT_DIR = os.path.dirname(BACKEND_DIR)
sys.path.insert(0, BACKEND_DIR)

from app.config import WORKFLOW_FILES, STAGE_ROOTS               # noqa: E402
from app.param_maps import PARAM_MAP, IMAGE_FIRST_KREA2_PARAM_MAP, \
    IMAGE_SECOND_KREA2_PARAM_MAP                                  # noqa: E402
from app.workflow import fill_lora_stack_node, strip_krea2_control  # noqa: E402
from app.utils import ensure_seed                                 # noqa: E402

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


def load_wf(stage):
    with open(WORKFLOW_FILES[stage], encoding="utf-8") as f:
        return json.load(f)


# ── registration ────────────────────────────────────────────────────
ok("image_first_krea2" in WORKFLOW_FILES, "firstpass file registered")
ok("image_second_krea2" in WORKFLOW_FILES, "secondpass file registered")
eq(STAGE_ROOTS.get("image_first_krea2"), ["110"], "firstpass SaveImage root")
eq(STAGE_ROOTS.get("image_second_krea2"), ["109"], "secondpass SaveImage root")
ok(PARAM_MAP.get("image_first_krea2") is IMAGE_FIRST_KREA2_PARAM_MAP, "first map registered")
ok(PARAM_MAP.get("image_second_krea2") is IMAGE_SECOND_KREA2_PARAM_MAP, "second map registered")

for fname in ("queue.py", "refine.py"):
    src = open(os.path.join(BACKEND_DIR, "app", "routes", fname), encoding="utf-8").read()
    ok('"krea2": "_krea2"' in src, f"{fname} maps krea2 → _krea2 suffix")
    ok("ensure_seed" in src, f"{fname} resolves -1 seeds server-side "
                             "(plain KSampler rejects negatives)")

qsrc = open(os.path.join(BACKEND_DIR, "app", "routes", "queue.py"), encoding="utf-8").read()
ok('val.startswith("/view")' in qsrc,
   "queue.py uploads /view conditioning maps too (depth extractions are /view URLs)")
ok('"depth_image"' in qsrc and '"pose_image"' in qsrc,
   "both conditioning maps go through the upload path")

# ── seed convention ─────────────────────────────────────────────────
s = ensure_seed(-1)
ok(isinstance(s, int) and s >= 0, "ensure_seed resolves -1 to a real seed")
eq(ensure_seed(1234), 1234, "explicit seed passes through unchanged")

# ── workflow contract vs param maps ─────────────────────────────────
for stage, pmap in (("image_first_krea2", IMAGE_FIRST_KREA2_PARAM_MAP),
                    ("image_second_krea2", IMAGE_SECOND_KREA2_PARAM_MAP)):
    wf = load_wf(stage)
    for key, targets in pmap.items():
        for nid, section, field in targets:
            ok(nid in wf, f"{stage}: node {nid} for '{key}' exists")
            ok(section in wf.get(nid, {}), f"{stage}: node {nid} has '{section}'")

    # Direct path: no BranchingWildcard anywhere
    ok(not any(n.get("class_type") == "BranchingWildcardNode" for n in wf.values()),
       f"{stage}: BW-free")
    # Loaders per the official template
    eq(wf["84"]["inputs"]["type"], "krea2", f"{stage}: CLIPLoader type krea2")
    eq(wf["83"]["inputs"]["unet_name"], "krea2_turbo_fp8_scaled.safetensors",
       f"{stage}: Turbo UNET default")
    eq(wf["85"]["inputs"]["vae_name"], "qwen_image_vae.safetensors",
       f"{stage}: Qwen Image VAE")
    eq(wf["61"]["inputs"]["scheduler"], "beta", f"{stage}: beta scheduler")
    eq(wf["61"]["inputs"]["cfg"], 1, f"{stage}: cfg 1")

wf1 = load_wf("image_first_krea2")
eq(wf1["61"]["inputs"]["denoise"], 1, "firstpass full denoise")
eq(wf1["61"]["inputs"]["steps"], 12, "firstpass 12 steps (Turbo)")
wf2 = load_wf("image_second_krea2")
eq(wf2["61"]["inputs"]["denoise"], 0.55, "refine baked denoise")
eq(wf2["11"]["inputs"]["scale_by"], 1.5, "refine 1.5× latent upscale")
eq(wf2["61"]["inputs"]["latent_image"], ["11", 0], "refine samples the upscaled latent")

# ── depth-control branch: kept with depth, stripped without ────────
wfc = load_wf("image_first_krea2")
eq(wfc["61"]["inputs"]["model"], ["205", 0], "sampler reads the control model by default")
eq(wfc["203"]["inputs"]["channel_mode"], "grayscale", "depth encode: grayscale")
eq(wfc["203"]["inputs"]["normalize"], "per_image_minmax", "depth encode: minmax")
eq(wfc["203"]["inputs"]["latent"], ["14", 0], "encode matches the sampler latent size")
eq(wfc["204"]["inputs"]["lora_name"], "depth-control-lora.safetensors",
   "public depth Control LoRA default")
ok(strip_krea2_control(wfc, {"depth_image": "SB_depthmap_x.png"}) is False,
   "depth present → branch kept")
eq(wfc["61"]["inputs"]["model"], ["205", 0], "sampler stays on control model")

wfn = load_wf("image_first_krea2")
ok(strip_krea2_control(wfn, {}), "no depth → branch stripped")
eq(wfn["61"]["inputs"]["model"], ["37", 0], "sampler rewired to pre-control model")
for nid in ("202", "203", "204", "205"):
    ok(nid not in wfn, f"control node {nid} removed")
ok("37" in wfn and "90" in wfn, "LoRA stack chain untouched")

wfs = load_wf("image_second_krea2")
ok(strip_krea2_control(wfs, {}) is False, "graph without facok nodes → no-op")

# ── lora_stack fill on the bundled graph ────────────────────────────
ok("depth_image" in IMAGE_FIRST_KREA2_PARAM_MAP, "depth_image bindable on firstpass")
node = wf1["90"]
n = fill_lora_stack_node(node, [
    {"path": "styles/watercolor.safetensors", "strength": 0.8},
    {"path": "chars/kael.safetensors", "strength": 1.0},
])
eq(n, 2, "two LoRAs placed")
eq(node["inputs"]["lora_name_1"], "styles/watercolor.safetensors", "slot 1 path")
eq(node["inputs"]["model_weight_1"], 0.8, "slot 1 strength")
eq(node["inputs"]["switch_1"], "On", "slot 1 on")
eq(node["inputs"]["switch_2"], "On", "slot 2 on")
eq(node["inputs"]["switch_3"], "Off", "unused slot off")

# ── report ──────────────────────────────────────────────────────────
if failures:
    print("FAIL test_krea2.py")
    for f in failures:
        print("  x " + f)
    sys.exit(1)
print(f"PASS test_krea2.py — {passed} assertions")
