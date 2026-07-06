"""
Tests for per-feature workflow slots (app/feature_workflows.py):
spec generation from PARAM_MAP/STAGE_ROOTS, binding validation, persistence,
and the consistency of the curated REQUIRED_ROLES lists.

Run from the backend/ directory:
    python -m pytest tests/test_feature_workflows.py -v
or directly:
    python tests/test_feature_workflows.py
"""
import os
import sys
import tempfile

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import feature_workflows as fwf
from app.param_maps import PARAM_MAP
from app.config import STAGE_ROOTS


# ── Spec generation ──────────────────────────────────────────────────

def test_spec_covers_all_slots():
    stages = {s["stage"] for s in fwf.slot_spec()}
    assert stages == set(fwf.SLOT_META.keys())


def test_required_roles_exist_in_param_map():
    """Guard: every curated required role must be an actual injectable param
    (non-empty targets) of its stage — catches typos and param_maps drift."""
    for stage, roles in fwf.REQUIRED_ROLES.items():
        pm = PARAM_MAP.get(stage, {})
        for role in roles:
            assert role in pm, f"{stage}: required role '{role}' not in PARAM_MAP"
            assert pm[role], f"{stage}: required role '{role}' has no targets"


def test_image_first_spec_shape():
    spec = fwf.spec_for("image_first")
    keys = {p["key"] for p in spec["params"]}
    assert "seed" in keys
    assert "save_latent_prefix" in keys
    # positive_prompt has empty targets in the built-in → not a bindable role
    assert "positive_prompt" not in keys
    req = {p["key"] for p in spec["params"] if p["required"]}
    assert req == set(fwf.REQUIRED_ROLES["image_first"])
    assert [o["root"] for o in spec["outputs"]] == STAGE_ROOTS["image_first"]
    # builtin bindings are exposed for the suggestion engine
    seed = next(p for p in spec["params"] if p["key"] == "seed")
    assert seed["builtin"] == [{"node_id": "82", "field": "seed"}]


def test_builder_slots_marked():
    assert fwf.spec_for("ltx_chain")["builder"] is True
    assert fwf.spec_for("wan_svi_segment")["builder"] is True
    assert fwf.spec_for("image_first")["builder"] is False


# ── Validation ───────────────────────────────────────────────────────

def _sam_record():
    return {
        "name": "My segmenter",
        "graph": {
            "1": {"class_type": "LoadImage", "inputs": {"image": "x.png", "upload": "image"}},
            "2": {"class_type": "SAMPreprocessor", "inputs": {"resolution": 1024, "image": ["1", 0]}},
            "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "seg", "images": ["2", 0]}},
        },
        "bindings": {"source_image": [{"node_id": "1", "field": "image"}]},
        "outputs": {"9": "9"},
    }


def test_valid_binding_passes():
    assert fwf.validate_binding("sam_segment", _sam_record()) == []


def test_unknown_stage():
    assert fwf.validate_binding("nope", _sam_record()) == ["unknown feature slot 'nope'"]


def test_missing_required_role():
    rec = _sam_record()
    rec["bindings"] = {}
    errors = fwf.validate_binding("sam_segment", rec)
    assert any("source_image" in e and "not bound" in e for e in errors)


def test_link_field_rejected():
    rec = _sam_record()
    # node 2's "image" input is a link ["1", 0] — not bindable
    rec["bindings"] = {"source_image": [{"node_id": "2", "field": "image"}]}
    errors = fwf.validate_binding("sam_segment", rec)
    assert any("link" in e for e in errors)


def test_unknown_role_and_node():
    rec = _sam_record()
    rec["bindings"]["wat"] = [{"node_id": "1", "field": "image"}]
    errors = fwf.validate_binding("sam_segment", rec)
    assert any("'wat'" in e and "not a role" in e for e in errors)

    rec = _sam_record()
    rec["outputs"] = {"9": "99"}
    errors = fwf.validate_binding("sam_segment", rec)
    assert any("output '9'" in e and "not found" in e for e in errors)


def test_missing_output():
    rec = _sam_record()
    rec["outputs"] = {}
    errors = fwf.validate_binding("sam_segment", rec)
    assert any("output '9'" in e and "not assigned" in e for e in errors)


def test_builder_slot_only_needs_outputs():
    rec = {
        "name": "LTX chain",
        "graph": {
            "75": {"class_type": "SaveVideo", "inputs": {"filename_prefix": "v"}},
        },
        "bindings": {},
        "outputs": {"75": "75"},
    }
    assert fwf.validate_binding("ltx_chain", rec) == []


# ── Persistence ──────────────────────────────────────────────────────

def test_save_get_delete_roundtrip():
    with tempfile.TemporaryDirectory() as tmp:
        store = os.path.join(tmp, "feature_workflows.json")
        orig = fwf._store_path
        fwf._store_path = lambda: store
        try:
            rec = _sam_record()
            saved = fwf.save_binding("sam_segment", dict(rec))
            assert saved["status"] == "ready"
            assert saved["createdAt"] > 0

            got = fwf.get_binding("sam_segment")
            assert got["name"] == "My segmenter"
            assert got["bindings"]["source_image"][0]["node_id"] == "1"

            sums = fwf.summaries()
            assert sums["sam_segment"]["status"] == "ready"
            assert sums["sam_segment"]["nodeCount"] == 3
            assert "graph" not in sums["sam_segment"]

            # update keeps createdAt
            saved2 = fwf.save_binding("sam_segment", dict(rec))
            assert saved2["createdAt"] == saved["createdAt"]

            assert fwf.delete_binding("sam_segment") is True
            assert fwf.get_binding("sam_segment") is None
            assert fwf.delete_binding("sam_segment") is False
        finally:
            fwf._store_path = orig


# ── Standalone runner ────────────────────────────────────────────────

if __name__ == "__main__":
    fns = [(n, f) for n, f in sorted(globals().items())
           if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in fns:
        try:
            fn()
            print(f"  PASS {name}")
        except AssertionError as e:
            failed += 1
            print(f"  FAIL {name}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    sys.exit(1 if failed else 0)
