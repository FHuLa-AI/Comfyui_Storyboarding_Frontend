"""
GET /api/comfyui/view – Proxy ComfyUI /view requests to avoid CORS issues.

Streams the response so large images/videos don't buffer in memory, and forwards
HTTP Range requests so <video> seeking/looping fetches partial content (206)
instead of re-downloading the whole clip on every loop — which otherwise saturates
the browser's per-origin connection cap and stalls image/video loading across the UI.
"""
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse, JSONResponse
import httpx

from app.utils import comfyui_from_header

router = APIRouter()

# Response headers worth forwarding from ComfyUI back to the browser. The range/
# length ones are what make partial-content <video> playback work; the rest keep
# filenames + conditional caching sane. content-type is passed as media_type below.
_FORWARD_HEADERS = (
    "content-length",
    "content-range",
    "accept-ranges",
    "content-disposition",
    "last-modified",
    "etag",
)

# Streamed media legitimately has long gaps (ComfyUI busy generating), so no read
# timeout — but keep a connect timeout so a truly-down ComfyUI still fails fast.
_TIMEOUT = httpx.Timeout(connect=15.0, read=None, write=30.0, pool=15.0)


@router.get("/api/comfyui/view")
async def proxy_comfyui_view(request: Request):
    comfyui_url = comfyui_from_header(request).rstrip("/")

    # Forward all query params to ComfyUI
    qs = str(request.url.query)
    target = f"{comfyui_url}/view?{qs}" if qs else f"{comfyui_url}/view"

    # Forward the client's Range header so ComfyUI answers 206 partial content —
    # essential for video seeking/looping (otherwise the whole clip is re-fetched
    # each loop, exhausting the browser's connection pool).
    fwd_headers = {}
    rng = request.headers.get("range")
    if rng:
        fwd_headers["Range"] = rng

    client = httpx.AsyncClient(timeout=_TIMEOUT)
    try:
        resp = await client.send(
            client.build_request("GET", target, headers=fwd_headers),
            stream=True,
        )
    except httpx.HTTPError as e:
        await client.aclose()
        return JSONResponse({"error": f"ComfyUI unreachable: {e}"}, status_code=502)

    content_type = resp.headers.get("content-type", "application/octet-stream")

    # Rebuild the outgoing headers from the forwarded subset + our cache policy, so
    # 206 range responses carry Content-Range/Accept-Ranges/Content-Length through.
    out_headers = {}
    for key in _FORWARD_HEADERS:
        val = resp.headers.get(key)
        if val is not None:
            out_headers[key] = val
    out_headers.setdefault("accept-ranges", "bytes")
    out_headers["Cache-Control"] = "public, max-age=86400"

    async def stream():
        try:
            async for chunk in resp.aiter_bytes(chunk_size=65536):
                yield chunk
        except httpx.HTTPError:
            # Upstream stalled/closed, or the client aborted the (range) request —
            # normal for video seek/loop; don't surface it as a 500 traceback.
            pass
        finally:
            await resp.aclose()
            await client.aclose()

    return StreamingResponse(
        stream(),
        status_code=resp.status_code,   # 206 when partial, else 200
        media_type=content_type,
        headers=out_headers,
    )
