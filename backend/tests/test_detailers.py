"""
Tests for build_detailers — the per-character detail pass (per-region LoRA
isolation). It replaces the shipped whole-frame FaceDetailers in the second pass
with a per-character DetailerForEach chain: for each character a full-body pass
(MaskToSEGS of the silhouette) + face/hand passes (BboxDetectorSEGS intersected
with that character's mask via ImpactSegsAndMask), each sampled with ONLY that
character's LoRA (its own CR LoRA Stack → CR Apply LoRA Stack on the base
checkpoint) and its own region prompt.

Verified here:
  - no detail_regions → no-op, graph untouched
  - two characters → 6 DetailerForEach (body+face+hand each), FaceDetailers gone
  - each character gets its own CR LoRA Stack (filled) + CR Apply LoRA Stack on
    the BASE checkpoint (model 83:0, clip-skipped 34:0) — never the global stack
  - each detailer's positive = that character's CLIPTextEncode on its LoRA'd clip
  - face/hand use BboxDetectorSEGS ∩ char mask; body uses MaskToSEGS
  - detectors reused by model_name (face 62, hand 61); hand denoise = 0.25
  - the chain is linear (one head on the base image, SaveImage on the tail)
  - inherited sampler fields (seed/cfg/vae/negative) carried from the template
  - per-character toggles (body/face/hand) honoured
  - no dangling refs

Run from G:\\StoryBoard:
    python backend\\tests\\test_detailers.py
"""
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from app.workflow import build_detailers, build_mask_debug        # noqa: E402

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


def sb(g, ct):
    """sb_detail nodes of a given class (the ones build_detailers added)."""
    return [k for k, n in g.items()
            if n.get("class_type") == ct and (n.get("_meta") or {}).get("sb_detail")]


_SAMPLER = {
    "guide_size": 512, "guide_size_for": True, "max_size": 1024,
    "seed": ["73", 0], "steps": 30, "cfg": ["25", 0],
    "sampler_name": "dpmpp_2m", "scheduler": "karras", "denoise": 0.4,
    "feather": 7, "noise_mask": True, "force_inpaint": True,
    "bbox_threshold": 0.5, "bbox_dilation": 10, "bbox_crop_factor": 3,
    "drop_size": 10, "wildcard": "", "cycle": 1,
}


def _fd(image, bbox):
    inp = {"image": image, "model": ["37", 0], "clip": ["37", 1], "vae": ["83", 2],
           "positive": ["105", 0], "negative": ["102", 0], "bbox_detector": bbox}
    inp.update(_SAMPLER)
    return {"class_type": "FaceDetailer", "inputs": inp, "_meta": {"title": "FaceDetailer"}}


def sbase():
    """Minimal second-pass detailer subgraph (mirrors image_secondpass.json)."""
    return {
        "83": {"class_type": "CheckpointLoaderSimple", "inputs": {}},
        "34": {"class_type": "CLIPSetLastLayer", "inputs": {"clip": ["83", 1]}},
        "90": {"class_type": "CR LoRA Stack", "inputs": {"switch_1": "Off"}},
        "37": {"class_type": "CR Apply LoRA Stack",
               "inputs": {"model": ["83", 0], "clip": ["34", 0], "lora_stack": ["90", 0]}},
        "61": {"class_type": "UltralyticsDetectorProvider",
               "inputs": {"model_name": "bbox/hand_yolov8n.pt"}},
        "62": {"class_type": "UltralyticsDetectorProvider",
               "inputs": {"model_name": "bbox/face_yolov8n_v2.pt"}},
        "24": {"class_type": "SamplerCustomAdvanced", "inputs": {}},
        "69": {"class_type": "VAEDecode", "inputs": {"samples": ["24", 0], "vae": ["83", 2]}},
        "102": {"class_type": "ConditioningAverage", "inputs": {}},
        "105": {"class_type": "ConditioningAverage", "inputs": {}},
        "73": {"class_type": "Seed", "inputs": {}},
        "25": {"class_type": "Cfg Literal", "inputs": {}},
        "71": _fd(["69", 0], ["61", 0]),          # HandDetailer (head, image ← VAEDecode)
        "86": _fd(["71", 0], ["62", 0]),          # FaceDetailer (chained after hand)
        "109": {"class_type": "SaveImage", "inputs": {"images": ["86", 0]}},
    }


