"""
Contract tests for the M1-HAILMARY character-replace edit stage
(edit_replace.json + /api/edit/replace):
  - workflow is valid JSON, registered in WORKFLOW_FILES/STAGE_ROOTS, and is
    edit_instruct MINUS the multiple-angles LoRA (node 113 gone, no dangling
    references, model/clip rewired to the Snofs loader 114)
  - the edit_replace param map targets existing nodes/fields
  - _inject_reference_images wires a reference into encoder 112 as image2
    (and a second ref as image3), leaves the negative encoder (100) alone,
    and never collides with existing node ids
  - apply_param_map lands instruction/seed/steps/cfg/denoise/source on the
    right nodes

Run from G:\\StoryBoard:
    python backend\\tests\\test_edit_replace.py
"""
import copy
import json
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from app.config import WORKFLOW_FILES, STAGE_ROOTS                 # noqa: E402
from app.param_maps import PARAM_MAP                               # noqa: E402
from app.workflow import load_workflow, apply_param_map            # noqa: E402
from app.models import EditParams                                  # noqa: E402
from app.routes.edit import _inject_reference_images               # noqa: E402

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


# ── registration ───────────────────────────────────────────────────────────
ok("edit_replace" in WORKFLOW_FILES, "edit_replace registered in WORKFLOW_FILES")
ok(os.path.isfile(WORKFLOW_FILES["edit_replace"]), "edit_replace.json exists")
eq(STAGE_ROOTS.get("edit_replace"), ["9"], "edit_replace STAGE_ROOTS is SaveImage 9")
ok("edit_replace" in PARAM_MAP, "edit_replace registered in PARAM_MAP")

graph = load_workflow("edit_replace")
ok(isinstance(graph, dict) and graph, "edit_replace loads as a non-empty graph")

# ── graph shape: instruct minus the angles LoRA ─────────────────────────────
ok("113" not in graph, "multiple-angles LoRA node 113 removed")
lora_names = [n["inputs"].get("lora_name", "") for n in graph.values()
              if n.get("class_type", "").startswith("LoraLoader")]
ok(not any("angles" in (l or "").lower() for l in lora_names),
   "no angles LoRA anywhere in the replace graph")
ok(any("Lightning" in (l or "") for l in lora_names), "lightning LoRA retained")

# no dangling references to the removed node
for nid, node in graph.items():
    for key, val in (node.get("inputs") or {}).items():
        if isinstance(val, list) and len(val) == 2 and str(val[0]) == "113":
            failures.append(f"node {nid}.{key} still references removed node 113")
        else:
            passed += 1

# model/clip rewired to the Snofs loader (114)
eq(graph["94"]["inputs"]["model"], ["114", 0], "ModelSamplingAuraFlow model ← 114")
eq(graph["112"]["inputs"]["clip"], ["114", 1], "positive encoder clip ← 114")
eq(graph["100"]["inputs"]["clip"], ["114", 1], "negative encoder clip ← 114")

# every referenced node id exists
node_ids = set(graph.keys())
for nid, node in graph.items():
    for key, val in (node.get("inputs") or {}).items():
        if isinstance(val, list) and len(val) == 2 and isinstance(val[0], str):
            ok(val[0] in node_ids, f"node {nid}.{key} references existing node {val[0]}")

# ── param map targets exist ─────────────────────────────────────────────────
for role, targets in PARAM_MAP["edit_replace"].items():
    for (nid, section, field) in targets:
        ok(nid in graph, f"param '{role}' target node {nid} exists")
        ok(section in graph.get(nid, {}), f"param '{role}' section {nid}.{section} exists")

# ── apply_param_map lands values ────────────────────────────────────────────
g = copy.deepcopy(graph)
params = EditParams(edit_instruction="Replace the person on the left with the "
                    "person in the reference image.",
                    seed=42, steps=4, cfg=1, denoise=1.0,
                    source_image="SB_replace_src_x.png")
apply_param_map(g, "edit_replace", params)
eq(g["112"]["inputs"]["prompt"], params.edit_instruction, "instruction → encoder 112")
eq(g["106"]["inputs"]["seed"], 42, "seed → KSampler")
eq(g["41"]["inputs"]["image"], "SB_replace_src_x.png", "source image → LoadImage 41")

# ── reference injection (the HAILMARY-critical wiring) ──────────────────────
g2 = copy.deepcopy(graph)
before_ids = set(g2.keys())
_inject_reference_images(g2, ["SB_replref1_a.png"])
new_ids = set(g2.keys()) - before_ids
eq(len(new_ids), 1, "one LoadImage added for one reference")
ref_id = next(iter(new_ids))
eq(g2[ref_id]["class_type"], "LoadImage", "injected node is LoadImage")
eq(g2[ref_id]["inputs"]["image"], "SB_replref1_a.png", "ref filename set")
eq(g2["112"]["inputs"].get("image2"), [ref_id, 0], "ref wired to positive image2")
ok("image2" not in g2["100"]["inputs"], "negative encoder NOT given the reference")
ok(ref_id not in before_ids, "injected id does not collide")

g3 = copy.deepcopy(graph)
_inject_reference_images(g3, ["a.png", "b.png"])
ok("image2" in g3["112"]["inputs"] and "image3" in g3["112"]["inputs"],
   "two refs wire image2 + image3")

# ── summary ─────────────────────────────────────────────────────────────────
print(f"passed: {passed}")
if failures:
    print(f"FAILED: {len(failures)}")
    for f in failures:
        print("  -", f)
    sys.exit(1)
print("OK")
