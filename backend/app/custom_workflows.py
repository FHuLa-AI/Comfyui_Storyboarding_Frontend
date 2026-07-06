"""
Custom (user-imported) ComfyUI workflows — "app mode" style bindings.

Users export any workflow from ComfyUI in API format, import it in the
StoryBoard settings, and declare bindings:

  inputs:  named parameters (text / number / seed / boolean / image / video)
           mapped to a (node_id, field) in the graph — like ComfyUI app mode
           exposing selected widget inputs as a form.
  outputs: nodes whose results should be collected (image / video / text).

Definition schema (stored in data/custom_workflows.json):
  {
    "id": "cwf_<hex>",
    "name": "Pose extractor",
    "description": "...",
    "category": "preprocess",          # image|video|edit|preprocess|other
    "graph": { "<nodeId>": { "class_type": ..., "inputs": {...},
                              "_meta": {"title": ...} }, ... },
    "inputs":  [ { "key": "source_image", "label": "Source image",
                   "type": "image", "node_id": "1", "field": "image",
                   "default": null }, ... ],
    "outputs": [ { "node_id": "9", "kind": "image" }, ... ],
    "createdAt": <ms>, "updatedAt": <ms>
  }

This module is deliberately framework-free (no fastapi imports) so the
binding/validation/extraction logic is unit-testable standalone.
"""
import copy
import json
import os
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

INPUT_TYPES = {"text", "number", "seed", "boolean", "image", "video"}
OUTPUT_KINDS = {"image", "video", "text"}

# rgthree Seed nodes cap at 2^50; stay comfortably below.
_SEED_MAX = 2 ** 50 - 1


# ── Validation ───────────────────────────────────────────────────────

def validate_definition(defn: Dict[str, Any]) -> List[str]:
    """Return a list of human-readable problems; empty list == valid."""
    errors: List[str] = []

    if not isinstance(defn, dict):
        return ["definition must be a JSON object"]

    name = (defn.get("name") or "").strip() if isinstance(defn.get("name"), str) else ""
    if not name:
        errors.append("name is required")

    graph = defn.get("graph")
    if not isinstance(graph, dict) or not graph:
        errors.append("graph is required (export your workflow from ComfyUI in API format)")
        return errors  # everything below needs the graph

    for nid, node in graph.items():
        if not isinstance(node, dict) or "class_type" not in node:
            errors.append(f"graph node '{nid}' is not a valid API-format node "
                          "(missing class_type — did you export in API format?)")
        elif not isinstance(node.get("inputs"), dict):
            errors.append(f"graph node '{nid}' has no inputs object")

    inputs = defn.get("inputs") or []
    if not isinstance(inputs, list):
        errors.append("inputs must be a list")
        inputs = []
    seen_keys = set()
    for i, binding in enumerate(inputs):
        where = f"inputs[{i}]"
        if not isinstance(binding, dict):
            errors.append(f"{where} must be an object")
            continue
        key = (binding.get("key") or "").strip()
        if not key:
            errors.append(f"{where}: key is required")
        elif key in seen_keys:
            errors.append(f"{where}: duplicate key '{key}'")
        seen_keys.add(key)
        btype = binding.get("type")
        if btype not in INPUT_TYPES:
            errors.append(f"{where} ('{key}'): type must be one of {sorted(INPUT_TYPES)}")
        nid = str(binding.get("node_id") or "")
        if nid not in graph:
            errors.append(f"{where} ('{key}'): node_id '{nid}' not found in graph")
        else:
            field = (binding.get("field") or "").strip()
            if not field:
                errors.append(f"{where} ('{key}'): field is required")
            elif field not in (graph[nid].get("inputs") or {}):
                errors.append(f"{where} ('{key}'): node {nid} has no input field "
                              f"'{field}' (fields: {sorted((graph[nid].get('inputs') or {}).keys())})")

    outputs = defn.get("outputs") or []
    if not isinstance(outputs, list) or not outputs:
        errors.append("at least one output node is required")
        outputs = []
    for i, out in enumerate(outputs):
        where = f"outputs[{i}]"
        if not isinstance(out, dict):
            errors.append(f"{where} must be an object")
            continue
        if out.get("kind") not in OUTPUT_KINDS:
            errors.append(f"{where}: kind must be one of {sorted(OUTPUT_KINDS)}")
        nid = str(out.get("node_id") or "")
        if nid not in graph:
            errors.append(f"{where}: node_id '{nid}' not found in graph")

    return errors


# ── Binding application ──────────────────────────────────────────────

def _resolve_seed(value: Any) -> int:
    """Resolve a seed value: -1 (or invalid) → fresh random seed.

    Seeds are ALWAYS resolved explicitly per call — the actual seed used is
    returned to the caller so results are reproducible.
    """
    try:
        seed = int(value)
    except (TypeError, ValueError):
        seed = -1
    if seed < 0:
        seed = int.from_bytes(os.urandom(6), "big") % _SEED_MAX
    return seed


def _coerce(btype: str, value: Any) -> Any:
    if btype == "number":
        try:
            f = float(value)
            return int(f) if f.is_integer() else f
        except (TypeError, ValueError):
            return None
    if btype == "boolean":
        if isinstance(value, str):
            return value.strip().lower() in ("1", "true", "yes", "on")
        return bool(value)
    if btype == "seed":
        return _resolve_seed(value)
    return value


