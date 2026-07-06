"""
Per-feature workflow slots — every generation feature (image arches, video
engines, editing, tools) can have a user-imported workflow dropped onto it in
the settings UI. The user binds the feature's required roles (logical params +
output nodes) to nodes in THEIR graph via the visual binder.

Status: STORE + VALIDATE. Bound workflows are persisted and validated against
the feature's role spec; runtime routing (queue/refine/video/edit reading the
binding instead of param_maps.py) is the follow-up step. A bound slot returns
`status: "ready"` so the UI can signal it.

The role spec is GENERATED from PARAM_MAP + STAGE_ROOTS — the single existing
source of truth for what each stage injects — so it can never drift from the
built-in workflows.

Framework-free (no fastapi) so the logic is unit-testable standalone.
"""
import time
from typing import Any, Dict, List, Optional

from app.param_maps import PARAM_MAP
from app.config import STAGE_ROOTS
from app.custom_workflows import _atomic_write_json, load_all as _noop  # noqa: F401 (atomic helper reuse)
import json
import os

# ── Slot metadata: label + which settings section each stage belongs to ──
# Stages not in PARAM_MAP (chain builders) are listed with builder=True: they
# can hold a workflow but only output validation applies (their param injection
# goes through dedicated builders, not apply_param_map).

SLOT_META: Dict[str, Dict[str, Any]] = {
    # Image arches
    "image_first":          {"label": "First pass",  "group": "arch-illustrious"},
    "image_second":         {"label": "Refine pass", "group": "arch-illustrious"},
    "image_third":          {"label": "Upscale pass (all arches)", "group": "arch-illustrious"},
    "image_first_flux":     {"label": "First pass",  "group": "arch-flux"},
    "image_second_flux":    {"label": "Refine pass", "group": "arch-flux"},
    "image_first_anima":    {"label": "First pass",  "group": "arch-anima"},
    "image_second_anima":   {"label": "Refine pass", "group": "arch-anima"},
    "image_first_zimage":   {"label": "First pass",  "group": "arch-z-image"},
    "image_second_zimage":  {"label": "Refine pass", "group": "arch-z-image"},
    "image_first_krea2":    {"label": "First pass",  "group": "arch-krea2"},
    "image_second_krea2":   {"label": "Refine pass", "group": "arch-krea2"},
    # Video
    "video_prompt":         {"label": "Prompt AI",   "group": "ollama"},
    "video_single":         {"label": "Single clip", "group": "video"},
    "video_transition":     {"label": "Transition",  "group": "video"},
    "ltx_chain":            {"label": "LTX chain",   "group": "video", "builder": True},
    "wan_svi_segment":      {"label": "SVI segment", "group": "wan-svi", "builder": True},
    "wan_svi_chain_segment": {"label": "SVI chain segment", "group": "wan-svi", "builder": True},
    "showcase_first":       {"label": "Pass 1 (low-res)", "group": "showcase"},
    "showcase_second":      {"label": "Pass 2 (upscale)", "group": "showcase"},
    # Editing
    "edit_inpaint":         {"label": "Inpaint",     "group": "editing"},
    "edit_instruct":        {"label": "Instruct",    "group": "editing"},
    "edit_camera":          {"label": "Camera",      "group": "editing"},
    "edit_outpaint":        {"label": "Outpaint",    "group": "editing"},
    # Tools
    "sam_segment":          {"label": "SAM segment", "group": "tools"},
    "bg_remove":            {"label": "BG remove",   "group": "tools"},
    "preprocess_pose":      {"label": "Pose extract",    "group": "tools"},
    "preprocess_depth":     {"label": "Depth extract",   "group": "tools"},
    "preprocess_lineart":   {"label": "Lineart extract", "group": "tools"},
    "preprocess_canny":     {"label": "Canny extract",   "group": "tools"},
    "vid2vid":              {"label": "Vid2vid",         "group": "video"},
}

