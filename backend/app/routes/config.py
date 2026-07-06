"""
GET /api/config – return stage defaults (width, height, etc.)
"""
from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse

from app.config import WORKFLOW_FILES, DEFAULTS
from app.workflow import load_workflow

router = APIRouter()


@router.get("/api/config")
async def api_config(stage: str = Query("image_first")):
    if stage not in WORKFLOW_FILES:
        return JSONResponse({"error": f"Unknown stage '{stage}'"}, status_code=400)

    try:
        graph = load_workflow(stage)
    except FileNotFoundError as e:
        return JSONResponse({"error": f"Workflow not found: {e}"}, status_code=500)
    except Exception as e:
        return JSONResponse({"error": f"Failed to load workflow: {e}"}, status_code=500)

    width = DEFAULTS["width"]
    height = DEFAULTS["height"]

    node_99 = graph.get("99")
    if isinstance(node_99, dict):
        ins = node_99.get("inputs", {})
        width = int(ins.get("value1", width))
        height = int(ins.get("value2", height))

    return {"stage": stage, "width": width, "height": height}
