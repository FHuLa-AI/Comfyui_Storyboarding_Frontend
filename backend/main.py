#!/usr/bin/env python3
"""
Entry point for the StoryBoard backend.

Run with:
    python -m uvicorn main:app --host 0.0.0.0 --port 9000
"""
import threading
import time
import webbrowser

from app import create_app

app = create_app()


def _open_browser():
    """Open the frontend in the default browser after a short delay."""
    time.sleep(1.5)
    webbrowser.open("http://127.0.0.1:9000")


if __name__ == "__main__":
    import uvicorn

    threading.Thread(target=_open_browser, daemon=True).start()
    uvicorn.run("main:app", host="0.0.0.0", port=9000, reload=False)
