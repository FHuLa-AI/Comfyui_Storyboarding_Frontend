"""
GET /api/comfyui/thumb – Serve low-resolution thumbnails for entity picker cards.

Fetches the full image from ComfyUI, resizes it to fit within a small bounding
box, and returns a JPEG.  Results are cached in an LRU dict so repeated loads
are instant.
"""
from __future__ import annotations

import io
from collections import OrderedDict
from fastapi import APIRouter, Request
from fastapi.responses import Response, JSONResponse
import httpx
from PIL import Image

from app.utils import comfyui_from_header

router = APIRouter()

# Simple LRU cache – keeps at most MAX_ENTRIES thumbnails in memory.
MAX_ENTRIES = 512
_cache: OrderedDict[str, bytes] = OrderedDict()

THUMB_SIZE = 200       # max dimension (px)
JPEG_QUALITY = 60      # JPEG quality (lower = smaller)


def _make_thumb(raw_bytes: bytes) -> bytes:
    """Resize raw image bytes to a small JPEG thumbnail."""
    img = Image.open(io.BytesIO(raw_bytes))
    img.thumbnail((THUMB_SIZE, THUMB_SIZE), Image.LANCZOS)
    if img.mode in ("RGBA", "P"):
        img = img.convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=JPEG_QUALITY, optimize=True)
    return buf.getvalue()


@router.get("/api/comfyui/thumb")
async def proxy_comfyui_thumb(request: Request):
    comfyui_url = comfyui_from_header(request).rstrip("/")

    qs = str(request.url.query)
    cache_key = qs            # query string is a stable identifier for a ComfyUI image

    # Serve from cache
    if cache_key in _cache:
        _cache.move_to_end(cache_key)
        return Response(
            content=_cache[cache_key],
            media_type="image/jpeg",
            headers={"Cache-Control": "public, max-age=604800"},
        )

    # Fetch full image from ComfyUI
    target = f"{comfyui_url}/view?{qs}" if qs else f"{comfyui_url}/view"
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.get(target)
            resp.raise_for_status()
    except httpx.HTTPError as e:
        return JSONResponse({"error": f"ComfyUI unreachable: {e}"}, status_code=502)

    # Resize
    try:
        thumb_bytes = _make_thumb(resp.content)
    except Exception as e:
        return JSONResponse({"error": f"Thumbnail generation failed: {e}"}, status_code=500)

    # Store in cache
    _cache[cache_key] = thumb_bytes
    if len(_cache) > MAX_ENTRIES:
        _cache.popitem(last=False)

    return Response(
        content=thumb_bytes,
        media_type="image/jpeg",
        headers={"Cache-Control": "public, max-age=604800"},
    )
