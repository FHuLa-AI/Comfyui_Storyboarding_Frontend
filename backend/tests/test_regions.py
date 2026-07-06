"""
Tests for build_regions v6 — masked / regional prompting with per-region LoRA,
feathered masks, a whole-frame style layer, an inverted-mask background — and
build_attention_couple v2 (A8R8 wiring, 2026-07-06 rework).

Structure: node 29 (anchor) = STYLE, added as a whole-frame (unmasked) layer so
style applies everywhere once. Each character region owns its silhouette mask,
FEATHERED via ImpactGaussianBlurMask (10/10) before every consumer. The
background prompt (location) is masked to the INVERTED union of the blurred
masks (MaskComposite add → InvertMask). Per-region LoRA rides masked hooks
(CreateHookLora → SetClipHooks, apply_to_conds) — core cond hooks, arch-agnostic.

Attention Couple (illustrious): build_regions runs with force=True so the region
conds STAY IN THE POSITIVE (that's what makes the LoRA hooks apply — core
handles cond-attached hooks in the sampler), and the A8R8 patch is layered on
the MODEL: AttentionCoupleRegion (cond+mask+weight) per region →
AttentionCoupleRegions → AttentionCouple (model, base_prompt = anchor cond,
global_prompt_weight, width/height); the guider's model is rewired to it.
The old ppm AttentionCouplePPM wiring (regions as private cond_N inputs, where
core hooks never fire) is GONE.

Verified here:
  - no regions → no-op
  - single region + background → InvertMask on the blurred region mask (no
    MaskComposite), location masked by it, style whole-frame (no mask) on 29
  - every region mask feathered (ImpactGaussianBlurMask) before use
  - two regions + background → MaskComposite union of blurred masks → InvertMask
  - region WITH loras → hook nodes present
  - no background → no InvertMask / MaskComposite / background node
  - illustrious: style layer + anchor is the ConditioningAverage (105)
  - AC: regions in the positive (combine chain spliced into the control apply),
    A8R8 region/regions/couple nodes, guider model patched, LoRA hook rides the
    lora region's encode, width/height/weights injected
  - no dangling refs

Run from G:\\StoryBoard:
    backend\\run_tests.bat regions
(or: python backend\\tests\\test_regions.py with the venv python)
"""
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from app.workflow import build_regions, build_attention_couple        # noqa: E402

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


def no_dangling(g):
    ids = set(g)
    for n in g.values():
        for v in (n.get("inputs") or {}).values():
            if isinstance(v, list) and len(v) == 2 and isinstance(v[0], str) and v[0] not in ids:
                return False
    return True


def classes(g, ct):
    return [k for k, n in g.items() if n.get("class_type") == ct]


def zbase():
    return {
        "29": {"class_type": "CLIPTextEncode", "inputs": {"text": "", "clip": ["37", 1]}},
        "37": {"class_type": "CR Apply LoRA Stack", "inputs": {"clip": ["84", 0]}},
        "84": {"class_type": "CLIPLoader", "inputs": {}},
        "19": {"class_type": "BasicGuider", "inputs": {"model": ["37", 0], "conditioning": ["29", 0]}},
    }


def ibase():
    return {
        "29": {"class_type": "BNK_CLIPTextEncodeAdvanced", "inputs": {"text": "", "clip": ["37", 1]}},
        "30": {"class_type": "BNK_CLIPTextEncodeAdvanced", "inputs": {"text": "", "clip": ["37", 1]}},
        "37": {"class_type": "CR Apply LoRA Stack", "inputs": {"clip": ["83", 1]}},
        "83": {"class_type": "CheckpointLoaderSimple", "inputs": {}},
        "105": {"class_type": "ConditioningAverage",
                "inputs": {"conditioning_to": ["29", 0], "conditioning_from": ["30", 0]}},
        "19": {"class_type": "CFGGuider", "inputs": {"positive": ["105", 0], "negative": ["102", 0]}},
        "102": {"class_type": "ConditioningAverage",
                "inputs": {"conditioning_to": ["28", 0], "conditioning_from": ["27", 0]}},
        "27": {"class_type": "X", "inputs": {}},
        "28": {"class_type": "X", "inputs": {}},
    }


R1 = [{"prompt": "lyra", "mask": "r1.png", "loras": [{"path": "lyra.safetensors", "strength": 1.0}]}]
R2 = [{"prompt": "lyra", "mask": "r1.png"}, {"prompt": "kael", "mask": "r2.png"}]

