"""
Tests for strip_controlnet — the conditioning-path union-ControlNet branch
used by the SDXL/Z-Image/Flux arches (counterpart to strip_krea2_control).

Contract verified here on a synthetic depth+pose+canny chain:
  - all maps present  → nothing stripped, chain intact
  - no maps           → full strip back to the direct path (encoders → guider),
                        all control + feeder nodes pruned, no dangling refs
  - one map present   → that control kept + rewired, the rest pruned
  - middle-node removal rewires the survivor back to the text encoders
  - no-op on a graph without ControlNet nodes (runs w/o the node pack)
  - dict params and Pydantic-style (getattr) params both honoured

A-1b will extend this to load the real image_firstpass.json branch.

Run from G:\\StoryBoard:
    python backend\\tests\\test_controlnet.py
"""
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from app.workflow import strip_controlnet                            # noqa: E402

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


def base_graph():
    """Illustrious-style conditioning chain: 29/27 → depth → pose → canny →
    CFGGuider 19, all three ControlNetApplyAdvanced sharing one loader (210)."""
    return {
        "4":  {"class_type": "CheckpointLoaderSimple",
               "inputs": {"ckpt_name": "illustrious/illustrij_v13.safetensors"}},
        "37": {"class_type": "CR Apply LoRA Stack",
               "inputs": {"model": ["4", 0], "clip": ["4", 1]}},
        "29": {"class_type": "CLIPTextEncode", "inputs": {"text": "pos", "clip": ["37", 1]}},
        "27": {"class_type": "CLIPTextEncode", "inputs": {"text": "neg", "clip": ["37", 1]}},
        "19": {"class_type": "CFGGuider",
               "inputs": {"model": ["37", 0], "positive": ["242", 0],
                          "negative": ["242", 1], "cfg": 7}},
        "210": {"class_type": "ControlNetLoader",
                "inputs": {"control_net_name": "controlnet-union-sdxl-1.0.safetensors"}},
        "220": {"class_type": "LoadImage", "_meta": {"title": "depth map"},
                "inputs": {"image": "example.png", "upload": "image"}},
        "221": {"class_type": "SetUnionControlNetType",
                "inputs": {"control_net": ["210", 0], "type": "depth"}},
        "222": {"class_type": "ControlNetApplyAdvanced", "_meta": {"sb_control": "depth"},
                "inputs": {"positive": ["29", 0], "negative": ["27", 0],
                           "control_net": ["221", 0], "image": ["220", 0],
                           "strength": 0.8, "start_percent": 0.0, "end_percent": 0.8}},
        "230": {"class_type": "LoadImage", "_meta": {"title": "pose map"},
                "inputs": {"image": "example.png", "upload": "image"}},
        "231": {"class_type": "SetUnionControlNetType",
                "inputs": {"control_net": ["210", 0], "type": "openpose"}},
        "232": {"class_type": "ControlNetApplyAdvanced", "_meta": {"sb_control": "pose"},
                "inputs": {"positive": ["222", 0], "negative": ["222", 1],
                           "control_net": ["231", 0], "image": ["230", 0],
                           "strength": 0.9, "start_percent": 0.0, "end_percent": 0.65}},
        "240": {"class_type": "LoadImage", "_meta": {"title": "canny map"},
                "inputs": {"image": "example.png", "upload": "image"}},
        "241": {"class_type": "SetUnionControlNetType",
                "inputs": {"control_net": ["210", 0], "type": "canny"}},
        "242": {"class_type": "ControlNetApplyAdvanced", "_meta": {"sb_control": "canny"},
                "inputs": {"positive": ["232", 0], "negative": ["232", 1],
                           "control_net": ["241", 0], "image": ["240", 0],
                           "strength": 0.7, "start_percent": 0.0, "end_percent": 0.8}},
    }


