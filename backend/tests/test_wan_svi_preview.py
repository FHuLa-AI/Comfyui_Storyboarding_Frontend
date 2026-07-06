"""
Tests that WAN SVI segment generation streams ANIMATED previews.

WAN's in-progress preview only animates when the VideoHelperSuite
WrappedPreviewer flag is set (animated_preview=True), which makes the sampler
decode and stream every frame per step instead of a single static latent
preview. This locks in:
  1. comfy_client.queue_prompt emits the VHS flag into extra_data when asked.
  2. The /api/video/wan-svi-chain route asks for it (animated_preview=True).

Run from the backend/ directory:
    python -m pytest tests/test_wan_svi_preview.py -v
or directly:
    python tests/test_wan_svi_preview.py
"""
import os
import sys
import asyncio

# Make `app` importable when run from anywhere.
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import app.routes.video as video_mod
from app import comfy_client


# ── 1. queue_prompt emits the VHS animated-preview flag ────────────────────

def test_queue_prompt_sets_vhs_flag_when_animated():
    captured = {}

    class _Resp:
        def raise_for_status(self): pass
        def json(self): return {"prompt_id": "pid", "client_id": "cid"}

    class _Client:
        async def post(self, url, json=None, timeout=None):
            captured["json"] = json
            return _Resp()

    asyncio.run(comfy_client.queue_prompt(
        _Client(), "http://comfy", {"1": {}}, client_id="cid", animated_preview=True))

    extra = captured["json"]["extra_data"]
    flag = extra["extra_pnginfo"]["workflow"]["extra"]["VHS_latentpreview"]
    assert flag is True, "VHS_latentpreview must be True for animated previews"


def test_queue_prompt_omits_vhs_flag_by_default():
    captured = {}

    class _Resp:
        def raise_for_status(self): pass
        def json(self): return {"prompt_id": "pid", "client_id": "cid"}

    class _Client:
        async def post(self, url, json=None, timeout=None):
            captured["json"] = json
            return _Resp()

    asyncio.run(comfy_client.queue_prompt(
        _Client(), "http://comfy", {"1": {}}, client_id="cid"))

    assert "extra_pnginfo" not in captured["json"]["extra_data"]


# ── 2. The wan-svi-chain route requests animated previews ──────────────────

class _FakeRequest:
    def __init__(self, body):
        self._body = body
        self.headers = {}

    async def json(self):
        return self._body


def test_wan_svi_chain_route_requests_animated_preview(monkeypatch):
    captured = {}

    async def _fake_upload(client, url, image_url):
        return "uploaded.png"

    def _fake_build(**kwargs):
        return [{"node": {}}]  # one segment

    async def _fake_queue(client, comfyui_url, graph, client_id=None,
                          preview_method=None, animated_preview=False):
        captured["animated_preview"] = animated_preview
        return {"prompt_id": "pid", "client_id": "cid"}

    monkeypatch.setattr(video_mod, "_upload_image_to_input", _fake_upload)
    monkeypatch.setattr(video_mod, "build_segment_workflows", _fake_build)
    monkeypatch.setattr(video_mod, "queue_prompt", _fake_queue)

    req = _FakeRequest({
        "shot_image_urls": ["/view?filename=a.png"],
        "segment_prompts": ["a cat walking"],
        "single_shot_mode": "first_frame",
        "length": 81,
    })

    resp = asyncio.run(video_mod.api_wan_svi_chain(req))

    assert captured.get("animated_preview") is True, \
        "wan-svi-chain must queue with animated_preview=True"
    assert resp["stage"] == "wan_svi_segment"


# ── 3. Output-node selection + chain prev-artifact wiring ──────────────────

def _patch_common(monkeypatch, captured):
    async def _fake_upload(client, url, image_url):
        return "anchor.png"

    def _fake_build(**kwargs):
        captured["build_kwargs"] = kwargs
        return [{"30": {"inputs": {}}}]  # exactly the requested segment's graph

    async def _fake_queue(client, comfyui_url, graph, client_id=None,
                          preview_method=None, animated_preview=False):
        return {"prompt_id": "pid", "client_id": "cid"}

    monkeypatch.setattr(video_mod, "_upload_image_to_input", _fake_upload)
    monkeypatch.setattr(video_mod, "build_segment_workflows", _fake_build)
    monkeypatch.setattr(video_mod, "queue_prompt", _fake_queue)


