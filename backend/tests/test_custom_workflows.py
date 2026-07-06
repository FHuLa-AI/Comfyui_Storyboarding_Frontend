"""
Tests for the custom workflow import system (app/custom_workflows.py):
validation, binding application (incl. explicit seed resolution), output
extraction, and atomic JSON persistence.

Run from the backend/ directory:
    python -m pytest tests/test_custom_workflows.py -v
or directly:
    python tests/test_custom_workflows.py

The module is loaded directly from its file (no `app` package import) so the
tests run even without fastapi/httpx installed.
"""
import importlib.util
import json
import os
import sys
import tempfile

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_MODULE_PATH = os.path.join(BACKEND_DIR, "app", "custom_workflows.py")

_spec = importlib.util.spec_from_file_location("custom_workflows", _MODULE_PATH)
cwf = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cwf)


def _valid_defn():
    return {
        "name": "Test workflow",
        "description": "",
        "category": "preprocess",
        "graph": {
            "1": {"class_type": "LoadImage",
                  "inputs": {"image": "example.png", "upload": "image"}},
            "2": {"class_type": "KSampler",
                  "inputs": {"seed": 42, "steps": 20, "cfg": 7.0,
                             "denoise": 1.0, "model": ["1", 0]}},
            "9": {"class_type": "SaveImage",
                  "inputs": {"filename_prefix": "SB_test", "images": ["2", 0]}},
        },
        "inputs": [
            {"key": "source_image", "label": "Image", "type": "image",
             "node_id": "1", "field": "image", "default": None},
            {"key": "seed", "label": "Seed", "type": "seed",
             "node_id": "2", "field": "seed", "default": -1},
            {"key": "steps", "label": "Steps", "type": "number",
             "node_id": "2", "field": "steps", "default": 20},
        ],
        "outputs": [{"node_id": "9", "kind": "image"}],
    }


# ── Validation ───────────────────────────────────────────────────────

def test_valid_definition_passes():
    assert cwf.validate_definition(_valid_defn()) == []


def test_missing_name_and_graph():
    errors = cwf.validate_definition({"inputs": [], "outputs": []})
    assert any("name" in e for e in errors)
    assert any("graph" in e for e in errors)


def test_bad_input_bindings_caught():
    d = _valid_defn()
    d["inputs"].append({"key": "seed", "type": "seed", "node_id": "2", "field": "seed"})   # dup key
    d["inputs"].append({"key": "x", "type": "wat", "node_id": "2", "field": "seed"})       # bad type
    d["inputs"].append({"key": "y", "type": "text", "node_id": "99", "field": "seed"})     # bad node
    d["inputs"].append({"key": "z", "type": "text", "node_id": "2", "field": "nope"})      # bad field
    errors = cwf.validate_definition(d)
    assert any("duplicate key 'seed'" in e for e in errors)
    assert any("'x'" in e and "type" in e for e in errors)
    assert any("'y'" in e and "not found" in e for e in errors)
    assert any("'z'" in e and "no input field" in e for e in errors)


def test_outputs_required():
    d = _valid_defn()
    d["outputs"] = []
    assert any("output" in e for e in cwf.validate_definition(d))
    d["outputs"] = [{"node_id": "9", "kind": "sound"}]
    assert any("kind" in e for e in cwf.validate_definition(d))


def test_ui_format_graph_rejected():
    d = _valid_defn()
    d["graph"] = {"nodes": [], "links": []}  # UI export, not API format
    assert any("class_type" in e for e in cwf.validate_definition(d))


# ── Binding application ──────────────────────────────────────────────

def test_apply_bindings_injects_values():
    d = _valid_defn()
    graph, resolved = cwf.apply_bindings(
        d, {"source_image": "uploaded_abc.png", "steps": "30"})
    assert graph["1"]["inputs"]["image"] == "uploaded_abc.png"
    assert graph["2"]["inputs"]["steps"] == 30            # number coerced
    assert resolved["steps"] == 30
    # original defn untouched (deep copy)
    assert d["graph"]["1"]["inputs"]["image"] == "example.png"