def no_dangling(g):
    ids = set(g.keys())
    for n in g.values():
        for v in (n.get("inputs") or {}).values():
            if isinstance(v, list) and len(v) == 2 and isinstance(v[0], str) and v[0] not in ids:
                return False
    return True


_CTRL = {"ControlNetApplyAdvanced", "SetUnionControlNetType", "ControlNetLoader"}


def ctrl_free(g):
    return not any(n.get("class_type") in _CTRL for n in g.values())


# ── 1. all maps present → keep everything ───────────────────────────
g = base_graph()
eq(strip_controlnet(g, {"depth_image": "d.png", "pose_image": "p.png",
                        "canny_image": "c.png"}), False,
   "all maps present → nothing stripped")
eq(g["19"]["inputs"]["positive"], ["242", 0], "guider still on canny apply")
ok(all(k in g for k in ("222", "232", "242", "210", "220", "230", "240")),
   "all control nodes kept")

# ── 2. no maps → full strip back to the direct path ─────────────────
g = base_graph()
eq(strip_controlnet(g, {}), True, "no maps → stripped")
eq(g["19"]["inputs"]["positive"], ["29", 0], "guider rewired to pos encoder")
eq(g["19"]["inputs"]["negative"], ["27", 0], "guider rewired to neg encoder")
ok(ctrl_free(g), "no control classes remain")
for nid in ("222", "232", "242", "221", "231", "241", "210", "220", "230", "240"):
    ok(nid not in g, f"node {nid} pruned")
ok(no_dangling(g), "no dangling refs after full strip")

# ── 3. only depth present → keep depth chain, drop pose+canny ────────
g = base_graph()
eq(strip_controlnet(g, {"depth_image": "d.png"}), True, "depth-only → some stripped")
eq(g["19"]["inputs"]["positive"], ["222", 0], "guider now on depth apply (pos)")
eq(g["19"]["inputs"]["negative"], ["222", 1], "guider now on depth apply (neg)")
eq(g["222"]["inputs"]["positive"], ["29", 0], "depth apply still fed by pos encoder")
ok("222" in g and "221" in g and "220" in g and "210" in g,
   "depth chain + shared loader kept")
for nid in ("232", "242", "231", "241", "230", "240"):
    ok(nid not in g, f"non-depth node {nid} pruned")
ok(no_dangling(g), "no dangling refs after depth-only strip")

# ── 4. only pose present → middle node kept, rewired to encoders ─────
g = base_graph()
eq(strip_controlnet(g, {"pose_image": "p.png"}), True, "pose-only → some stripped")
eq(g["232"]["inputs"]["positive"], ["29", 0], "pose apply rewired to pos encoder")
eq(g["232"]["inputs"]["negative"], ["27", 0], "pose apply rewired to neg encoder")
eq(g["19"]["inputs"]["positive"], ["232", 0], "guider rewired past removed canny to pose")
eq(g["19"]["inputs"]["negative"], ["232", 1], "guider neg to pose apply")
ok("232" in g and "231" in g and "230" in g and "210" in g,
   "pose chain + shared loader kept")
for nid in ("222", "242", "221", "241", "220", "240"):
    ok(nid not in g, f"non-pose node {nid} pruned")
ok(no_dangling(g), "no dangling refs after pose-only strip")

# ── 5. no-op when there is no ControlNet branch ─────────────────────
g = {"29": {"class_type": "CLIPTextEncode", "inputs": {"text": "x"}},
     "19": {"class_type": "CFGGuider", "inputs": {"positive": ["29", 0]}}}
eq(strip_controlnet(g, {}), False, "graph without control nodes → no-op")
eq(len(g), 2, "graph untouched")


# ── 6. Pydantic-style object params (getattr path) ──────────────────
class _P:
    depth_image = "d.png"
    pose_image = None
    canny_image = None


g = base_graph()
eq(strip_controlnet(g, _P()), True, "object param: depth-only strips pose+canny")
ok("222" in g and "232" not in g and "242" not in g,
   "object param honoured via getattr")

