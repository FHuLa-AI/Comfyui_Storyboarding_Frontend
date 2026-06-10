"""
GET /api/comfyui/view – Proxy ComfyUI /view requests to avoid CORS issues.
Streams the response so large images/videos don't buffer in memory.
"""
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse, JSONResponse
import httpx

from app.utils import comfyui_from_header

router = APIRouter()


@router.get("/api/comfyui/view")
async def proxy_comfyui_view(request: Request):
    comfyui_url = comfyui_from_header(request).rstrip("/")

    # Forward all query params to ComfyUI
    qs = str(request.url.query)
    target = f"{comfyui_url}/view?{qs}" if qs else f"{comfyui_url}/view"

    try:
        client = httpx.AsyncClient(timeout=60.0)
        resp = await client.send(
            client.build_request("GET", target),
            stream=True,
        )
    except httpx.HTTPError as e:
        return JSONResponse({"error": f"ComfyUI unreachable: {e}"}, status_code=502)

    content_type = resp.headers.get("content-type", "application/octet-stream")

    async def stream():
        try:
            async for chunk in resp.aiter_bytes(chunk_size=65536):
                yield chunk
        finally:
            await resp.aclose()
            await client.aclose()

    return StreamingResponse(
        stream(),
        status_code=resp.status_code,
        media_type=content_type,
        headers={
            "Cache-Control": "public, max-age=86400",
        },
    )