# Roles the routes ALWAYS inject — a bound workflow must map these or the
# feature breaks. Everything else is optional (apply_param_map skips None,
# falling back to the workflow's baked-in values).
# All image stages are direct-path (BranchingWildcard retired 2026-07-04):
# prompt + LoRAs are first-class roles on every arch.
REQUIRED_ROLES: Dict[str, List[str]] = {
    "image_first":         ["seed", "resolved_prompt", "lora_stack", "output_prefix", "save_latent_prefix"],
    "image_first_flux":    ["seed", "resolved_prompt", "lora_stack", "output_prefix", "save_latent_prefix"],
    "image_first_anima":   ["seed", "resolved_prompt", "lora_stack", "output_prefix", "save_latent_prefix"],
    "image_first_zimage":  ["seed", "resolved_prompt", "lora_stack", "output_prefix", "save_latent_prefix"],
    "image_first_krea2":   ["seed", "resolved_prompt", "lora_stack", "output_prefix", "save_latent_prefix"],
    "image_second":        ["seed", "resolved_prompt", "lora_stack", "output_prefix", "latent_filename"],
    "image_second_flux":   ["seed", "resolved_prompt", "lora_stack", "output_prefix", "latent_filename"],
    "image_second_anima":  ["seed", "resolved_prompt", "lora_stack", "output_prefix", "latent_filename"],
    "image_second_zimage": ["seed", "resolved_prompt", "lora_stack", "output_prefix", "latent_filename"],
    "image_second_krea2":  ["seed", "resolved_prompt", "lora_stack", "output_prefix", "latent_filename"],
    "image_third":         ["seed", "resolved_prompt", "lora_stack", "output_prefix", "input_image"],
    "video_prompt":        ["source_image", "keywords"],
    "video_single":        ["seed", "positive_prompt", "start_image"],
    "video_transition":    ["seed", "positive_prompt", "start_image"],
    "edit_inpaint":        ["seed", "source_image", "mask_image"],
    "edit_instruct":       ["seed", "source_image", "edit_instruction"],
    "edit_outpaint":       ["seed", "source_image", "edit_instruction"],
    "edit_camera":         ["seed", "source_image", "camera_prompt"],
    "sam_segment":         ["source_image"],
    "bg_remove":           ["source_image"],
    "preprocess_pose":     ["source_image"],
    "preprocess_depth":    ["source_image"],
    "preprocess_lineart":  ["source_image"],
    "preprocess_canny":    ["source_image"],
    "vid2vid":             ["source_video", "seed", "positive_prompt"],
    "showcase_first":      ["seed", "positive_prompt", "source_image"],
    "showcase_second":     ["seed", "positive_prompt", "source_image", "input_video",
                            "chunk_frames", "chunk_length"],
}


def _store_path() -> str:
    from app.config import DATA_DIR
    return os.path.join(DATA_DIR, "feature_workflows.json")


# ── Spec generation ──────────────────────────────────────────────────

# Extra OPTIONAL roles offered on image stages beyond PARAM_MAP.
# resolved_prompt/lora_stack are now first-class PARAM_MAP roles on every
# image stage (BW retired); they're kept here so stages whose map ever lacks
# them still offer the direct bindings. pose_image stays purely optional.
# Roles already present in the stage's PARAM_MAP are not duplicated.
DIRECT_PATH_ROLES = ["resolved_prompt", "lora_stack", "pose_image"]


def slot_spec() -> List[Dict[str, Any]]:
    """One entry per feature slot, generated from PARAM_MAP + STAGE_ROOTS."""
    spec: List[Dict[str, Any]] = []
    for stage, meta in SLOT_META.items():
        params = []
        pm = PARAM_MAP.get(stage, {})
        required = set(REQUIRED_ROLES.get(stage, []))
        for key, targets in pm.items():
            if not targets:
                continue  # unused in this arch's built-in (e.g. flux negative)
            params.append({
                "key": key,
                "required": key in required,
                # Built-in binding — shown as the "example" in the binder UI
                "builtin": [{"node_id": t[0], "field": t[2]} for t in targets],
            })
        if stage.startswith("image_"):
            emitted = {p["key"] for p in params}
            for key in DIRECT_PATH_ROLES:
                if key in emitted:
                    continue  # first-class PARAM_MAP role — already listed
                params.append({"key": key, "required": False, "builtin": []})
        outputs = [{"root": r} for r in STAGE_ROOTS.get(stage, [])]
        spec.append({
            "stage": stage,
            "label": meta.get("label", stage),
            "group": meta.get("group", "other"),
            "builder": bool(meta.get("builder")),
            "params": params,
            "outputs": outputs,
        })
    return spec