# ── real illustrious firstpass branch (image_firstpass.json) ────────
import json                                                           # noqa: E402
from app.param_maps import IMAGE_FIRST_PARAM_MAP                      # noqa: E402

PROJECT_DIR = os.path.dirname(BACKEND_DIR)
_FIRST = os.path.join(PROJECT_DIR, "workflows", "image_firstpass.json")
wf = json.load(open(_FIRST, encoding="utf-8"))

for nid, ctype in (("222", "depth"), ("232", "pose"), ("242", "canny")):
    ok(wf.get(nid, {}).get("class_type") == "ControlNetApplyAdvanced",
       f"firstpass: {nid} is a ControlNetApplyAdvanced")
    ok((wf.get(nid, {}).get("_meta") or {}).get("sb_control") == ctype,
       f"firstpass: {nid} tagged sb_control={ctype}")
ok(wf.get("210", {}).get("class_type") == "ControlNetLoader",
   "firstpass: shared union ControlNetLoader present")
eq(wf["19"]["inputs"]["positive"], ["242", 0], "firstpass: guider positive on canny apply")
eq(wf["19"]["inputs"]["negative"], ["242", 1], "firstpass: guider negative on canny apply")
eq(wf["222"]["inputs"]["positive"], ["105", 0], "firstpass: depth apply fed by pos average 105")
eq(wf["222"]["inputs"]["negative"], ["102", 0], "firstpass: depth apply fed by neg average 102")

# param-map bindings land on real nodes
for key, nid in (("depth_image", "220"), ("pose_image", "230"), ("canny_image", "240")):
    ok(key in IMAGE_FIRST_PARAM_MAP, f"map binds {key}")
    ok(any(t[0] == nid for t in IMAGE_FIRST_PARAM_MAP.get(key, [])), f"{key} → node {nid}")
    ok(nid in wf and wf[nid].get("class_type") == "LoadImage",
       f"firstpass: LoadImage {nid} for {key}")
# per-control strength → the apply node's strength input
for key, nid in (("depth_strength", "222"), ("pose_strength", "232"), ("canny_strength", "242")):
    ok((nid, "inputs", "strength") in IMAGE_FIRST_PARAM_MAP.get(key, []), f"{key} → {nid}.strength")
    ok("strength" in wf.get(nid, {}).get("inputs", {}), f"firstpass: {nid} has a strength input")

# all maps → nothing stripped
g = json.loads(json.dumps(wf))
eq(strip_controlnet(g, {"depth_image": "d", "pose_image": "p", "canny_image": "c"}), False,
   "firstpass: all maps → nothing stripped")

# no maps → back to the direct path (guider on 105/102), whole branch gone
g = json.loads(json.dumps(wf))
eq(strip_controlnet(g, {}), True, "firstpass: no maps → stripped")
eq(g["19"]["inputs"]["positive"], ["105", 0], "firstpass no-maps: guider back to pos average 105")
eq(g["19"]["inputs"]["negative"], ["102", 0], "firstpass no-maps: guider back to neg average 102")
for nid in ("210", "220", "221", "222", "230", "231", "232", "240", "241", "242"):
    ok(nid not in g, f"firstpass no-maps: {nid} pruned")
ok(no_dangling(g), "firstpass no-maps: no dangling refs")

# depth only → depth chain kept + rewired, pose+canny pruned
g = json.loads(json.dumps(wf))
strip_controlnet(g, {"depth_image": "d"})
eq(g["19"]["inputs"]["positive"], ["222", 0], "firstpass depth-only: guider on depth apply")
eq(g["222"]["inputs"]["positive"], ["105", 0], "firstpass depth-only: depth apply fed by 105")
for nid in ("232", "242", "230", "240"):
    ok(nid not in g, f"firstpass depth-only: {nid} pruned")
ok(no_dangling(g), "firstpass depth-only: no dangling refs")

