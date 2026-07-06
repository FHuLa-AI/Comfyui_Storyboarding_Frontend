"""
Custom workflow import system — REST API.

  GET    /api/custom-workflows              – list saved definitions
  GET    /api/custom-workflows/templates    – list bundled importable templates
  GET    /api/custom-workflows/{wf_id}      – fetch one definition
  POST   /api/custom-workflows              – create/update a definition
  DELETE /api/custom-workflows/{wf_id}      – delete a definition
  POST   /api/custom-workflows/{wf_id}/run  – patch bindings + queue in ComfyUI

Run body: { "values": { "<input key>": <value>, ... } }
  - text/number/boolean/seed values are injected directly (seed -1 is resolved
    to a real random seed; the resolved value is returned).
  - image/video values may be data URLs, /view URLs, http URLs, or existing
    ComfyUI input filenames; they are uploaded to ComfyUI first.

Returns { prompt_id, client_id, outputs, seed_nodes, resolved } — the frontend
tracks progress via the shared jobs system like any other generation.
"""
import uuid
import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app import custom_workflows as cwf
from app.config import CUSTOM_WORKFLOWS_FILE, CUSTOM_WORKFLOW_TEMPLATES_DIR
from app.comfy_client import queue_prompt
from app.utils import comfyui_from_header, client_id_from_header, preview_method_from_header

router = APIRouter()


async def _upload_media_flexible(client: httpx.AsyncClient, comfyui_url: str,
                                 media_input: str, prefix: str,
                                 is_video: bool = False) -> str:
    """Upload media from a data URL, /view URL, http URL, or pass through an
    existing ComfyUI input filename. Returns the input filename."""
    import base64

    def _ext_from(header_or_url: str, default: str) -> str:
        for ext in (".mp4", ".webm", ".mov", ".png", ".jpg", ".jpeg", ".webp"):
            if ext in header_or_url.lower():
                return ".jpg" if ext == ".jpeg" else ext
        return default

    default_ext = ".mp4" if is_video else ".png"

    if media_input.startswith("data:"):
        header, b64 = media_input.split(",", 1)
        raw = base64.b64decode(b64)
        ext = _ext_from(header, default_ext)
        filename = f"{prefix}_{uuid.uuid4().hex[:8]}{ext}"
        files = {"image": (filename, raw, header.split(";")[0][5:] or "application/octet-stream")}
        up = await client.post(f"{comfyui_url}/upload/image",
                               files=files, data={"overwrite": "true"}, timeout=300)
        up.raise_for_status()
        return up.json().get("name", filename)

    if media_input.startswith("/view"):
        dl_url = f"{comfyui_url}{media_input}"
    elif media_input.startswith("http"):
        dl_url = media_input
    else:
        return media_input  # already an input filename

    dl = await client.get(dl_url, timeout=300)
    dl.raise_for_status()
    content_type = dl.headers.get("content-type", "application/octet-stream")
    ext = _ext_from(content_type + " " + dl_url, default_ext)
    filename = f"{prefix}_{uuid.uuid4().hex[:8]}{ext}"
    files = {"image": (filename, dl.content, content_type)}
    up = await client.post(f"{comfyui_url}/upload/image",
                           files=files, data={"overwrite": "true"}, timeout=300)
    up.raise_for_status()
    return up.json().get("name", filename)


# ── CRUD ─────────────────────────────────────────────────────────────

@router.get("/api/custom-workflows")
async def api_list_custom_workflows():
    return {"workflows": cwf.load_all(CUSTOM_WORKFLOWS_FILE)}


@router.get("/api/custom-workflows/templates")
async def api_list_templates():
    return {"templates": cwf.list_templates(CUSTOM_WORKFLOW_TEMPLATES_DIR)}


@router.get("/api/custom-workflows/{wf_id}")
async def api_get_custom_workflow(wf_id: str):
    wf = cwf.get_by_id(CUSTOM_WORKFLOWS_FILE, wf_id)
    if not wf:
        return JSONResponse({"error": f"Workflow '{wf_id}' not found"}, status_code=404)
    return wf


@router.post("/api/custom-workflows")
async def api_save_custom_workflow(request: Request):
    defn = await request.json()
    errors = cwf.validate_definition(defn)
    if errors:
        return JSONResponse({"error": "Invalid workflow definition", "details": errors},
                            status_code=400)
    saved = cwf.upsert(CUSTOM_WORKFLOWS_FILE, defn)
    return saved


@router.delete("/api/custom-workflows/{wf_id}")
async def api_delete_custom_workflow(wf_id: str):
    if not cwf.delete(CUSTOM_WORKFLOWS_FILE, wf_id):
        return JSONResponse({"error": f"Workflow '{wf_id}' not found"}, status_code=404)
    return {"deleted": wf_id}


# ── Run ──────────────────────────────────────────────────────────────

@router.post("/api/custom-workflows/{wf_id}/run")
async def api_run_custom_workflow(request: Request, wf_id: str):
    body = await request.json()
    values = body.get("values") or {}

    defn = cwf.get_by_id(CUSTOM_WORKFLOWS_FILE, wf_id)
    if not defn:
        return JSONResponse({"error": f"Workflow '{wf_id}' not found"}, status_code=404)

    comfyui_url = comfyui_from_header(request)
    shared_client_id = client_id_from_header(request)
    preview_method = preview_method_from_header(request)

    async with httpx.AsyncClient() as client:
        # Upload media inputs first, replacing values with input filenames
        for binding in defn.get("inputs") or []:
            btype = binding.get("type")
            key = binding.get("key")
            if btype not in ("image", "video"):
                continue
            val = values.get(key)
            if not val or not isinstance(val, str):
                continue
            try:
                values[key] = await _upload_media_flexible(
                    client, comfyui_url, val,
                    prefix=f"SB_cwf_{btype}", is_video=(btype == "video"))
            except Exception as e:
                return JSONResponse(
                    {"error": f"Failed to upload {btype} for '{key}': {e}"},
                    status_code=500)

        graph, resolved = cwf.apply_bindings(defn, values)

        try:
            qr = await queue_prompt(client, comfyui_url, graph,
                                    client_id=shared_client_id,
                                    preview_method=preview_method)
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI error: {e}"}, status_code=502)

    return {
        "stage": "custom",
        "workflow_id": wf_id,
        "workflow_name": defn.get("name"),
        "prompt_id": qr["prompt_id"],
        "client_id": qr["client_id"],
        "outputs": defn.get("outputs") or [],
        "seed_nodes": cwf.seed_node_ids(defn),
        "resolved": resolved,
    }
