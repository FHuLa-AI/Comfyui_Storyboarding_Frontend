"""
Media service (phase 2) — video metadata, frame extraction, and concat.

Portable by design (public-release rule): uses whichever ffmpeg is available —
system PATH first, then the imageio-ffmpeg bundled binary if installed. No GPU,
no hard dependency; endpoints degrade with a clear message when ffmpeg is
missing.

Pure helpers (parsing, list building) are framework-free and unit-tested;
subprocess/IO lives at the bottom.
"""
import os
import re
import shutil
import subprocess
import uuid
from typing import Any, Dict, List, Optional


# ── Pure: ffmpeg -i output parsing ───────────────────────────────────

_DURATION_RE = re.compile(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)")
_FPS_RE = re.compile(r"(\d+(?:\.\d+)?)\s*fps")
_TBR_RE = re.compile(r"(\d+(?:\.\d+)?)\s*tbr")
_DIMS_RE = re.compile(r",\s*(\d{2,5})x(\d{2,5})[\s,\[]")


def parse_ffmpeg_info(stderr_text: str) -> Dict[str, Any]:
    """Parse `ffmpeg -i <file>` stderr into { duration, fps, frames, width,
    height }. Frame count is derived (round(duration * fps)) — exact enough
    for timeline math on generated clips."""
    info: Dict[str, Any] = {
        "duration": None, "fps": None, "frames": None,
        "width": None, "height": None,
    }

    m = _DURATION_RE.search(stderr_text)
    if m:
        h, mnt, s = int(m.group(1)), int(m.group(2)), float(m.group(3))
        info["duration"] = round(h * 3600 + mnt * 60 + s, 3)

    m = _FPS_RE.search(stderr_text) or _TBR_RE.search(stderr_text)
    if m:
        fps = float(m.group(1))
        info["fps"] = int(fps) if fps.is_integer() else fps

    m = _DIMS_RE.search(stderr_text)
    if m:
        info["width"] = int(m.group(1))
        info["height"] = int(m.group(2))

    if info["duration"] is not None and info["fps"]:
        info["frames"] = int(round(info["duration"] * info["fps"]))

    return info


def build_concat_list(paths: List[str]) -> str:
    """Content of the ffmpeg concat-demuxer list file. Quotes are escaped
    per ffmpeg's rules (' → '\\'')."""
    lines = []
    for p in paths:
        escaped = p.replace("'", "'\\''")
        lines.append(f"file '{escaped}'")
    return "\n".join(lines) + "\n"


def frame_to_seconds(frame: int, fps: float) -> float:
    """Timestamp of a frame index at the given fps (frame 0 = t 0)."""
    if not fps or fps <= 0:
        raise ValueError("fps must be positive")
    return max(0.0, frame / float(fps))


# ── ffmpeg discovery ─────────────────────────────────────────────────

_ffmpeg_cache: Optional[str] = None


def ffmpeg_exe() -> Optional[str]:
    """System ffmpeg, or imageio-ffmpeg's bundled binary, or None."""
    global _ffmpeg_cache
    if _ffmpeg_cache:
        return _ffmpeg_cache
    exe = shutil.which("ffmpeg")
    if not exe:
        try:
            import imageio_ffmpeg
            exe = imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:
            exe = None
    _ffmpeg_cache = exe
    return exe


# ── Subprocess wrappers ──────────────────────────────────────────────

def probe_file(path: str) -> Dict[str, Any]:
    """Run `ffmpeg -i` on *path* and parse the stream info."""
    exe = ffmpeg_exe()
    if not exe:
        raise RuntimeError(
            "ffmpeg not found. Install ffmpeg (or `pip install imageio-ffmpeg`) "
            "to enable video metadata, frame extraction and export.")
    # ffmpeg -i with no output exits 1 by design; stderr carries the info.
    proc = subprocess.run([exe, "-hide_banner", "-i", path],
                          capture_output=True, text=True, timeout=60)
    return parse_ffmpeg_info(proc.stderr or "")


def extract_frame(path: str, seconds: float, out_path: str) -> str:
    exe = ffmpeg_exe()
    if not exe:
        raise RuntimeError("ffmpeg not found.")
    proc = subprocess.run(
        [exe, "-hide_banner", "-y", "-ss", f"{seconds:.4f}", "-i", path,
         "-frames:v", "1", out_path],
        capture_output=True, text=True, timeout=120)
    if proc.returncode != 0 or not os.path.exists(out_path):
        raise RuntimeError(f"frame extraction failed: {proc.stderr[-400:]}")
    return out_path


def concat_videos(paths: List[str], out_path: str, workdir: str) -> str:
    """Concat clips. Tries stream-copy first (fast, lossless for same-codec
    clips — the normal case for one engine's outputs); falls back to a
    re-encode when the codecs differ."""
    exe = ffmpeg_exe()
    if not exe:
        raise RuntimeError("ffmpeg not found.")

    list_path = os.path.join(workdir, f"concat_{uuid.uuid4().hex[:8]}.txt")
    with open(list_path, "w", encoding="utf-8") as f:
        f.write(build_concat_list(paths))

    base = [exe, "-hide_banner", "-y", "-f", "concat", "-safe", "0", "-i", list_path]

    proc = subprocess.run(base + ["-c", "copy", out_path],
                          capture_output=True, text=True, timeout=600)
    if proc.returncode == 0 and os.path.exists(out_path) and os.path.getsize(out_path) > 0:
        return out_path

    proc = subprocess.run(
        base + ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", out_path],
        capture_output=True, text=True, timeout=1800)
    if proc.returncode != 0 or not os.path.exists(out_path):
        raise RuntimeError(f"concat failed: {proc.stderr[-400:]}")
    return out_path
