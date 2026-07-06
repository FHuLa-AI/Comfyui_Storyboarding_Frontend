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

# ── no background → no invert / union / bg node ─────────────────────
g = zbase()
build_regions(g, {"regions": R1})
ok(not classes(g, "InvertMask") and not classes(g, "MaskComposite"),
   "no background → no InvertMask/MaskComposite")
gc = g["19"]["inputs"]["conditioning"]
ok(g[gc[0]]["inputs"]["cond_NEW"] == ["29", 0], "no bg: guider still on the style layer")
ok(no_dangling(g), "no-bg: no dangling refs")

# ── illustrious: style layer + anchor = ConditioningAverage 105 ─────
g = ibase()
build_regions(g, {"regions": R1, "background_prompt": "courtyard"})
gc = g["19"]["inputs"]["positive"]
ok(g[gc[0]]["inputs"]["cond_NEW"] == ["105", 0], "illustrious: style layer = ConditioningAverage 105")
eq(g["105"]["inputs"]["conditioning_to"], ["29", 0], "illustrious: 105 base intact")
ok(no_dangling(g), "illustrious: no dangling refs")

# ── Attention Couple path (A8R8, illustrious) ───────────────────────
def acbase(positive="242"):
    return {
        "29": {"class_type": "BNK_CLIPTextEncodeAdvanced", "inputs": {"clip": ["37", 1]}},
        "37": {"class_type": "CR Apply LoRA Stack", "inputs": {"model": ["83", 0], "clip": ["34", 0]}},
        "34": {"class_type": "CLIPSetLastLayer", "inputs": {"clip": ["83", 1]}},
        "83": {"class_type": "CheckpointLoaderSimple", "inputs": {}},
        # The control apply consumes the base positive — build_regions must
        # splice the combined regional chain in here.
        positive: {"class_type": "ControlNetApplyAdvanced", "inputs": {"positive": ["29", 0]}},
        "102": {"class_type": "ConditioningAverage", "inputs": {}},
        "19": {"class_type": "CFGGuider",
               "inputs": {"model": ["37", 0], "positive": [positive, 0], "negative": ["102", 0]}},
    }


# Region 1 carries a LoRA so the hook path is exercised. Per-region LoRAs are
# THE POINT of the A8R8 rework: the conds stay in the positive, so core applies
# the cond-attached hooks in the main sampler.
R2L = [dict(R2[0], loras=[{"path": "lyra.safetensors", "strength": 1.0}]), R2[1]]

g = acbase()
eq(build_attention_couple(g, {"regions": R2L}), False, "AC: no flag → no-op")
g = acbase()
eq(build_attention_couple(g, {"regions": R2L, "attention_couple": True,
                              "background_prompt": "courtyard",   # must be IGNORED under AC
                              "width": 1536, "height": 1024}), True, "AC built")

# Reference-exact: region conds run set_cond_area 'default' under AC (the
# masked path keeps 'mask bounds'), and there is NO background layer even
# when a background_prompt is supplied (scene text lives in the base).
_ac_setps = classes(g, "ConditioningSetProperties") + classes(g, "ConditioningSetPropertiesAndCombine")
_areas = sorted(set(g[k]["inputs"].get("set_cond_area") for k in _ac_setps
                    if "mask" in g[k]["inputs"]))
eq(_areas, ["default"], "AC: masked region conds use set_cond_area 'default'")
eq(classes(g, "InvertMask"), [], "AC: no background layer (background_prompt ignored)")

ok(not classes(g, "AttentionCouplePPM"), "AC: ppm node GONE (A8R8 wiring)")
regions_n = classes(g, "AttentionCoupleRegion")
eq(len(regions_n), 2, "one AttentionCoupleRegion per region")
for rid in regions_n:
    ri = g[rid]["inputs"]
    ok(g[ri["cond"][0]]["class_type"] == "CLIPTextEncode", "AC region cond = region encode")
    eq(ri["weight"], 0.8, "AC region default weight 0.8")
