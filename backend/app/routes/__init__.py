"""
Aggregate all API routers into a single list for the app to include.
"""
from app.routes.config import router as config_router
from app.routes.run import router as run_router
from app.routes.queue import router as queue_router
from app.routes.history import router as history_router
from app.routes.system import router as system_router
from app.routes.refine import router as refine_router
from app.routes.video import router as video_router
from app.routes.edit import router as edit_router
from app.routes.export import router as export_router
from app.routes.sam import router as sam_router
from app.routes.proxy import router as proxy_router
from app.routes.thumbnail import router as thumbnail_router
from app.routes.ws_proxy import router as ws_proxy_router
from app.routes.interrupt import router as interrupt_router
from app.routes.custom_workflows import router as custom_workflows_router
from app.routes.feature_workflows import router as feature_workflows_router
from app.routes.media import router as media_router
from app.routes.preprocess import router as preprocess_router

all_routers = [
    config_router, run_router, queue_router, history_router,
    system_router, refine_router, video_router, edit_router,
    export_router, sam_router, proxy_router, thumbnail_router,
    ws_proxy_router, interrupt_router, custom_workflows_router,
    feature_workflows_router, media_router, preprocess_router,
]