def spec_for(stage: str) -> Optional[Dict[str, Any]]:
    for s in slot_spec():
        if s["stage"] == stage:
            return s
    return None


# ── Validation ───────────────────────────────────────────────────────

def validate_binding(stage: str, record: Dict[str, Any]) -> List[str]:
    """Validate a bound workflow record for *stage*.

    record: { graph, bindings: { param_key: [{node_id, field}, ...] },
              outputs: { root: node_id }, name? }
    Returns list of problems; empty == valid.
    """
    errors: List[str] = []
    spec = spec_for(stage)
    if not spec:
        return [f"unknown feature slot '{stage}'"]

    graph = record.get("graph")
    if not isinstance(graph, dict) or not graph:
        return ["graph is required (export from ComfyUI in API format)"]
    for nid, node in graph.items():
        if not isinstance(node, dict) or "class_type" not in node:
            errors.append(f"graph node '{nid}' is not API-format (missing class_type)")
            return errors

    bindings = record.get("bindings") or {}
    if not isinstance(bindings, dict):
        errors.append("bindings must be an object")
        bindings = {}

    def _check_target(where: str, t: Dict[str, Any]) -> None:
        nid = str(t.get("node_id") or "")
        field = (t.get("field") or "").strip()
        if nid not in graph:
            errors.append(f"{where}: node '{nid}' not found in graph")
            return
        node_inputs = graph[nid].get("inputs") or {}
        if not field:
            errors.append(f"{where}: field is required")
        elif field not in node_inputs:
            errors.append(f"{where}: node {nid} has no input field '{field}'")
        elif isinstance(node_inputs[field], list):
            errors.append(f"{where}: node {nid}.{field} is a link, not a literal value")

    known_keys = {p["key"] for p in spec["params"]}
    for key, targets in bindings.items():
        if key not in known_keys:
            errors.append(f"binding '{key}' is not a role of '{stage}'")
            continue
        if not isinstance(targets, list) or not targets:
            errors.append(f"binding '{key}' must be a non-empty list of targets")
            continue
        for t in targets:
            _check_target(f"binding '{key}'", t)

    # Required roles must be bound (builder slots skip param requirements)
    if not spec["builder"]:
        for p in spec["params"]:
            if p["required"] and not bindings.get(p["key"]):
                errors.append(f"required role '{p['key']}' is not bound")

    # Output roots must map to existing nodes
    outputs = record.get("outputs") or {}
    if not isinstance(outputs, dict):
        errors.append("outputs must be an object { root: node_id }")
        outputs = {}
    for out in spec["outputs"]:
        root = out["root"]
        nid = str(outputs.get(root) or "")
        if not nid:
            errors.append(f"output '{root}' is not assigned to a node")
        elif nid not in graph:
            errors.append(f"output '{root}': node '{nid}' not found in graph")

    return errors


# ── Persistence ──────────────────────────────────────────────────────

def load_store() -> Dict[str, Any]:
    path = _store_path()
    if not os.path.exists(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (json.JSONDecodeError, OSError):
        return {}


def get_binding(stage: str) -> Optional[Dict[str, Any]]:
    return load_store().get(stage)


def save_binding(stage: str, record: Dict[str, Any]) -> Dict[str, Any]:
    """Persist a validated record. Caller must run validate_binding first."""
    store = load_store()
    record["stage"] = stage
    record["status"] = "ready"   # bound + validated; runtime switch is next
    record["updatedAt"] = int(time.time() * 1000)
    if stage not in store:
        record["createdAt"] = record["updatedAt"]
    else:
        record["createdAt"] = store[stage].get("createdAt", record["updatedAt"])
    store[stage] = record
    _atomic_write_json(_store_path(), store)
    return record


def delete_binding(stage: str) -> bool:
    store = load_store()
    if stage not in store:
        return False
    del store[stage]
    _atomic_write_json(_store_path(), store)
    return True


def summaries() -> Dict[str, Any]:
    """Slot state for the settings UI — no graphs (they can be large)."""
    out = {}
    for stage, rec in load_store().items():
        out[stage] = {
            "stage": stage,
            "name": rec.get("name"),
            "status": rec.get("status", "ready"),
            "updatedAt": rec.get("updatedAt"),
            "nodeCount": len(rec.get("graph") or {}),
            "boundRoles": sorted((rec.get("bindings") or {}).keys()),
        }
    return out