# ── no regions → no-op ──────────────────────────────────────────────
g = zbase()
eq(build_regions(g, {}), False, "no regions → no-op")
eq(len(g), 4, "graph untouched")

# ── single region + background ──────────────────────────────────────
g = zbase()
eq(build_regions(g, {"regions": R1, "background_prompt": "crystal courtyard"}), True, "single+bg built")
inv = classes(g, "InvertMask")
eq(len(inv), 1, "one InvertMask")
eq(len(classes(g, "MaskComposite")), 0, "single region → no MaskComposite")
blurs = classes(g, "ImpactGaussianBlurMask")
eq(len(blurs), 1, "one feathered mask per region")
ok(g[g[blurs[0]]["inputs"]["mask"][0]]["class_type"] == "ImageToMask",
   "blur fed by the region ImageToMask")
eq(g[blurs[0]]["inputs"]["kernel_size"], 10, "feather kernel 10")
eq(g[blurs[0]]["inputs"]["sigma"], 10, "feather sigma 10")
ok(g[g[inv[0]]["inputs"]["mask"][0]]["class_type"] == "ImpactGaussianBlurMask",
   "InvertMask fed by the BLURRED region mask")
wbg = [k for k, n in g.items() if n.get("class_type") == "ConditioningSetPropertiesAndCombine"
       and n["inputs"].get("mask") == [inv[0], 0]]
eq(len(wbg), 1, "background conditioning masked by InvertMask")
ok(g[g[wbg[0]]["inputs"]["cond_NEW"][0]]["inputs"]["text"] == "crystal courtyard",
   "background text = location")
setp = classes(g, "ConditioningSetProperties")
eq(len(setp), 1, "first region via ConditioningSetProperties")
ok(g[g[setp[0]]["inputs"]["mask"][0]]["class_type"] == "ImpactGaussianBlurMask",
   "region conditioning masked by the BLURRED mask")
gc = g["19"]["inputs"]["conditioning"]
ok("mask" not in g[gc[0]]["inputs"] and g[gc[0]]["inputs"]["cond_NEW"] == ["29", 0],
   "style layer whole-frame (no mask) on node 29, guider on it")
ok(len(classes(g, "CreateHookLora")) == 1, "region LoRA hook present")
ok(no_dangling(g), "single+bg: no dangling refs")

# ── two regions + background → overlap subtraction + union/invert ────
g = zbase()
build_regions(g, {"regions": R2, "background_prompt": "courtyard"})
eq(len(classes(g, "ImpactGaussianBlurMask")), 2, "two regions → two feathered masks")
mcs = classes(g, "MaskComposite")
eq(len(mcs), 2, "two masks → one subtract (overlap) + one add (bg union)")
subs = [m for m in mcs if g[m]["inputs"]["operation"] == "subtract"]
adds = [m for m in mcs if g[m]["inputs"]["operation"] == "add"]
eq([len(subs), len(adds)], [1, 1], "exactly one subtract + one add composite")
ok(g[g[subs[0]]["inputs"]["destination"][0]]["class_type"] == "ImpactGaussianBlurMask"
   and g[g[subs[0]]["inputs"]["source"][0]]["class_type"] == "ImpactGaussianBlurMask",
   "overlap subtract: back region minus the in-front region's blurred mask")
# Region 1 (behind) conditions on the SUBTRACTED mask; region 2 (front) on its raw blur.
setp = classes(g, "ConditioningSetProperties")[0]
eq(g[setp]["inputs"]["mask"], [subs[0], 0], "back region masked by blur MINUS front")
front_combs = [k for k in classes(g, "ConditioningSetPropertiesAndCombine")
               if g[k]["inputs"].get("mask") and g[g[k]["inputs"]["mask"][0]]["class_type"] == "ImpactGaussianBlurMask"]
eq(len(front_combs), 1, "front region masked by its raw blurred mask")
ok(g[g[adds[0]]["inputs"]["destination"][0]]["class_type"] == "ImpactGaussianBlurMask"
   and g[g[adds[0]]["inputs"]["source"][0]]["class_type"] == "ImpactGaussianBlurMask",
   "bg union built from the RAW blurred masks (not the subtracted ones)")
inv = classes(g, "InvertMask")[0]
eq(g[inv]["inputs"]["mask"], [adds[0], 0], "InvertMask fed by the union")
ok(no_dangling(g), "two+bg: no dangling refs")

# ── no background → no invert / union / b