# Back region's AC mask = blur minus the in-front region; front's = raw blur.
ac_mask_classes = sorted(g[g[rid]["inputs"]["mask"][0]]["class_type"] for rid in regions_n)
eq(ac_mask_classes, ["ImpactGaussianBlurMask", "MaskComposite"],
   "AC masks: front raw blur + back overlap-subtracted")

regs = classes(g, "AttentionCoupleRegions")
eq(len(regs), 1, "one AttentionCoupleRegions")
eq(sorted(g[regs[0]]["inputs"].keys()), ["region_1", "region_2"], "regions gathered as region_1/region_2")

acs = classes(g, "AttentionCouple")
eq(len(acs), 1, "one AttentionCouple patch")
aci = g[acs[0]]["inputs"]
eq(aci["model"], ["37", 0], "AC model = the original model source")
eq(aci["base_prompt"], ["29", 0], "AC base_prompt = the anchor cond")
eq(aci["regions"], [regs[0], 0], "AC regions = the gathered regions")
eq(aci["global_prompt_weight"], 0.9, "AC global prompt weight 0.9")
eq(aci["width"], 1536, "AC width = generation width")
eq(aci["height"], 1024, "AC height = generation height")
eq(g["19"]["inputs"]["model"], [acs[0], 0], "AC patches the guider's model")

# The regional combine chain must be spliced INTO THE POSITIVE (that's what
# makes the LoRA hooks fire) — WITH the whole-frame base layer kept on top.
# (A regions-only positive was tried 2026-07-06 and produced degenerate
# output: the reference regional pass is img2img on a base image, so sparse
# masked conds work there; we sample from scratch — any pixel no cond covers
# breaks. Coverage = base layer + regions + inverted-union background; the
# FRONTEND keeps scene action/location OUT of the base text under AC so the
# whole-frame layer is style/quality only and can't fight the region conds.)
cn_pos = g["242"]["inputs"]["positive"]
ok(g[cn_pos[0]]["class_type"] == "ConditioningSetPropertiesAndCombine"
   and g[cn_pos[0]]["inputs"].get("cond_NEW") == ["29", 0]
   and "mask" not in g[cn_pos[0]]["inputs"],
   "AC: whole-frame base layer on top of the region chain (full coverage)")
ok(g[g[cn_pos[0]]["inputs"]["cond"][0]]["inputs"].get("mask") is not None,
   "AC: the base layer stacks on the MASKED region chain")

hooks = classes(g, "CreateHookLora")
eq(len(hooks), 1, "AC: region LoRA hook present")
sch = classes(g, "SetClipHooks")
ok(len(sch) == 1, "AC: one SetClipHooks (hooked clip)")
# The lora region's AttentionCoupleRegion cond must encode with the hooked clip;
# the lora-less region with the plain clip.
hooked = [rid for rid in regions_n if g[g[rid]["inputs"]["cond"][0]]["inputs"]["clip"] == [sch[0], 0]]
plain = [rid for rid in regions_n if g[g[rid]["inputs"]["cond"][0]]["inputs"]["clip"] == ["37", 1]]
eq(len(hooked), 1, "AC: hooked clip feeds the lora region's encode")
eq(len(plain), 1, "AC: lora-less region encodes with the plain clip")
ok(no_dangling(g), "AC: no dangling refs")

# ── AC defaults: width/height fall back to 1024 ─────────────────────
g = acbase()
build_attention_couple(g, {"regions": R2L, "attention_couple": True})
aci = g[classes(g, "AttentionCouple")[0]]["inputs"]
eq([aci["width"], aci["height"]], [1024, 1024], "AC dims default to 1024")

# ── report ──────────────────────────────────────────────────────────
if failures:
    print("FAIL test_regions.py")
    for f in failures:
        print("  x " + f)
    sys.exit(1)
print(f"PASS test_regions.py — {passed} assertions")
