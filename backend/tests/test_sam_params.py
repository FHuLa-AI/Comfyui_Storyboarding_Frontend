"""
Tests for build_sam_params (app/routes/sam.py) — the SAM3 split request
assembly: prompt trimming, point serialization to SAM3_Detect's JSON-string
format, threshold/individual_masks coercion, absent-stays-absent.

Run from G:\\StoryBoard:
    python backend\\tests\\test_sam_params.py
"""
import json
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from app.routes.sam import build_sam_params, strip_conditioning_for_points  # noqa: E402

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


# ── minimal: only the source image ──────────────────────────────────
p = build_sam_params({}, "img.png")
eq(p, {"source_image": "img.png"}, "empty body → source only")

# ── prompt: trimmed, empty omitted ──────────────────────────────────
p = build_sam_params({"prompt": "  person  "}, "img.png")
eq(p.get("prompt"), "person", "prompt trimmed")
p = build_sam_params({"prompt": "   "}, "img.png")
ok("prompt" not in p, "whitespace prompt omitted")
p = build_sam_params({"prompt": "cat, person:3"}, "img.png")
eq(p.get("prompt"), "cat, person:3", "multi-concept prompt kept verbatim")

# ── points: serialized to SAM3_Detect JSON-string, rounded ints ─────
p = build_sam_params({
    "positive_points": [{"x": 50.4, "y": 120.6}, {"x": 10, "y": 20}],
    "negative_points": [{"x": 300.5, "y": 9.4}],
}, "img.png")
eq(json.loads(p["positive_coords"]),
   [{"x": 50, "y": 121}, {"x": 10, "y": 20}], "positive points rounded")
eq(json.loads(p["negative_coords"]),
   [{"x": 300, "y": 9}], "negative points rounded (banker-safe)")
ok(isinstance(p["positive_coords"], str), "coords are a JSON STRING")

p = build_sam_params({"positive_points": []}, "img.png")
ok("positive_coords" not in p, "empty point list omitted")

# ── threshold + individual_masks: coerced, zero/False still sent ────
p = build_sam_params({"threshold": "0.35", "individual_masks": 1}, "img.png")
eq(p.get("threshold"), 0.35, "threshold coerced to float")
eq(p.get("individual_masks"), True, "individual_masks coerced to bool")
p = build_sam_params({"threshold": 0, "individual_masks": False}, "img.png")
eq(p.get("threshold"), 0.0, "threshold 0 is still injected")
eq(p.get("individual_masks"), False, "individual_masks False is still injected")
p = build_sam_params({}, "img.png")
ok("threshold" not in p and "individual_masks" not in p,
   "absent knobs stay absent (workflow defaults win)")

# ── strip_conditioning_for_points: pins pick ONE subject ───────────


def _graph():
    return {
        "3": {"class_type": "CLIPTextEncode", "inputs": {"text": "person"}},
        "4": {"class_type": "SAM3_Detect",
              "inputs": {"conditioning": ["3", 0], "image": ["1", 0]}},
    }


g = _graph()
ok(strip_conditioning_for_points(g, {"positive_coords": "[...]"}),
   "points without prompt → strips conditioning")
ok("conditioning" not in g["4"]["inputs"], "conditioning link removed")

g = _graph()
ok(not strip_conditioning_for_points(g, {"positive_coords": "[...]", "prompt": "person"}),
   "points WITH explicit prompt → conditioning kept")
ok("conditioning" in g["4"]["inputs"], "conditioning link intact")

g = _graph()
ok(not strip_conditioning_for_points(g, {"prompt": "person"}),
   "no points → untouched")

g = _graph()
ok(strip_conditioning_for_points(g, {"negative_coords": "[...]"}),
   "negative-only points also strip")

g = {"4": {"class_type": "OtherNode", "inputs": {"conditioning": ["3", 0]}}}
ok(not strip_conditioning_for_points(g, {"positive_coords": "[...]"}),
   "non-SAM3 nodes untouched")
ok("conditioning" in g["4"]["inputs"], "other node's conditioning intact")

# ── bundled workflow wiring: invert between detect and alpha-join ───
wf_path = os.path.join(os.path.dirname(BACKEND_DIR), "workflows", "sam_segment.json")
with open(wf_path, encoding="utf-8") as f:
    wf = json.load(f)
eq(wf["6"]["class_type"], "InvertMask", "invert node present")
eq(wf["6"]["inputs"]["mask"], ["4", 0], "invert reads SAM3_Detect masks")
eq(wf["5"]["inputs"]["alpha"], ["6", 0],
   "JoinImageWithAlpha reads the INVERTED mask (it treats mask as a hole)")
eq(wf["4"]["class_type"], "SAM3_Detect", "detect node id stable for param map")
ok("positive_coords" not in wf["4"]["inputs"],
   "coords absent from bundled graph (injected only when provided)")
eq(wf["4"]["inputs"]["individual_masks"], True, "per-instance masks on by default")

# ── report ──────────────────────────────────────────────────────────
if failures:
    print("FAIL test_sam_params.py")
    for f in failures:
        print("  x " + f)
    sys.exit(1)
print(f"PASS test_sam_params.py — {passed} assertions")
