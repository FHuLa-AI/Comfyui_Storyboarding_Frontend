"""
Tests for the phase-7 runtime switch (app/workflow.py): when a feature slot
has a bound workflow, load_workflow returns the user's graph and
apply_param_map injects through their bindings; unbound stages and builder
stages are untouched.

Run from the backend/ directory:
    python -m pytest tests/test_runtime_switch.py -v
or directly:
    python tests/test_runtime_switch.py
"""
import os
import sys
import tempfile

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import workflow
from app import feature_workflows as fwf
from app.param_maps import PARAM_MAP


def _user_record():
    """A user's renumbered SAM workflow — completely different node IDs."""
    return {
        "name": "My segmenter",
        "status": "ready",
        "graph": {
            "41": {"class_type": "LoadImage",
                   "inputs": {"image": "baked.png", "upload": "image"}},
            "42": {"class_type": "SAMPreprocessor",
                   "inputs": {"resolution": 2048, "image": ["41", 0]}},
            "50": {"class_type": "SaveImage",
                   "inputs": {"filename_prefix": "seg", "images": ["42", 0]}},
        },
        "bindings": {"source_image": [{"node_id": "41", "field": "image"}]},
        "outputs": {"9": "50"},
    }


def _with_binding(stage, record, fn):
    """Run fn() with a temp feature-workflow store containing the binding."""
    with tempfile.TemporaryDirectory() as tmp:
        store = os.path.join(tmp, "feature_workflows.json")
        orig = fwf._store_path
        fwf._store_path = lambda: store
        try:
            if record is not None:
                fwf.save_binding(stage, record)
            return fn()
        finally:
            fwf._store_path = orig


def test_bound_stage_uses_user_graph():
    def check():
        graph = workflow.load_workflow("sam_segment")
        assert "41" in graph and "50" in graph, "user graph loaded"
        assert "1" not in graph, "bundled graph NOT loaded"
        # Injection routes through the user's binding (node 41), not node 1
        workflow.apply_param_map(graph, "sam_segment", {"source_image": "up.png"})
        assert graph["41"]["inputs"]["image"] == "up.png"
        return graph
    graph = _with_binding("sam_segment", _user_record(), check)
    # load_workflow must deep-copy: mutating the result can't poison the store
    assert graph["41"]["inputs"]["image"] == "up.png"


def test_bound_graph_is_deep_copied():
    def check():
        g1 = workflow.load_workflow("sam_segment")
        g1["41"]["inputs"]["image"] = "mutated.png"
        g2 = workflow.load_workflow("sam_segment")
        assert g2["41"]["inputs"]["image"] == "baked.png", \
            "second load must not see the first load's mutation"
    _with_binding("sam_segment", _user_record(), check)


def test_unbound_stage_uses_builtin_map():
    def check():
        assert workflow.get_active_binding("sam_segment") is None
        # apply_param_map falls back to PARAM_MAP (node "1")
        graph = {"1": {"class_type": "LoadImage",
                       "inputs": {"image": "x.png", "upload": "image"}}}
        workflow.apply_param_map(graph, "sam_segment", {"source_image": "up.png"})
        assert graph["1"]["inputs"]["image"] == "up.png"
    _with_binding("sam_segment", None, check)


def test_builder_stages_never_switch():
    rec = _user_record()

    def check():
        assert workflow.get_active_binding("ltx_chain") is None, \
            "builder stages must not substitute graphs at runtime"
    _with_binding("ltx_chain", rec, check)


def test_non_ready_binding_ignored():
    rec = _user_record()

    def check():
        stored = fwf.get_binding("sam_segment")
        stored["status"] = "draft"
        fwf._atomic_write_json(fwf._store_path(), {"sam_segment": stored})
        assert workflow.get_active_binding("sam_segment") is None
    _with_binding("sam_segment", rec, check)


