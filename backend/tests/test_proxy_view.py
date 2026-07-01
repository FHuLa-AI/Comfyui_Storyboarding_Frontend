"""
Tests for the ComfyUI /view proxy (app/routes/proxy.py).

Locks in the fix for looping-video connection exhaustion:
  1. The client's Range header is forwarded upstream to ComfyUI.
  2. The upstream 206 + range headers (Content-Range / Accept-Ranges /
     Content-Length) are propagated back to the browser.
  3. The streamed body passes through unchanged and the upstream response is closed.
  4. A no-Range request forwards no Range and passes 200 through (still advertising
     Accept-Ranges).
  5. Streamed responses carry no read timeout; an unreachable ComfyUI returns 502.

Run from the backend/ directory (venv Python, no pytest needed):
    ..\\.venv\\Scripts\\python.exe tests\\test_proxy_view.py
"""
import os
import sys
import asyncio

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import app.routes.proxy as proxy_mod


# ── Fakes ──────────────────────────────────────────────────────────────────

class _FakeURL:
    def __init__(self, query):
        self.query = query


class _FakeRequest:
    def __init__(self, headers, query="filename=a.mp4&type=output"):
        self.headers = headers            # plain dict; route queries lowercase keys
        self.url = _FakeURL(query)


class _FakeResp:
    def __init__(self, status_code, headers, chunks):
        self.status_code = status_code
        self.headers = headers            # dict, lowercase keys (route uses .get lowercase)
        self._chunks = chunks
        self.closed = False

    async def aiter_bytes(self, chunk_size=65536):
        for c in self._chunks:
            yield c

    async def aclose(self):
        self.closed = True


class _FakeClient:
    RESP = None
    last = {}

    def __init__(self, *a, **k):
        _FakeClient.last["timeout"] = k.get("timeout")
        self.closed = False

    def build_request(self, method, url, headers=None):
        _FakeClient.last["method"] = method
        _FakeClient.last["url"] = url
        _FakeClient.last["headers"] = headers or {}
        return ("req",)

    async def send(self, request, stream=False):
        _FakeClient.last["streamed"] = stream
        return _FakeClient.RESP

    async def aclose(self):
        self.closed = True


def _install(monkeypatch, resp):
    _FakeClient.RESP = resp
    _FakeClient.last = {}
    monkeypatch.setattr(proxy_mod.httpx, "AsyncClient", _FakeClient)


async def _run(req):
    """Invoke the route and drain the streamed body in ONE event loop."""
    r = await proxy_mod.proxy_comfyui_view(req)
    body = b""
    if hasattr(r, "body_iterator"):
        async for chunk in r.body_iterator:
            body += chunk if isinstance(chunk, (bytes, bytearray)) else bytes(str(chunk), "utf-8")
    return r, body


# ── Tests ──────────────────────────────────────────────────────────────────

def test_range_forwarded_and_206_propagated(monkeypatch):
    resp = _FakeResp(
        206,
        {"content-type": "video/mp4", "content-range": "bytes 0-9/1000",
         "content-length": "10", "accept-ranges": "bytes"},
        [b"0123456789"],
    )
    _install(monkeypatch, resp)
    req = _FakeRequest({"x-comfyui-url": "http://comfy:8188", "range": "bytes=0-9"})

    r, body = asyncio.run(_run(req))

    assert _FakeClient.last["headers"].get("Range") == "bytes=0-9", "Range forwarded upstream"
    assert _FakeClient.last["streamed"] is True
    assert r.status_code == 206
    assert r.headers.get("content-range") == "bytes 0-9/1000"
    assert r.headers.get("accept-ranges") == "bytes"
    assert r.headers.get("content-length") == "10"
    assert body == b"0123456789"
    assert resp.closed is True, "upstream response closed after streaming"


def test_no_range_passes_200_through(monkeypatch):
    resp = _FakeResp(200, {"content-type": "image/png"}, [b"PNGDATA"])
    _install(monkeypatch, resp)
    req = _FakeRequest({"x-comfyui-url": "http://comfy:8188"})   # no range

    r, body = asyncio.run(_run(req))

    assert "Range" not in _FakeClient.last["headers"], "no Range forwarded when client sent none"
    assert r.status_code == 200
    assert r.headers.get("accept-ranges") == "bytes", "Accept-Ranges advertised on full responses too"
    assert body == b"PNGDATA"


def test_read_timeout_disabled(monkeypatch):
    resp = _FakeResp(200, {"content-type": "video/mp4"}, [b"x"])
    _install(monkeypatch, resp)
    r, _ = asyncio.run(_run(_FakeRequest({"x-comfyui-url": "http://comfy:8188"})))
    t = _FakeClient.last["timeout"]
    assert t is not None and t.read is None, "streamed media must have no read timeout"


def test_upstream_error_returns_502(monkeypatch):
    class _BoomClient(_FakeClient):
        async def send(self, request, stream=False):
            raise proxy_mod.httpx.ConnectError("connection refused")

    _FakeClient.last = {}
    monkeypatch.setattr(proxy_mod.httpx, "AsyncClient", _BoomClient)
    r, _ = asyncio.run(_run(_FakeRequest({"x-comfyui-url": "http://comfy:8188"})))
    assert getattr(r, "status_code", None) == 502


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
        except Exception as e:  # noqa: BLE001
            failures += 1
            print(f"ERROR {fname}: {type(e).__name__}: {e}")
        finally:
            mp.undo()
    print(f"\n{'ALL PASSED' if not failures else str(failures) + ' FAILED'}")
    sys.exit(1 if failures else 0)
