"""
Thin async wrapper around ComfyUI's HTTP API.
"""
import asyncio
import time
import uuid
from typing import Any, Dict, List, Optional

import httpx

from app.config import STAGE_ROOTS
from app.models import StageParams


async def queue_prompt(
    client: httpx.AsyncClient,
    comfyui_url: str,
    graph: Dict[str, Any],
    client_id: Optional[str] = None,
    preview_method: Optional[str] = None,
    animated_preview: bool = False,
) -> Dict[str, str]:
    """Send a workflow graph to ComfyUI /prompt.
    Returns dict with prompt_id and client_id.
    When client_id is provided (e.g. from the frontend session), all prompts
    share the same WS channel so concurrent jobs get progress events.
    preview_method: latent preview method override sent via extra_data
    (e.g. 'latent2rgb', 'taesd', 'auto', 'none').  ComfyUI defaults to
    whatever --preview-method was passed at startup when this is omitted.

    animated_preview: when True, set the VideoHelperSuite flag that makes its
    WrappedPreviewer decode and stream EVERY frame per sampler step (animated
    in-progress preview) instead of core's single-frame latent preview. VHS
    reads this from extra_data.extra_pnginfo.workflow.extra.VHS_latentpreview;
    the ComfyUI frontend sets it from "Display animated previews when sampling".
    """
    if client_id is None:
        client_id = f"storyboard-{uuid.uuid4()}"

    extra_data: Dict[str, Any] = {}
    if preview_method:
        extra_data["preview_method"] = preview_method

    # extra_pnginfo must live INSIDE extra_data — that's the dict ComfyUI stores
    # as the prompt's extra (and what VHS reads). A previous top-level key was
    # silently ignored. VHS_latentpreviewrate 0 = auto-rate from its table.
    if animated_preview:
        extra_data["extra_pnginfo"] = {
            "workflow": {
                "extra": {"VHS_latentpreview": True, "VHS_latentpreviewrate": 0}
            }
        }

    payload = {
        "prompt": graph,
        "client_id": client_id,
        "extra_data": extra_data,
    }
    r = await client.post(f"{comfyui_url}/prompt", json=payload, timeout=60)
    r.raise_for_status()
    resp = r.json()
    return {
        "prompt_id": resp.get("prompt_id", str(uuid.uuid4())),
        "client_id": client_id,
    }


async def poll_for_images(
    client: httpx.AsyncClient,
    comfyui_url: str,
    prompt_id: str,
    stage: str,
    timeout_s: int = 300,
) -> Dict[str, Any]:
    """
    Poll ComfyUI /history until the prompt finishes or times out.
    Returns dict with status and list of image view URLs.
    """
    roots = STAGE_ROOTS.get(stage, [])
    t0 = time.time()
    images: List[str] = []
    status_str = "running"

    while True:
        if time.time() - t0 > timeout_s:
            status_str = "timeout"
            break

        await asyncio.sleep(0.5)

        try:
            r = await client.get(f"{comfyui_url}/history/{prompt_id}", timeout=30)
            r.raise_for_status()
            hist = r.json().get(prompt_id, {})
        except Exception:
            continue

        outputs = hist.get("outputs", {})
        for node_out in outputs.values():
            imgs = node_out.get("images", [])
            for im in imgs:
                fn = im.get("filename")
                sub = im.get("subfolder", "")
                t = im.get("type", "output")
                if fn:
                    images.append(f"/view?filename={fn}&subfolder={sub}&type={t}")

        status_str = hist.get("status", {}).get("status", "")
        if images or status_str in ("success", "completed", "error"):
            break

    return {
        "status": "completed" if images else status_str or "timeout",
        "outputs": images,
        "prompt_id": prompt_id,
    }
