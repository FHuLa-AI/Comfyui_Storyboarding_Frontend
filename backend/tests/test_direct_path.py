"""
Contract tests for the direct (BranchingWildcard-free) image path across ALL
arches — illustrious (base), flux, anima, zimage, krea2 — first/second/third
pass (BW retirement, 2026-07-04):
  - every bundled image workflow is valid JSON and BW-free (no
    BranchingWildcardNode, no LoRA Stack to String converter)
  - no dangling node references (deleted 93/108/49/73/ShowText feeders)
  - every param-map target lands on an existing node + section
  - resolved_prompt targets a text field; lora_stack targets a literal
    CR LoRA Stack node that fill_lora_stack_node can fill
  - retired BW roles (mapping_styles/path/image_lora_mapping/lora_mapping)
    are gone from the image maps
  - per-arch negative bindings preserved (illustrious 27+28, anima 27,
    flux/zimage none)
  - REQUIRED_ROLES resolve to non-empty targets; slot_spec has no duplicate
    roles and marks resolved_prompt/lora_stack required on image stages

Run from G:\\StoryBoard:
    python backend\\tests\\test_direct_path.py
"""
import json
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from app.config import WORKFLOW_FILES, STAGE_ROOTS                # noqa: E402
from app.param_maps import PARAM_MAP                              # noqa: E402
from app.feature_workflows import REQUIRED_ROLES, slot_spec       # noqa: E402
from app.workflow import fill_lora_stack_node                     # noqa: E402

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


IMAGE_STAGES = [
    "image_first", "image_first_flux", "image_first_anima",
    "image_first_zimage", "image_first_krea2",
    "image_second", "image_second_flux", "image_second_anima",
    "image_second_zimage", "image_second_krea2",
    "image_third",
]

RETIRED_ROLES = ("mapping_styles", "path", "image_lora_mapping", "lora_mapping")
BANNED_CLASSES = ("BranchingWildcardNode", "LoRA Stack to String converter")


def load_wf(stage):
    with open(WORKFLOW_FILES[stage], encoding="utf-8") as f:
        return json.load(f)


def node_refs(graph):
    """Yield (consumer_id, field, referenced_id) for every node-link input."""
    for nid, node in graph.items():
        if not isinstance(node, dict):
            continue
        for field, val in (node.get("inputs") or {}).items():
            if (isinstance(val, list) and len(val) == 2
                    and isinstance(val[0], str) and isinstance(val[1], int)):
                yield nid, field, val[0]


for stage in IMAGE_STAGES:
    pmap = PARAM_MAP.get(stage)
    ok(pmap is not None, f"{stage}: param map registered")
    ok(stage in WORKFLOW_FILES, f"{stage}: workflow file registered")
    if pmap is None or stage not in WORKFLOW_FILES:
        continue

    wf = load_wf(stage)  # raises on invalid JSON → loud failure

    # BW-free
    classes = {n.get("class_type") for n in wf.values() if isinstance(n, dict)}
    for banned in BANNED_CLASSES:
        ok(banned not in classes, f"{stage}: no {banned}")

    # No dangling node references (deleted BW feeders/consumers)
    for nid, field, ref in node_refs(wf):
        ok(ref in wf, f"{stage}: node {nid}.{field} references missing node {ref}")

    # Retired BW roles are gone from the map
    for role in RETIRED_ROLES:
        ok(role not in pmap, f"{stage}: retired role '{role}' still mapped")

    # Every map target lands on an existing node + section
    for key, targets in pmap.items():
        for tnid, section, field in targets:
            ok(tnid in wf, f"{stage}: node {tnid} for '{key}' exists")
            ok(section in wf.get(tnid, {}), f"{stage}: node {tnid} has '{section}'")

    # resolved_prompt → a text field on a text-encode node
    rp = pmap.get("resolved_prompt")
    ok(bool(rp), f"{stage}: resolved_prompt mapped")
    if rp:
        tnid, section, field = rp[0]
        eq(field, "text", f"{stage}: resolved_prompt targets a text field")
        ok(isinstance(wf[tnid]["inputs"].get("text"), str),
           f"{stage}: prompt text is a literal (not a BW link)")

    # lora_stack → literal CR LoRA Stack, fillable
    ls = pmap.get("lora_stack")
    ok(bool(ls), f"{stage}: lora_stack mapped")
    if ls:
        tnid = ls[0][0]
        node = wf.get(tnid, {})
        eq(node.get("class_type"), "CR LoRA Stack",
           f"{stage}: lora_stack targets a CR LoRA Stack")
        n = fill_lora_stack_node(node, [{"path": "t/a.safetensors", "strength": 0.7}])
        eq(n, 1, f"{stage}: fill_lora_stack_node fills the stack")
        eq(node["inputs"]["lora_name_1"], "t/a.safetensors", f"{stage}: slot 1 path")
        eq(node["inputs"]["switch_2"], "Off", f"{stage}: unused slot off")
        # The stack must feed CR Apply LoRA Stack (node 37)
        eq(wf.get("37", {}).get("inputs", {}).get("lora_stack"), [tnid, 0],
           f"{stage}: CR Apply LoRA Stack reads the literal stack")

    # Required roles resolve to non-empty targets
    for role in REQUIRED_ROLES.get(stage, []):
        ok(pmap.get(role), f"{stage}: required role '{role}' has map targets")

    # Output root still present
    for root in STAGE_ROOTS.get(stage, []):
        ok(root in wf, f"{stage}: output root {root} exists")

