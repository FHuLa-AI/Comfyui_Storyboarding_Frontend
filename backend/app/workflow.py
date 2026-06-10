"""
Workflow loading and parameter-injection helpers.
"""
import json
import os
from typing import Any, Dict

from app.config import WORKFLOW_FILES
from app.param_maps import PARAM_MAP
from app.models import StageParams


def load_workflow(stage: str) -> Dict[str, Any]:
    """Load a ComfyUI workflow JSON by stage name."""
    path = WORKFLOW_FILES.get(stage)
    if not path:
        raise ValueError(f"No workflow configured for stage '{stage}'")
    if not os.path.exists(path):
        raise FileNotFoundError(path)
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def apply_param_map(graph: Dict[str, Any], stage: str, p) -> None:
    """Walk the parameter map for *stage* and inject values from *p* into *graph*.

    *p* can be a Pydantic model (StageParams, EditParams, etc.) or a plain dict.
    """
    mapping = PARAM_MAP.get(stage, {})
    for key, targets in mapping.items():
        if isinstance(p, dict):
            val = p.get(key)
        else:
            val = getattr(p, key, None)
        if val is None:
            continue
        for nid, section, field in targets:
            node = graph.get(nid)
            if not node:
                continue
            if section not in node:
                continue
            node[section][field] = val
