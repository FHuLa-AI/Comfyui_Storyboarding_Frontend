"""
FastAPI application factory.
"""
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.routes import all_routers

# Frontend directory (sibling to backend/)
FRONTEND_DIR = Path(__file__).resolve().parent.parent.parent / "frontend"


class NoCacheStaticMiddleware(BaseHTTPMiddleware):
    """Prevent browser caching of JS/CSS so code changes take effect immediately."""
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        path = request.url.path
        if path.endswith((".js", ".css", ".html")):
            response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
        return response


def create_app() -> FastAPI:
    application = FastAPI(title="StoryBoard Backend")

    application.add_middleware(NoCacheStaticMiddleware)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    for router in all_routers:
        application.include_router(router)

    # Serve frontend static files (JS, CSS, images)
    if FRONTEND_DIR.is_dir():
        application.mount("/src", StaticFiles(directory=str(FRONTEND_DIR / "src")), name="frontend-src")
        application.mount("/styles", StaticFiles(directory=str(FRONTEND_DIR)), name="frontend-styles")

        # Serve index.html at root
        @application.get("/")
        async def serve_index():
            return FileResponse(str(FRONTEND_DIR / "index.html"))

        # Serve styles.css directly
        @application.get("/styles.css")
        async def serve_css():
            css_path = FRONTEND_DIR / "styles.css"
            if css_path.exists():
                return FileResponse(str(css_path), media_type="text/css")

    return application