D2 = [
    {"mask": "m1.png", "prompt": "alice", "loras": [{"path": "alice.safetensors", "strength": 0.9}]},
    {"mask": "m2.png", "prompt": "bob", "loras": [{"path": "bob.safetensors", "strength": 0.8}]},
]


# ── no detail_regions → no-op ───────────────────────────────────────
g = sbase()
before = len(g)
eq(build_detailers(g, {}), False, "no detail_regions → no-op")
eq(len(g), before, "graph untouched")
eq(len(classes(g, "FaceDetailer")), 2, "FaceDetailers still present after no-op")

# ── two characters → per-character DetailerForEach chain ────────────
g = sbase()
eq(build_detailers(g, {"detail_regions": D2}), True, "two chars → built")
eq(len(classes(g, "FaceDetailer")), 0, "shipped FaceDetailers removed")
eq(len(classes(g, "DetailerForEach")), 6, "2 chars × (body+face+hand) = 6 detailers")
eq(len(sb(g, "CR LoRA Stack")), 2, "one per-char CR LoRA Stack each")
eq(len(sb(g, "CR Apply LoRA Stack")), 2, "one per-char CR Apply LoRA Stack each")
# Identity mask: GROWN silhouette (+48px margin) → feather blur → minus
# neighbours' softs → final MaskToSEGS. One MaskToSEGS per char.
eq(len(sb(g, "MaskToSEGS")), 2, "one final MaskToSEGS per char")
_grows = sb(g, "GrowMask")
eq(len(_grows), 2, "one grown identity mask per char")
ok(all(g[k]["inputs"]["expand"] == 48 for k in _grows), "identity margin = 48px")
eq(len(sb(g, "BboxDetectorSEGS")), 4, "face+hand detector SEGS per char")
eq(len(sb(g, "ImpactSegsAndMask")), 4, "face+hand confined to char mask")
# Each char mask is scaled to the working image's exact size before use, so
# ImpactSegsAndMask's raw numpy AND doesn't hit a shape mismatch.
eq(len(sb(g, "ImageScale")), 2, "one mask ImageScale per char")
eq(len(sb(g, "ImpactImageInfo")), 1, "one shared image-size probe")
_info = sb(g, "ImpactImageInfo")[0]
eq(g[_info]["inputs"]["value"], ["69", 0], "size probe reads the base image (69)")
for _sc in sb(g, "ImageScale"):
    eq(g[_sc]["inputs"]["width"], [_info, 2], "mask scaled to the image width")
    eq(g[_sc]["inputs"]["height"], [_info, 1], "mask scaled to the image height")
    ok(g[g[_sc]["inputs"]["image"][0]]["class_type"] == "LoadImage", "ImageScale fed by the mask LoadImage")
# FACE passes guard against neighbours: their SegsAndMask mask is the char's
# mask MINUS the other characters' (MaskComposite subtract); HAND passes keep
# the full silhouette (plain ImageToMask). Both resolve back to a sized mask.
eq(len(sb(g, "MaskComposite")), 4, "neighbour-subtracts: 2 face + 2 body-box (2 chars)")
# Every subtraction carves the neighbour's BLURRED silhouette (soft seam the
# refiner can blend across), never the hard outline. Blur nodes: 2 neighbour
# softs (fed by ImageToMask) + 2 identity feathers (fed by GrowMask).
_blurs = sb(g, "ImpactGaussianBlurMask")
eq(len(_blurs), 4, "2 neighbour softs + 2 identity feathers")
_softs = [k for k in _blurs if g[g[k]["inputs"]["mask"][0]]["class_type"] == "ImageToMask"]
_feathers = [k for k in _blurs if g[g[k]["inputs"]["mask"][0]]["class_type"] == "GrowMask"]
eq([len(_softs), len(_feathers)], [2, 2], "softs from silhouettes, feathers from grown masks")
for _mc in sb(g, "MaskComposite"):
    _srcn = g[g[_mc]["inputs"]["source"][0]]
    ok(_srcn["class_type"] == "ImpactGaussianBlurMask" and _srcn["inputs"]["kernel_size"] == 30,
       "subtract source = the neighbour's BLURRED mask (30/20)")
    ok(g[_mc]["inputs"]["source"][0] in _softs, "subtract uses the SOFT copy, not a feather")