# ── Per-arch negative bindings preserved ─────────────────────────────
eq(PARAM_MAP["image_first"].get("negative_prompt"),
   [("27", "inputs", "text"), ("28", "inputs", "text")],
   "illustrious keeps the from/to negative pair")
eq(PARAM_MAP["image_first_anima"].get("negative_prompt"),
   [("27", "inputs", "text")], "anima keeps its single negative")
eq(PARAM_MAP["image_second_anima"].get("negative_prompt"),
   [("27", "inputs", "text")], "anima refine keeps its negative")
ok(not PARAM_MAP["image_first_flux"].get("negative_prompt"),
   "flux has no negative binding")
ok(not PARAM_MAP["image_first_zimage"].get("negative_prompt"),
   "zimage has no negative binding")

# ── Arch-specific sampler sections untouched ─────────────────────────
wf_ill = load_wf("image_first")
ok(any(n.get("class_type") == "CFGGuider" for n in wf_ill.values()),
   "illustrious keeps CFGGuider")
wf_flux = load_wf("image_first_flux")
ok(any(n.get("class_type") == "FluxGuidance" for n in wf_flux.values()),
   "flux keeps FluxGuidance")
wf_anima = load_wf("image_first_anima")
ok(any(n.get("class_type") == "Cfg Literal" for n in wf_anima.values()),
   "anima keeps Cfg Literal")
wf_zim = load_wf("image_first_zimage")
ok(any(n.get("class_type") == "BasicGuider" for n in wf_zim.values()),
   "zimage keeps BasicGuider")

# illustrious 2nd/3rd keep the seed feeder 73 (RandomNoise/FaceDetailer/upscaler)
ok("73" in load_wf("image_second"), "illustrious refine keeps seed feeder 73")
ok("73" in load_wf("image_third"), "illustrious upscale keeps seed feeder 73")

# ── slot_spec: no duplicate roles; direct roles required on image stages ──
for s in slot_spec():
    keys = [p["key"] for p in s["params"]]
    eq(len(keys), len(set(keys)), f"{s['stage']}: duplicate roles in slot spec")
    if s["stage"] in IMAGE_STAGES:
        req = {p["key"] for p in s["params"] if p["required"]}
        ok("resolved_prompt" in req and "lora_stack" in req,
           f"{s['stage']}: direct-path roles marked required")
        ok("pose_image" in keys, f"{s['stage']}: pose_image still offered")

# ── report ───────────────────────────────────────────────────────────
if failures:
    print("FAIL test_direct_path.py")
    for f in failures:
        print("  x " + f)
    sys.exit(1)
print(f"PASS test_direct_path.py — {passed} assertions")