def test_fill_lora_stack_node():
    # CR LoRA Stack layout: 3 slots with switches
    node = {"class_type": "CR LoRA Stack", "inputs": {
        "switch_1": "Off", "lora_name_1": "None", "model_weight_1": 1.0, "clip_weight_1": 1.0,
        "switch_2": "Off", "lora_name_2": "None", "model_weight_2": 1.0, "clip_weight_2": 1.0,
        "switch_3": "On",  "lora_name_3": "old.safetensors", "model_weight_3": 0.5, "clip_weight_3": 0.5,
    }}
    placed = workflow.fill_lora_stack_node(node, [
        {"path": "alice.safetensors", "strength": 0.8},
        {"path": "bob.safetensors", "strength": 1.0},
    ])
    assert placed == 2
    assert node["inputs"]["lora_name_1"] == "alice.safetensors"
    assert node["inputs"]["model_weight_1"] == 0.8
    assert node["inputs"]["switch_1"] == "On"
    assert node["inputs"]["lora_name_2"] == "bob.safetensors"
    assert node["inputs"]["switch_2"] == "On"
    # Unused slot 3 switched OFF (stale lora from the exported workflow cleared)
    assert node["inputs"]["switch_3"] == "Off"


def test_fill_lora_stack_overflow_and_empty():
    node = {"class_type": "CR LoRA Stack", "inputs": {
        "switch_1": "Off", "lora_name_1": "None", "model_weight_1": 1.0,
    }}
    placed = workflow.fill_lora_stack_node(node, [
        {"path": "a.safetensors"}, {"path": "b.safetensors"},
    ])
    assert placed == 1, "only as many as the node has slots"
    assert workflow.fill_lora_stack_node(
        {"class_type": "X", "inputs": {"seed": 1}}, [{"path": "a"}]) == 0, \
        "non-stack node → nothing placed"


def test_lora_stack_binding_routes_through_fill():
    rec = _user_record()
    rec["graph"]["60"] = {"class_type": "CR LoRA Stack", "inputs": {
        "switch_1": "Off", "lora_name_1": "None", "model_weight_1": 1.0,
    }}
    rec["bindings"]["lora_stack"] = [{"node_id": "60", "field": "lora_name_1"}]

    def check():
        graph = workflow.load_workflow("sam_segment")
        workflow.apply_param_map(graph, "sam_segment", {
            "source_image": "up.png",
            "lora_stack": [{"path": "alice.safetensors", "strength": 0.7}],
        })
        assert graph["60"]["inputs"]["lora_name_1"] == "alice.safetensors"
        assert graph["60"]["inputs"]["model_weight_1"] == 0.7
        assert graph["60"]["inputs"]["switch_1"] == "On"
    _with_binding("sam_segment", rec, check)


def test_direct_path_roles_in_image_spec():
    # BW retired (2026-07-04): resolved_prompt/lora_stack are first-class,
    # REQUIRED roles on every image stage; pose_image stays optional.
    spec = fwf.spec_for("image_first_flux")
    keys = [p["key"] for p in spec["params"]]
    assert "resolved_prompt" in keys and "lora_stack" in keys, \
        "direct (BW-free) roles offered on image stages"
    assert len(keys) == len(set(keys)), "no duplicate roles in the spec"
    req = {p["key"] for p in spec["params"] if p["required"]}
    assert "resolved_prompt" in req and "lora_stack" in req, \
        "direct roles are required post BW retirement"
    assert "pose_image" in keys and "pose_image" not in req, \
        "pose_image offered but optional"
    # non-image stages don't get them
    sam = fwf.spec_for("sam_segment")
    assert "resolved_prompt" not in {p["key"] for p in sam["params"]}


def test_new_stages_registered():
    # Phases 4+6: preprocess + vid2vid stages exist in PARAM_MAP and the slot spec
    for stage in ("preprocess_pose", "preprocess_depth", "preprocess_lineart",
                  "preprocess_canny", "vid2vid"):
        assert stage in PARAM_MAP, f"{stage} missing from PARAM_MAP"
        assert fwf.spec_for(stage) is not None, f"{stage} missing from slot spec"
    # And their required roles are injectable (consistency guard covers all,
    # but assert the new ones explicitly)
    assert "source_video" in PARAM_MAP["vid2vid"]
    assert fwf.spec_for("vid2vid")["group"] == "video"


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
