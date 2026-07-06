"""
Media service API (phase 2 — foundation for the timeline editor).

  POST /api/media/probe          { video_url } → { fps, frames, duration, width, height }
  GET  /api/media/frame          ?video_url=&frame=N (or &seconds=S) → PNG
  POST /api/media/concat         { video_urls: [...] } → { url } (served export)
  GET  /api/media/exports/{name} → exported file

video_url accepts ComfyUI /view URLs or full http URLs. Downloads are cached
per-file in data/media_cache so repeated probes/frames don't refetch.
"""
import os
import re
import uuid
import hashlib
import httpx
from fastapi import APIRouter, Request, Query
from fastapi.responses import JSONResponse, FileResponse

from app import media
from app.config import DATA_DIR
from app.utils import comfyui_from_header

router = APIRouter()

CACHE_DIR = os.path.join(DATA_DIR, "media_cache")
EXPORTS_DIR = os.path.join(DATA_DIR, "exports")

_SAFE_NAME = re.compile(r"^[A-Za-z0-9._-]+$")


def _resolve_url(comfyui_url: str, video_url: str) -> str:
    if video_url.startswith("/view"):
        return f"{comfyui_url}{video_url}"
    if video_url.startswith("http"):
        return video_url
    raise ValueError("video_url must be a /view path or http URL")


# Keep the media cache bounded (Fredrik ran out of disk 2026-07-03) —
# oldest-accessed files are evicted once the cache passes this size.
CACHE_CAP_BYTES = 2 * 1024 ** 3  # 2 GB


def _prune_cache() -> None:
    try:
        entries = []
        total = 0
        for name in os.listdir(CACHE_DIR):
            p = os.path.join(CACHE_DIR, name)
            if not os.path.isfile(p):
                continue
            st = os.stat(p)
            entries.append((st.st_atime, st.st_size, p))
            total += st.st_size
        if total <= CACHE_CAP_BYTES:
            return
        entries.sort()  # oldest access first
        for _, size, p in entries:
            try:
                os.remove(p)
                total -= size
            except OSError:
                pass
            if total <= CACHE_CAP_BYTES:
                break
    except OSError:
        pass


async def _download_cached(client: httpx.AsyncClient, url: str) -> str:
    os.makedirs(CACHE_DIR, exist_ok=True)
    ext = ".mp4"
    for cand in (".webm", ".mov", ".gif", ".mp4"):
        if cand in url.lower():
            ext = cand
            break
    name = hashlib.sha1(url.encode("utf-8")).hexdigest()[:20] + ext
    path = os.path.join(CACHE_DIR, name)
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return path
    r = await client.get(url, timeout=600)
    r.raise_for_status()
    tmp = f"{path}.tmp.{os.getpid()}"
    with open(tmp, "wb") as f:
        f.write(r.content)
    os.replace(tmp, path)
    _prune_cache()
    return path


@router.post("/api/media/probe")
async def api_media_probe(request: Request):
    body = await request.json()
    video_url = body.get("video_url")
    if not video_url:
        return JSONResponse({"error": "video_url is required"}, status_code=400)
    comfyui_url = comfyui_from_header(request)
    try:
        async with httpx.AsyncClient() as client:
            path = await _download_cached(client, _resolve_url(comfyui_url, video_url))
        info = media.probe_file(path)
    except RuntimeError as e:
        return JSONResponse({"error": str(e)}, status_code=501)
    except Exception as e:
        return JSONResponse({"error": f"probe failed: {e}"}, status_code=500)
    info["video_url"] = video_url
    return info


@router.get("/api/media/frame")
async def api_media_frame(request: Request,
                          video_url: str = Query(...),
                          frame: int = Query(None),
                          seconds: float = Query(None)):
    comfyui_url = comfyui_from_header(request)
    try:
        async with httpx.AsyncClient() as client:
            path = await _download_cached(client, _resolve_url(comfyui_url, video_url))
        if seconds is None:
            if frame is None:
                return JSONResponse({"error": "frame or seconds is required"}, status_code=400)
            info = media.probe_file(path)
            fps = info.get("fps") or 16
            seconds = media.frame_to_seconds(frame, fps)
        out = os.path.join(CACHE_DIR, f"frame_{hashlib.sha1((path + str(seconds)).encode()).hexdigest()[:16]}.png")
        if not (os.path.exists(out) and os.path.getsize(out) > 0):
            media.extract_frame(path, seconds, out)
    except RuntimeError as e:
        return JSONResponse({"error": str(e)}, status_code=501)
    except Exception as e:
        return JSONResponse({"error": f"frame extraction failed: {e}"}, status_code=500)
    return FileResponse(out, media_type="image/png")


@router.post("/api/media/concat")
async def api_media_concat(request: Request):
    body = await request.json()
    urls = body.get("video_urls") or []
    if not isinstance(urls, list) or len(urls) < 1:
        return JSONResponse({"error": "video_urls (non-empty list) is required"}, status_code=400)
    comfyui_url = comfyui_from_header(request)
    try:
        os.makedirs(EXPORTS_DIR, exist_ok=True)
        async with httpx.AsyncClient() as client:
            paths = []
            for u in urls:
                paths.append(await _download_cached(client, _resolve_url(comfyui_url, u)))
        out_name = f"export_{uuid.uuid4().hex[:10]}.mp4"
        out_path = os.path.join(EXPORTS_DIR, out_name)
        media.concat_videos(paths, out_path, CACHE_DIR)
    except RuntimeError as e:
        return JSONResponse({"error": str(e)}, status_code=501)
    except Exception as e:
        return JSONResponse({"error": f"concat failed: {e}"}, status_code=500)
    info = {}
    try:
        info = media.probe_file(out_path)
    except Exception:
        pass
    return {"url": f"/api/media/exports/{out_name}", "name": out_name,
            "clips": len(urls), **{k: v for k, v in info.items() if v is not None}}


@router.get("/api/media/exports/{name}")
async def api_media_export_file(name: str):
    if not _SAFE_NAME.match(name):
        return JSONResponse({"error": "invalid name"}, status_code=400)
    path = os.path.join(EXPORTS_DIR, name)
    if not os.path.exists(path):
        return JSONResponse({"error": "not found"}, status_code=404)
    return FileResponse(path, media_type="video/mp4")
