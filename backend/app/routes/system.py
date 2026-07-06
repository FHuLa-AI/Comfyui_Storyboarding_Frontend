"""
GET /api/system-ping – health-check against ComfyUI.
GET /api/view        – proxy to ComfyUI /view (serves images without CORS issues).
"""
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
import httpx

from app.utils import comfyui_from_header

router = APIRouter()


@router.get("/api/health")
async def api_health():
    """Simple liveness check — confirms the backend is running (no ComfyUI needed)."""
    return {"status": "ok"}


@router.get("/api/system-ping")
async def api_system_ping(request: Request):
    """Health-check against ComfyUI.

    Uses /system_stats — the endpoint ComfyUI actually serves. (This route
    previously hit /system, which doesn't exist, so the ping ALWAYS failed
    with 502 even when ComfyUI was fine.)
    """
    comfyui_url = comfyui_from_header(request)

    async with httpx.AsyncClient() as client:
        try:
            r = await client.get(f"{comfyui_url}/system_stats", timeout=10)
            r.raise_for_status()
            stats = r.json()
            system = stats.get("system", {})
            devices = stats.get("devices", [])
            dev = devices[0] if devices else {}
            return {
                "ok": True,
                "comfyui_version": system.get("comfyui_version"),
                "os": system.get("os"),
                "device": dev.get("name"),
                "vram_total": dev.get("vram_total"),
                "vram_free": dev.get("vram_free"),
            }
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"HTTP error talking to ComfyUI: {e}"}, status_code=502)
        except Exception as e:
            return JSONResponse({"error": f"Failed to reach ComfyUI: {e}"}, status_code=500)


@router.get("/api/view")
async def api_view_proxy(request: Request):
    """
    Proxy to ComfyUI /view so the browser can load images without CORS issues.
    Passes all query params (filename, subfolder, type) straight through.
    Accepts ComfyUI URL from x-comfyui-url header or ?x-comfyui-url= query param
    (needed for <img> tags which can't send custom headers).
    """
    params = dict(request.query_params)
    # Extract comfyui URL from query param (for img tags), falling back to header
    comfyui_url = params.pop("x-comfyui-url", None) or comfyui_from_header(request)

    async with httpx.AsyncClient() as client:
        try:
            r = await client.get(f"{comfyui_url}/view", params=params, timeout=60)
            r.raise_for_status()
            content_type = r.headers.get("content-type", "image/png")
            return Response(
                content=r.content,
                media_type=content_type,
                headers={"Cache-Control": "public, max-age=3600"},
            )
        except httpx.HTTPError as e:
            return JSONResponse({"error": f"ComfyUI view error: {e}"}, status_code=502)
        except Exception as e:
            return JSONResponse({"error": f"Failed to proxy view: {e}"}, status_code=500)
