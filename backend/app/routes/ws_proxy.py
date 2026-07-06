"""
WebSocket proxy: /ws/comfyui -> ComfyUI /ws

Relays WebSocket messages between the browser and ComfyUI so the browser
never connects directly to ComfyUI.  This avoids the Origin-mismatch 403
that ComfyUI returns when the frontend is served from a different port.

Uses aiohttp for the outbound WS client (no extra dependency needed if
aiohttp isn't installed — falls back to the websockets library).
"""
import asyncio
import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Query

from app.config import ENV_COMFYUI_URL

router = APIRouter()
log = logging.getLogger("ws_proxy")

# Try multiple WS client libraries — use whichever is installed.
_ws_client = None
try:
    import aiohttp
    _ws_client = "aiohttp"
except ImportError:
    pass

if not _ws_client:
    try:
        import websockets
        import websockets.exceptions
        _ws_client = "websockets"
    except ImportError:
        pass

if not _ws_client:
    log.warning("Neither aiohttp nor websockets is installed — WS proxy will not work. "
                "Install one:  pip install aiohttp   OR   pip install websockets")


async def _proxy_with_aiohttp(browser: WebSocket, target: str, comfy_origin: str):
    """Relay using aiohttp.ClientSession."""
    import aiohttp as _aio

    async with _aio.ClientSession() as session:
        async with session.ws_connect(
            target,
            max_msg_size=50 * 1024 * 1024,
            origin=comfy_origin,
        ) as comfy:

            async def browser_to_comfy():
                try:
                    while True:
                        msg = await browser.receive()
                        if "text" in msg and msg["text"] is not None:
                            await comfy.send_str(msg["text"])
                        elif "bytes" in msg and msg["bytes"] is not None:
                            await comfy.send_bytes(msg["bytes"])
                except (WebSocketDisconnect, RuntimeError):
                    pass
                finally:
                    await comfy.close()

            async def comfy_to_browser():
                try:
                    async for msg in comfy:
                        if msg.type == _aio.WSMsgType.BINARY:
                            await browser.send_bytes(msg.data)
                        elif msg.type == _aio.WSMsgType.TEXT:
                            await browser.send_text(msg.data)
                        elif msg.type in (_aio.WSMsgType.CLOSED, _aio.WSMsgType.ERROR):
                            break
                except RuntimeError:
                    pass
                finally:
                    try:
                        await browser.close()
                    except Exception:
                        pass

            task_b2c = asyncio.create_task(browser_to_comfy())
            task_c2b = asyncio.create_task(comfy_to_browser())
            done, pending = await asyncio.wait(
                [task_b2c, task_c2b], return_when=asyncio.FIRST_COMPLETED
            )
            for t in pending:
                t.cancel()
                try:
                    await t
                except (asyncio.CancelledError, Exception):
                    pass


async def _proxy_with_websockets(browser: WebSocket, target: str, comfy_origin: str):
    """Relay using the websockets library."""
    import websockets as _ws
    import websockets.exceptions as _wse

    comfy = await _ws.connect(
        target,
        max_size=50 * 1024 * 1024,
        open_timeout=10,
        additional_headers={"Origin": comfy_origin},
    )

    async def browser_to_comfy():
        try:
            while True:
                msg = await browser.receive()
                if "text" in msg and msg["text"] is not None:
                    await comfy.send(msg["text"])
                elif "bytes" in msg and msg["bytes"] is not None:
                    await comfy.send(msg["bytes"])
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            await comfy.close()

    async def comfy_to_browser():
        try:
            async for message in comfy:
                if isinstance(message, bytes):
                    await browser.send_bytes(message)
                else:
                    await browser.send_text(message)
        except _wse.ConnectionClosed:
            pass
        except RuntimeError:
            pass
        finally:
            try:
                await browser.close()
            except Exception:
                pass

    task_b2c = asyncio.create_task(browser_to_comfy())
    task_c2b = asyncio.create_task(comfy_to_browser())
    done, pending = await asyncio.wait(
        [task_b2c, task_c2b], return_when=asyncio.FIRST_COMPLETED
    )
    for t in pending:
        t.cancel()
        try:
            await t
        except (asyncio.CancelledError, Exception):
            pass


@router.websocket("/ws/comfyui")
async def ws_proxy(
    browser: WebSocket,
    clientId: str = Query(...),
    comfyUrl: str = Query(default=""),
):
    """
    Browser connects here instead of ws://comfyui:8188/ws.
    We open a backend->ComfyUI WebSocket and shuttle frames both ways.
    """
    await browser.accept()

    comfy_base = (comfyUrl or ENV_COMFYUI_URL).rstrip("/")
    comfy_ws_url = comfy_base.replace("http://", "ws://").replace("https://", "wss://")
    target = f"{comfy_ws_url}/ws?clientId={clientId}"

    log.info("WS proxy: browser -> %s (origin=%s, client=%s)", target, comfy_base, _ws_client)

    if not _ws_client:
        log.error("No WS client library available — closing connection")
        await browser.close(code=1011, reason="Server missing websocket client library")
        return

    try:
        if _ws_client == "aiohttp":
            await _proxy_with_aiohttp(browser, target, comfy_base)
        else:
            await _proxy_with_websockets(browser, target, comfy_base)
    except Exception as e:
        log.warning("WS proxy error for %s: %s", target, e)
        try:
            await browser.close(code=1011, reason=f"ComfyUI WS error: {e}")
        except Exception:
            pass