def test_segment0_returns_own_clip_and_latent_nodes(monkeypatch):
    captured = {}
    _patch_common(monkeypatch, captured)
    req = _FakeRequest({
        "shot_image_urls": ["/view?filename=a.png"],
        "segment_prompts": ["walk"],
        "single_shot_mode": "first_frame",
        "segment_index": 0,
    })
    resp = asyncio.run(video_mod.api_wan_svi_chain(req))
    assert resp["stage"] == "wan_svi_segment"
    assert resp["combined_node"] == "30"   # own clip is the combined for seg 0
    assert resp["output_node"] == "30"
    assert resp["latent_node"] == "2319"
    assert captured["build_kwargs"]["segment_index"] == 0


def test_segment1_uploads_prev_and_returns_combined_node(monkeypatch):
    captured = {}
    _patch_common(monkeypatch, captured)

    async def _fake_latent(client, url, ref):
        captured["latent_ref"] = ref
        return "up_prev.latent"

    async def _fake_video(client, url, ref):
        captured["video_ref"] = ref
        return "up_prev.mp4"

    monkeypatch.setattr(video_mod, "_upload_latent_to_input", _fake_latent)
    monkeypatch.setattr(video_mod, "_upload_video_to_input", _fake_video)

    req = _FakeRequest({
        "shot_image_urls": ["/view?filename=a.png"],
        "segment_prompts": ["cast"],
        "single_shot_mode": "first_frame",
        "segment_index": 1,
        "prev_latent": "/view?filename=ComfyUI_00001_.latent&subfolder=latents&type=output",
        "prev_video": "/view?filename=combined_000.mp4&type=output",
    })
    resp = asyncio.run(video_mod.api_wan_svi_chain(req))
    assert resp["stage"] == "wan_svi_chain_segment"
    assert resp["combined_node"] == "2326"  # grown combined clip
    assert resp["output_node"] == "2326"
    assert resp["latent_node"] == "2319"
    # Prev artifacts were uploaded and passed to the builder by uploaded name.
    assert captured["build_kwargs"]["segment_index"] == 1
    assert captured["build_kwargs"]["prev_latent"] == "up_prev.latent"
    assert captured["build_kwargs"]["prev_video"] == "up_prev.mp4"


def test_segment1_requires_prev_artifacts(monkeypatch):
    captured = {}
    _patch_common(monkeypatch, captured)
    req = _FakeRequest({
        "shot_image_urls": ["/view?filename=a.png"],
        "segment_prompts": ["cast"],
        "single_shot_mode": "first_frame",
        "segment_index": 1,
        # no prev_latent / prev_video — must 400
    })
    resp = asyncio.run(video_mod.api_wan_svi_chain(req))
    assert getattr(resp, "status_code", None) == 400


def test_random_seed_within_rgthree_max():
    # The rgthree "Seed" node (1884) rejects seeds > 2**50; every randomized
    # generation seed must fit within that ceiling.
    import random
    RGTHREE_MAX = 1125899906842624  # 2**50
    assert video_mod._SEED_MAX <= RGTHREE_MAX, "_SEED_MAX must not exceed the rgthree max"
    for _ in range(2000):
        s = random.randint(0, video_mod._SEED_MAX)
        assert 0 <= s <= RGTHREE_MAX, f"seed {s} exceeds rgthree max"


if __name__ == "__main__":
    # Minimal monkeypatch shim so the file runs without pytest.
    class _MP:
        def __init__(self): self._undo = []
        def setattr(self, obj, name, val):
            self._undo.append((obj, name, getattr(obj, name)))
            setattr(obj, name, val)
        def undo(self):
            for obj, name, val in reversed(self._undo):
                setattr(obj, name, val)

    failures = 0
    for fname, fn in sorted(globals().items()):
        if not (fname.startswith("test_") and callable(fn)):
            continue
        mp = _MP()
        try:
            if "monkeypatch" in fn.__code__.co_varnames[:fn.__code__.co_argcount]:
                fn(mp)
            else:
                fn()
            print(f"PASS {fname}")
        except AssertionError as e:
            failures += 1
            print(f"FAIL {fname}: {e}")
        finally:
            mp.undo()
    print(f"\n{'ALL PASSED' if not failures else str(failures) + ' FAILED'}")
    sys.exit(1 if failures else 0)