_face_sm = 0
_hand_sm = 0
for _sm in sb(g, "ImpactSegsAndMask"):
    _mnode = g[g[_sm]["inputs"]["mask"][0]]
    if _mnode["class_type"] == "MaskComposite":
        _face_sm += 1
        eq(_mnode["inputs"]["operation"], "subtract", "face mask op = subtract")
        _dest = g[_mnode["inputs"]["destination"][0]]
        ok(_dest["class_type"] == "ImageToMask", "subtract destination = own sized mask")
    else:
        _hand_sm += 1
        ok(_mnode["class_type"] == "ImageToMask", "hand SegsAndMask mask = own ImageToMask")
        ok(g[_mnode["inputs"]["image"][0]]["class_type"] == "ImageScale",
           "char mask sized via ImageScale before the SEGS AND")
eq([_face_sm, _hand_sm], [2, 2], "2 face (subtracted) + 2 hand (full) SegsAndMask")

# Denoise-scheduler hook (reference 01-1) shared by EVERY detailer.
_hooks = sb(g, "DenoiseSchedulerDetailerHookProvider")
eq(len(_hooks), 1, "one shared DenoiseSchedulerDetailerHookProvider")
eq(g[_hooks[0]]["inputs"], {"schedule_for_cycle": "simple", "target_denoise": 0.30},
   "scheduler: simple → 0.30")
ok(all(g[d]["inputs"].get("detailer_hook") == [_hooks[0], 0]
       for d in classes(g, "DetailerForEach")),
   "every detailer carries the scheduler hook")
ok(no_dangling(g), "two chars: no dangling refs")

# per-char LoRA lands on its OWN filled stack, on the BASE checkpoint
stacks = sb(g, "CR LoRA Stack")
names = sorted(g[s]["inputs"]["lora_name_1"] for s in stacks)
eq(names, ["alice.safetensors", "bob.safetensors"], "each stack filled with its char LoRA")
ok(all(g[s]["inputs"]["switch_1"] == "On" for s in stacks), "char LoRA switched On")
for a in sb(g, "CR Apply LoRA Stack"):
    eq(g[a]["inputs"]["model"], ["83", 0], "char apply on base model 83:0")
    eq(g[a]["inputs"]["clip"], ["34", 0], "char apply on clip-skipped 34:0")

# positive of each detailer is that char's CLIPTextEncode on its LoRA'd clip
det_ids = classes(g, "DetailerForEach")
for d in det_ids:
    pos = g[d]["inputs"]["positive"]
    pnode = g[pos[0]]
    ok(pnode["class_type"] == "CLIPTextEncode" and (pnode.get("_meta") or {}).get("sb_detail"),
       "detailer positive = per-char CLIPTextEncode")
    clip_src = g[pnode["inputs"]["clip"][0]]
    ok(clip_src["class_type"] == "CR Apply LoRA Stack" and (clip_src.get("_meta") or {}).get("sb_detail"),
       "char prompt encoded with the char-LoRA'd clip")
    eq(g[d]["inputs"]["negative"], ["102", 0], "detailer negative inherited (102)")
    eq(g[d]["inputs"]["vae"], ["83", 2], "detailer vae inherited (83:2)")
    eq(g[d]["inputs"]["seed"], ["73", 0], "detailer seed inherited")