def test_seed_minus_one_is_resolved_explicitly():
    d = _valid_defn()
    graph, resolved = cwf.apply_bindings(d, {"seed": -1})
    seed = graph["2"]["inputs"]["seed"]
    assert isinstance(seed, int) and seed >= 0, "seed -1 must be resolved to a real seed"
    assert resolved["seed"] == seed, "resolved seed must be reported back for reproducibility"


def test_fixed_seed_passes_through():
    d = _valid_defn()
    graph, resolved = cwf.apply_bindings(d, {"seed": 1234})
    assert graph["2"]["inputs"]["seed"] == 1234
    assert resolved["seed"] == 1234


def test_missing_value_falls_back_to_default_then_baked():
    d = _valid_defn()
    graph, resolved = cwf.apply_bindings(d, {})
    assert graph["2"]["inputs"]["steps"] == 20      # binding default applied
    # no value & no default → baked-in workflow value untouched
    d["inputs"][0]["default"] = None
    assert graph["1"]["inputs"]["image"] == "example.png"
    # seed with default -1 still resolves
    assert isinstance(graph["2"]["inputs"]["seed"], int)
    assert graph["2"]["inputs"]["seed"] >= 0


def test_seed_node_ids():
    assert cwf.seed_node_ids(_valid_defn()) == ["2"]


# ── Output extraction ────────────────────────────────────────────────

def test_extract_outputs_images_videos_text():
    history_outputs = {
        "9": {"images": [{"filename": "a.png", "subfolder": "sub", "type": "output"}]},
        "10": {"gifs": [{"filename": "v.mp4", "subfolder": "", "type": "output"}]},
        "11": {"text": ["hello", "world"]},
    }
    bindings = [
        {"node_id": "9", "kind": "image"},
        {"node_id": "10", "kind": "video"},
        {"node_id": "11", "kind": "text"},
    ]
    out = cwf.extract_outputs(history_outputs, bindings)
    assert out["images"] == ["/view?filename=a.png&subfolder=sub&type=output"]
    assert out["videos"] == ["/view?filename=v.mp4&subfolder=&type=output"]
    assert out["texts"] == ["hello", "world"]


def test_extract_outputs_missing_node_is_safe():
    out = cwf.extract_outputs({}, [{"node_id": "9", "kind": "image"}])
    assert out == {"images": [], "videos": [], "texts": []}


# ── Persistence ──────────────────────────────────────────────────────

def test_upsert_load_delete_roundtrip():
    with tempfile.TemporaryDirectory() as tmp:
        store = os.path.join(tmp, "data", "custom_workflows.json")

        saved = cwf.upsert(store, _valid_defn())
        assert saved["id"].startswith("cwf_")
        assert saved["createdAt"] > 0

        # update keeps id + createdAt
        saved["name"] = "Renamed"
        again = cwf.upsert(store, dict(saved))
        assert again["id"] == saved["id"]
        assert again["createdAt"] == saved["createdAt"]
        assert len(cwf.load_all(store)) == 1
        assert cwf.get_by_id(store, saved["id"])["name"] == "Renamed"

        # atomic write leaves no temp files behind
        leftovers = [f for f in os.listdir(os.path.dirname(store)) if ".tmp." in f]
        assert leftovers == []

        assert cwf.delete(store, saved["id"]) is True
        assert cwf.load_all(store) == []
        assert cwf.delete(store, "nope") is False


def test_corrupt_store_returns_empty():
    with tempfile.TemporaryDirectory() as tmp:
        store = os.path.join(tmp, "broken.json")
        with open(store, "w") as f:
            f.write("{not json")
        assert cwf.load_all(store) == []


def test_list_templates_reads_sbwf_files():
    with tempfile.TemporaryDirectory() as tmp:
        with open(os.path.join(tmp, "a.sbwf.json"), "w") as f:
            json.dump({"name": "T1"}, f)
        with open(os.path.join(tmp, "ignore.json"), "w") as f:
            json.dump({"name": "nope"}, f)
        tpls = cwf.list_templates(tmp)
        assert len(tpls) == 1
        assert tpls[0]["name"] == "T1"
        assert tpls[0]["_template_file"] == "a.sbwf.json"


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
