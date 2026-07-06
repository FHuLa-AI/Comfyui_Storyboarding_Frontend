"""
Shared utility helpers.
"""
import time
from typing import Optional

from fastapi import Request

from app.config import ENV_COMFYUI_URL


def comfyui_from_header(req: Request) -> str:
    """Extract ComfyUI URL from the x-comfyui-url header, or fall back to env."""
    return (req.headers.get("x-comfyui-url") or ENV_COMFYUI_URL).strip()


def client_id_from_header(req: Request) -> Optional[str]:
    """Extract optional shared client_id from x-comfyui-client-id header.
    When provided, all prompts share one WS channel for concurrent job tracking."""
    cid = req.headers.get("x-comfyui-client-id", "").strip()
    return cid if cid else None


_VALID_PREVIEW_METHODS = {"latent2rgb", "taesd", "auto", "none"}


def preview_method_from_header(req: Request) -> Optional[str]:
    """Extract optional preview_method from x-comfyui-preview-method header.
    Passed to ComfyUI via extra_data so latent previews are sent over the WS."""
    val = req.headers.get("x-comfyui-preview-method", "").strip().lower()
    return val if val in _VALID_PREVIEW_METHODS else None


def ensure_seed(seed: Optional[int]) -> int:
    """Return a positive seed; generate one from the clock if seed is negative/None."""
    if seed is None or seed < 0:
        return int(time.time_ns() & 0x7FFFFFFF)
    return seed