def apply_bindings(
    defn: Dict[str, Any], values: Dict[str, Any]
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Return (patched graph copy, resolved values actually injected).

    *values* maps binding keys to user-supplied values. image/video values
    must already be ComfyUI input filenames (the route uploads them first).
    Missing values fall back to the binding default; seed inputs are always
    resolved (never sent as -1).
    """
    graph = copy.deepcopy(defn.get("graph") or {})
    resolved: Dict[str, Any] = {}

    for binding in defn.get("inputs") or []:
        key = binding.get("key")
        btype = binding.get("type")
        value = values.get(key, binding.get("default"))
        if value is None and btype != "seed":
            continue  # leave the workflow's baked-in value untouched
        value = _coerce(btype, value)
        if value is None:
            continue
        nid, field = str(binding.get("node_id")), binding.get("field")
        node = graph.get(nid)
        if not node or "inputs" not in node:
            continue
        node["inputs"][field] = value
        resolved[key] = value

    return graph, resolved


def seed_node_ids(defn: Dict[str, Any]) -> List[str]:
    """Node IDs of seed-type inputs (frontend uses these to read back the
    actual executed seed from history)."""
    return [str(b.get("node_id")) for b in (defn.get("inputs") or [])
            if b.get("type") == "seed"]


# ── Output extraction ────────────────────────────────────────────────

def extract_outputs(
    history_outputs: Dict[str, Any], output_bindings: List[Dict[str, Any]]
) -> Dict[str, List[str]]:
    """Collect declared outputs from a ComfyUI history 'outputs' dict.

    Returns { images: [/view urls], videos: [/view urls], texts: [str] }.
    Handles SaveImage ('images'), VHS_VideoCombine ('gifs'), SaveVideo
    ('videos'/'images'), and ShowText-style ('text'/'string') outputs.
    """
    result: Dict[str, List[str]] = {"images": [], "videos": [], "texts": []}

    def _view_url(entry: Dict[str, Any]) -> Optional[str]:
        fn = entry.get("filename")
        if not fn:
            return None
        sub = entry.get("subfolder", "")
        typ = entry.get("type", "output")
        return f"/view?filename={fn}&subfolder={sub}&type={typ}"

    for out in output_bindings or []:
        nid = str(out.get("node_id"))
        kind = out.get("kind")
        node_out = history_outputs.get(nid) or {}

        if kind == "image":
            for im in node_out.get("images", []):
                url = _view_url(im)
                if url:
                    result["images"].append(url)
        elif kind == "video":
            for vid_key in ("gifs", "videos", "images"):
                for vid in node_out.get(vid_key, []):
                    url = _view_url(vid)
                    if url:
                        result["videos"].append(url)
                if node_out.get(vid_key):
                    break
        elif kind == "text":
            for text_key in ("text", "string"):
                val = node_out.get(text_key)
                if isinstance(val, list):
                    result["texts"].extend(str(v) for v in val)
                elif isinstance(val, str):
                    result["texts"].append(val)

    return result


# ── Persistence (atomic JSON file) ───────────────────────────────────

def _now_ms() -> int:
    return int(time.time() * 1000)


def _atomic_write_json(path: str, data: Any) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = f"{path}.tmp.{os.getpid()}"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    os.replace(tmp, path)


def load_all(store_path: str) -> List[Dict[str, Any]]:
    if not os.path.exists(store_path):
        return []
    try:
        with open(store_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except (json.JSONDecodeError, OSError):
        return []


def get_by_id(store_path: str, wf_id: str) -> Optional[Dict[str, Any]]:
    for wf in load_all(store_path):
        if wf.get("id") == wf_id:
            return wf
    return None


def upsert(store_path: str, defn: Dict[str, Any]) -> Dict[str, Any]:
    """Create (no/unknown id) or replace (existing id) a definition.
    Caller must validate first."""
    workflows = load_all(store_path)
    wf_id = defn.get("id")
    now = _now_ms()

    existing_idx = next(
        (i for i, w in enumerate(workflows) if wf_id and w.get("id") == wf_id), None)

    if existing_idx is None:
        defn["id"] = wf_id or f"cwf_{uuid.uuid4().hex[:12]}"
        defn["createdAt"] = defn.get("createdAt") or now
        defn["updatedAt"] = now
        workflows.append(defn)
    else:
        defn["createdAt"] = workflows[existing_idx].get("createdAt", now)
        defn["updatedAt"] = now
        workflows[existing_idx] = defn

    _atomic_write_json(store_path, workflows)
    return defn


def delete(store_path: str, wf_id: str) -> bool:
    workflows = load_all(store_path)
    remaining = [w for w in workflows if w.get("id") != wf_id]
    if len(remaining) == len(workflows):
        return False
    _atomic_write_json(store_path, remaining)
    return True


# ── Bundled templates ────────────────────────────────────────────────

def list_templates(templates_dir: str) -> List[Dict[str, Any]]:
    """Load bundled importable definitions (workflows/templates/*.sbwf.json)."""
    templates: List[Dict[str, Any]] = []
    if not os.path.isdir(templates_dir):
        return templates
    for fname in sorted(os.listdir(templates_dir)):
        if not fname.endswith(".sbwf.json"):
            continue
        try:
            with open(os.path.join(templates_dir, fname), "r", encoding="utf-8") as f:
                defn = json.load(f)
            defn["_template_file"] = fname
            templates.append(defn)
        except (json.JSONDecodeError, OSError):
            continue
    return templates