# detectors reused by model_name; hand denoise lower than face/body
faces = [d for d in det_ids
         if g[g[d]["inputs"]["segs"][0]].get("class_type") == "ImpactSegsAndMask"
         and g[g[g[d]["inputs"]["segs"][0]]["inputs"]["segs"][0]]["inputs"]["bbox_detector"] == ["62", 0]]
hands = [d for d in det_ids
         if g[g[d]["inputs"]["segs"][0]].get("class_type") == "ImpactSegsAndMask"
         and g[g[g[d]["inputs"]["segs"][0]]["inputs"]["segs"][0]]["inputs"]["bbox_detector"] == ["61", 0]]
eq(len(faces), 2, "two face detailers (detector 62)")
eq(len(hands), 2, "two hand detailers (detector 61)")
ok(all(g[d]["inputs"]["denoise"] == 0.25 for d in hands), "hand denoise = 0.25")
ok(all(g[d]["inputs"]["denoise"] == 0.4 for d in faces), "face denoise = 0.4 (repair)")
# Reference 04-1: hands sample at CFG 1; body/face inherit the template's cfg.
ok(all(g[d]["inputs"]["cfg"] == 1.0 for d in hands), "hand cfg = 1.0 (reference)")
ok(all(g[d]["inputs"]["cfg"] == ["25", 0] for d in faces), "face cfg inherited (25)")
# IDENTITY pass (layout-base architecture): the body pass defaults to 0.65 —
# strong enough for the character LoRA to establish identity — at high inpaint
# resolution (guide 768 / max 1536 on EVERY pass).
bodies = [d for d in det_ids
          if g[g[d]["inputs"]["segs"][0]].get("class_type") == "MaskToSEGS"]
eq(len(bodies), 2, "two body/identity detailers")
ok(all(g[d]["inputs"]["denoise"] == 0.65 for d in bodies), "body denoise = 0.65 (identity)")
ok(all(g[d]["inputs"]["guide_size"] == 768 and g[d]["inputs"]["max_size"] == 1536
       for d in det_ids), "identity sizing: guide 768 / max 1536 on every pass")

# chain is linear: exactly one head on the base image, SaveImage on the tail
det_set = set(det_ids)
heads = [d for d in det_ids if g[d]["inputs"]["image"] == ["69", 0]]
eq(len(heads), 1, "exactly one detailer reads the base image (69)")
ok(g[g[heads[0]]["inputs"]["segs"][0]]["class_type"] == "MaskToSEGS",
   "head detailer is a full-body (MaskToSEGS) pass")
non_head = [d for d in det_ids if d not in heads]
ok(all(g[d]["inputs"]["image"][0] in det_set for d in non_head),
   "every non-head detailer chains off another detailer")
save_src = g["109"]["inputs"]["images"]
ok(save_src[0] in det_set and g[save_src[0]]["inputs"]["denoise"] == 0.25,
   "SaveImage points at the tail detailer (last = a hand pass)")

# ── per-character toggles honoured (face only) ──────────────────────
g = sbase()
build_detailers(g, {"detail_regions": [
    {"mask": "m1.png", "prompt": "solo", "loras": [], "body": False, "face": True, "hand": False},
]})
eq(len(classes(g, "DetailerForEach")), 1, "face-only → single detailer")
eq(len(sb(g, "MaskToSEGS")), 0, "no body pass when body=False")
eq(len(sb(g, "BboxDetectorSEGS")), 1, "one detector (face) when face-only")
ok(no_dangling(g), "face-only: no dangling refs")

# ── opt-in EYES pass (reference face→eyes→hands; needs bbox/Eyes.pt) ─
g = sbase()
build_detailers(g, {"detail_regions": [
    dict(D2[0], eyes=True), D2[1],   # only char 1 opts in
]})
eq(len(classes(g, "DetailerForEach")), 7, "2×(body+face+hand) + 1 eyes = 7")
_eyes_prov = [k for k in sb(g, "UltralyticsDetectorProvider")
              if g[k]["inputs"].get("model_name") == "bbox/Eyes.pt"]
