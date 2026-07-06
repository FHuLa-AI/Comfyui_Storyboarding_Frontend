"""
Per-feature workflow slot API.

  GET    /api/feature-workflows/spec      – role spec for every slot
                                            (generated from PARAM_MAP/STAGE_ROOTS)
  GET    /api/feature-workflows           – summaries of bound slots
  GET    /api/feature-workflows/{stage}   – full bound record (incl. graph)
  POST   /api/feature-workflows/{stage}   – validate + store a binding
  DELETE /api/feature-workflows/{stage}   – revert slot to the built-in workflow

POST body: { name?, graph, bindings: { role: [{node_id, field}, ...] },
             outputs: { root: node_id } }

Bound slots are validated and stored with status "ready"; runtime routing
(generation actually using the bound workflow) is the next integration step.
"""
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app import feature_workflows as fwf

router = APIRouter()


@router.get("/api/feature-workflows/spec")
async def api_feature_workflow_spec():
    return {"slots": fwf.slot_spec()}


@router.get("/api/feature-workflows")
async def api_feature_workflows():
    return {"bindings": fwf.summaries()}


@router.get("/api/feature-workflows/{stage}")
async def api_get_feature_workflow(stage: str):
    rec = fwf.get_binding(stage)
    if not rec:
        return JSONResponse({"error": f"No workflow bound to '{stage}'"}, status_code=404)
    return rec


@router.post("/api/feature-workflows/{stage}")
async def api_save_feature_workflow(stage: str, request: Request):
    record = await request.json()
    errors = fwf.validate_binding(stage, record)
    if errors:
        return JSONResponse(
            {"error": "Binding is not valid yet", "details": errors}, status_code=400)
    saved = fwf.save_binding(stage, record)
    # Don't echo the whole graph back
    return {"stage": stage, "status": saved["status"], "name": saved.get("name"),
            "updatedAt": saved["updatedAt"]}


@router.delete("/api/feature-workflows/{stage}")
async def api_delete_feature_workflow(stage: str):
    if not fwf.delete_binding(stage):
        return JSONResponse({"error": f"No workflow bound to '{stage}'"}, status_code=404)
    return {"stage": stage, "status": "default"}