# ── z-image + flux union firstpasses (BasicGuider / FluxGuidance) ────
# Guider takes a single `conditioning` input; the apply chain is fed from the
# text encoder (z-image: 29) or FluxGuidance (flux: 86), with a Conditioning
# ZeroOut (26) as the apply nodes' negative.
from app.param_maps import IMAGE_FIRST_ZIMAGE_PARAM_MAP, \
    IMAGE_FIRST_FLUX_PARAM_MAP                                        # noqa: E402


def _load(name):
    return json.load(open(os.path.join(PROJECT_DIR, "workflows", name), encoding="utf-8"))


for name, upstream, pmap in (
        ("image_firstpass_zimage.json", ["29", 0], IMAGE_FIRST_ZIMAGE_PARAM_MAP),
        ("image_firstpass_flux.json", ["86", 0], IMAGE_FIRST_FLUX_PARAM_MAP)):
    wf2 = _load(name)
    for nid, ctype in (("222", "depth"), ("232", "pose"), ("242", "canny")):
        ok(wf2.get(nid, {}).get("class_type") == "ControlNetApplyAdvanced", f"{name}: {nid} apply")
        ok((wf2.get(nid, {}).get("_meta") or {}).get("sb_control") == ctype, f"{name}: {nid} tag {ctype}")
    ok(wf2.get("210", {}).get("class_type") == "ControlNetLoader", f"{name}: loader present")
    ok(wf2.get("26", {}).get("class_type") == "ConditioningZeroOut", f"{name}: zeroed negative present")
    eq(wf2["19"]["inputs"]["conditioning"], ["242", 0], f"{name}: guider on canny apply")
    eq(wf2["222"]["inputs"]["positive"], upstream, f"{name}: depth apply fed by {upstream}")
    # param-map bindings
    for key, nid in (("depth_image", "220"), ("pose_image", "230"), ("canny_image", "240")):
        ok(key in pmap, f"{name}: map binds {key}")
        ok(any(t[0] == nid for t in pmap.get(key, [])), f"{name}: {key} → node {nid}")
    for key, nid in (("depth_strength", "222"), ("pose_strength", "232"), ("canny_strength", "242")):
        ok((nid, "inputs", "strength") in pmap.get(key, []), f"{name}: {key} → {nid}.strength")
        ok("strength" in wf2.get(nid, {}).get("inputs", {}), f"{name}: {nid} has a strength input")
    # all → keep
    g2 = json.loads(json.dumps(wf2))
    eq(strip_controlnet(g2, {"depth_image": "d", "pose_image": "p", "canny_image": "c"}), False,
       f"{name}: all maps → nothing stripped")
    # none → back to upstream, branch gone
    g2 = json.loads(json.dumps(wf2))
    eq(strip_controlnet(g2, {}), True, f"{name}: no maps → stripped")
    eq(g2["19"]["inputs"]["conditioning"], upstream, f"{name} no-maps: guider back to {upstream}")
    for nid in ("210", "220", "221", "222", "230", "231", "232", "240", "241", "242"):
        ok(nid not in g2, f"{name} no-maps: {nid} pruned")
    ok(no_dangling(g2), f"{name} no-maps: no dangling refs")
    # depth only
    g2 = json.loads(json.dumps(wf2))
    strip_controlnet(g2, {"depth_image": "d"})
    eq(g2["19"]["inputs"]["conditioning"], ["222", 0], f"{name} depth-only: guider on depth apply")
    eq(g2["222"]["inputs"]["positive"], upstream, f"{name} depth-only: depth apply fed by {upstream}")
    for nid in ("232", "242", "230", "240"):
        ok(nid not in g2, f"{name} depth-only: {nid} pruned")
    ok(no_dangling(g2), f"{name} depth-only: no dangling refs")

# ── report ──────────────────────────────────────────────────────────
if failures:
    print("FAIL test_controlnet.py")
    for f in failures:
        print("  x " + f)
    sys.exit(1)
print(f"PASS test_controlnet.py — {passed} assertions")