eq(len(_eyes_prov), 1, "one Eyes.pt detector provider (lazy, shared)")
_eyes_dets = [d for d in classes(g, "DetailerForEach")
              if g[g[d]["inputs"]["segs"][0]].get("class_type") == "ImpactSegsAndMask"
              and g[g[g[d]["inputs"]["segs"][0]]["inputs"]["segs"][0]]["inputs"]
                     ["bbox_detector"] == [_eyes_prov[0], 0]]
eq(len(_eyes_dets), 1, "one eyes detailer (opt-in char only)")
eq(g[_eyes_dets[0]]["inputs"]["denoise"], 0.45, "eyes denoise = 0.45 (reference)")
eq(g[_eyes_dets[0]]["inputs"]["steps"], 20, "eyes steps = 20")
ok(no_dangling(g), "eyes: no dangling refs")

# ── build_mask_debug: 1:1 parity with the identity-pass mask math ────
dbg = build_mask_debug({"detail_regions": D2, "input_image": "step2.png"})
# 2 chars × (identity box + face gate) = 4 outputs
eq(len(classes(dbg, "SaveImage")), 4, "mask debug: 4 output images (2 chars × 2 kinds)")
eq(len(classes(dbg, "MaskToImage")), 4, "mask debug: one MaskToImage per output")
_prefixes = sorted(dbg[k]["inputs"]["filename_prefix"] for k in classes(dbg, "SaveImage"))
eq(_prefixes, ["SB_maskdbg/1_face", "SB_maskdbg/1_identity",
               "SB_maskdbg/2_face", "SB_maskdbg/2_identity"],
   "mask debug: labeled per char + kind")
# The mask math mirrors build_detailers exactly: same soft blur (30/20),
# same bbox squaring, same soft-subtraction, same size probe.
_dbg_blurs = classes(dbg, "ImpactGaussianBlurMask")
eq(len(_dbg_blurs), 4, "mask debug: 2 softs + 2 feathers (parity)")
ok(all(dbg[k]["inputs"]["kernel_size"] == 30 and dbg[k]["inputs"]["sigma"] == 20
       for k in _dbg_blurs), "mask debug: blur 30/20 (parity)")
_dbg_grows = classes(dbg, "GrowMask")
eq(len(_dbg_grows), 2, "mask debug: one grown identity mask per char (parity)")
ok(all(dbg[k]["inputs"]["expand"] == 48 for k in _dbg_grows),
   "mask debug: identity margin 48px (parity)")
_dbg_subs = classes(dbg, "MaskComposite")
eq(len(_dbg_subs), 4, "mask debug: 2 face + 2 box subtracts (parity)")
ok(all(dbg[dbg[k]["inputs"]["source"][0]]["class_type"] == "ImpactGaussianBlurMask"
       for k in _dbg_subs), "mask debug: subtracts use the SOFT masks (parity)")
_dbg_scales = classes(dbg, "ImageScale")
_dbg_info = classes(dbg, "ImpactImageInfo")
eq(len(_dbg_info), 1, "mask debug: one size probe")
ok(all(dbg[k]["inputs"]["width"] == [_dbg_info[0], 2] and
       dbg[k]["inputs"]["height"] == [_dbg_info[0], 1] for k in _dbg_scales),
   "mask debug: masks sized to the refine image (parity)")
ok(no_dangling(dbg), "mask debug: no dangling refs")

# ── FaceDetailer missing → no-op (can't find the template) ──────────
g = {"109": {"class_type": "SaveImage", "inputs": {"images": ["1", 0]}}}
eq(build_detailers(g, {"detail_regions": D2}), False, "no FaceDetailer template → no-op")

# ── report ──────────────────────────────────────────────────────────
if failures:
    print("FAIL test_detailers.py")
    for f in failures:
        print("  x " + f)
    sys.exit(1)
print(f"PASS test_detailers.py — {passed} assertions")
