# Backend Core Modules — StoryBoard Handover

FastAPI backend that drives a local ComfyUI instance for image/video generation. This document exhaustively covers the backend's core (non-route) modules, entry points, config, and the test contracts that lock their behavior in.

Absolute paths are used throughout. All modules live under `G:\StoryBoard\backend\`.

---

## `G:\StoryBoard\backend\main.py`

**Purpose:** Process entry point — creates the FastAPI app and (when run directly) launches uvicorn and auto-opens the browser.

**Imports:** `threading`, `time`, `webbrowser`; `from app import create_app`.

**Module-level:**
- `app = create_app()` — the ASGI application object (importable as `main:app`).

**Functions:**
- `_open_browser()` — sleeps 1.5s then `webbrowser.open("http://127.0.0.1:9000")`. Run on a daemon thread so uvicorn owns the main thread.

**`__main__` block (the run command):**
- Starts `_open_browser` on a daemon thread.
- `uvicorn.run("main:app", host="0.0.0.0", port=9000, reload=False)`.

**Run command / port:** The canonical run command in the docstring is `python -m uvicorn main:app --host 0.0.0.0 --port 9000`. Running `python main.py` does the same (host `0.0.0.0`, **port 9000**, reload off) and opens the browser at `http://127.0.0.1:9000`.

---

## `G:\StoryBoard\backend\app\__init__.py` (application factory) — READ for router/frontend context

Not on the assigned list, but read to document how routers register and how the frontend is served (required by the task).

**`FRONTEND_DIR`** = `Path(__file__).resolve().parent.parent.parent / "frontend"` — i.e. `G:\StoryBoard\frontend` (sibling of `backend/`).

**`NoCacheStaticMiddleware(BaseHTTPMiddleware)`** — on every response whose path ends in `.js`, `.css`, or `.html`, sets `Cache-Control: no-cache, no-store, must-revalidate`, `Pragma: no-cache`, `Expires: 0`. Purpose: browser always re-fetches frontend code so edits take effect immediately.

**`create_app() -> FastAPI`:**
- Title `"StoryBoard Backend"`.
- Adds `NoCacheStaticMiddleware`.
- Adds `CORSMiddleware` with `allow_origins=["*"]`, `allow_credentials=False`, `allow_methods=["*"]`, `allow_headers=["*"]`.
- Includes every router in `app.routes.all_routers`.
- If `FRONTEND_DIR` exists: mounts `/src` → `frontend/src`, `/styles` → `frontend/` (whole dir). Adds `GET /` → `FileResponse(frontend/index.html)` and `GET /styles.css` → `FileResponse(frontend/styles.css, media_type="text/css")`.

**Routers registered (exact list, from `app/routes/__init__.py` `all_routers`):**
`config_router, run_router, queue_router, history_router, system_router, refine_router, video_router, edit_router, export_router, sam_router, proxy_router, thumbnail_router, ws_proxy_router, interrupt_router, custom_workflows_router, feature_workflows_router, media_router, preprocess_router` — imported respectively from `app.routes.{config, run, queue, history, system, refine, video, edit, export, sam, proxy, thumbnail, ws_proxy, interrupt, custom_workflows, feature_workflows, media, preprocess}`.

---

## `G:\StoryBoard\backend\requirements.txt`

**Purpose:** Backend Python dependencies. **Not pinned** — no version specifiers (public-release portability rule favors loose deps). Exact contents:
```
fastapi
uvicorn[standard]
httpx
websockets
Pillow
```
Note: `imageio-ffmpeg` is an **optional** fallback for `media.py` (used if system `ffmpeg` is absent) and is NOT listed here — the media docstring suggests `pip install imageio-ffmpeg` on demand.

---

## `G:\StoryBoard\backend\run_backend.bat` (Windows launcher)

**Purpose:** Windows batch launcher that runs `main.py` with the project venv's Python (deps always found regardless of shell activation).

Behavior:
- Sets `COMFYUI_URL` to `http://127.0.0.1:8188` if unset (overridable before running).
- Echoes the ComfyUI URL and that the frontend opens at `http://127.0.0.1:9000`.
- `cd /d "%~dp0"` (backend dir), then `VENV_PY=%~dp0..\.venv\Scripts\python.exe` (i.e. `G:\StoryBoard\.venv\Scripts\python.exe`).
- If that Python is missing: prints setup instructions (`python -m venv .venv`; `.venv\Scripts\python -m pip install -r backend\requirements.txt`), pauses, exits `/b 1`.
- Runs `"%VENV_PY%" main.py`; on non-zero exit prints "Backend crashed" and pauses.

---

## `G:\StoryBoard\backend\run_backend.sh` (POSIX launcher)

**Purpose:** POSIX launcher. `set -e`; `cd "$(dirname "$0")"`. Exports `COMFYUI_URL=${COMFYUI_URL:-http://127.0.0.1:8188}`. Echoes URL + frontend location, then runs `python main.py` (relies on the ambient `python` — no venv discovery like the .bat).

---

## `G:\StoryBoard\backend\app\config.py`

**Purpose:** Centralized configuration — all filesystem paths, workflow file registry, per-stage output-node maps, and default parameter dicts. Single source of truth for stage → workflow → output-node wiring. (Documented fully here per task, even though partly covered elsewhere.)

**Path anchors:**
- `BASE_DIR` = `os.path.dirname(os.path.dirname(os.path.abspath(__file__)))` → `backend/`.
- `PROJECT_DIR` = parent of BASE_DIR → `StoryBoard/` (project root).

**`WORKFLOW_FILES: Dict[str, str]`** — maps a stage key to a JSON path under `PROJECT_DIR/workflows/`. Full set of keys:
- Image first-pass (per arch): `image_first` (image_firstpass.json), `image_first_flux`, `image_first_anima`, `image_first_zimage`, `image_first_krea2`.
- Image second-pass (refine, per arch): `image_second`, `image_second_flux`, `image_second_anima`, `image_second_zimage`, `image_second_krea2`.
- `image_third` (image_thirdpass.json) — shared upscale pass across all arches.
- `image_detail` (image_detail.json) — **per-character detail pass (regional LoRA isolation)**: decodes the step-1 Attention-Couple latent and runs ONLY the per-character detailers — no LatentUpscaleBy / global re-diffusion (those live in image_second and would destroy the regional composition). Modeled on `regionalConditioningWith_v20`'s detailer phase.
- Video: `video_prompt` (Ollama vision → prompt text), `video_single`, `video_transition`.
- Editing: `edit_inpaint`, `edit_instruct`, `edit_camera`, `edit_outpaint`.
- Swappable tools (user exports from ComfyUI and drops in): `sam_segment`, `bg_remove`.
- Reference preprocessing (starters bundled, swappable): `preprocess_pose`, `preprocess_depth`, `preprocess_lineart`, `preprocess_canny`.
- `vid2vid` — user-supplied, engine-specific.
- SVI / LTX chain (editable templates loaded by their builders): `wan_svi_segment`, `wan_svi_chain_segment` (Gen-3 chain = wan_svi_segment + LoadLatent/ImageBatchExtendWithOverlap/VHS_LoadVideo/VHS_VideoCombine, appends segments ≥1 onto a fixed anchor), `ltx_chain`.
- Character showcase (two-stage WAN pipeline): `showcase_first` (wan_showcase_1st.json, low-res 257f pass), `showcase_second` (wan_showcase_2nd.json, split/upscale/refine/RIFE/RTX combine). Driven by `routes/video.py showcase/*`.

**`ENV_COMFYUI_URL`** = `os.environ.get("COMFYUI_URL", "http://127.0.0.1:8188")` — the ComfyUI base URL; overridable via env var (and per-request via the `x-comfyui-url` header, see utils).

**Server-side data paths** (note: these were referenced by storage.py but never defined — importing `app.storage` crashed until they were added here — that DATA_DIR fix is recorded in the custom-workflows memory):
- `DATA_DIR` = `os.path.join(BASE_DIR, "data")` → `backend/data/`.
- `ENTITIES_DIR` = `data/entities`.
- `GALLERIES_DIR` = `data/galleries`.
- `ENTITY_TYPES` = `["styles", "characters", "locations", "actions"]`.
- `CUSTOM_WORKFLOWS_FILE` = `data/custom_workflows.json` (user-imported custom workflow definitions).
- `CUSTOM_WORKFLOW_TEMPLATES_DIR` = `PROJECT_DIR/workflows/templates` (bundled importable `*.sbwf.json` templates).

**`STAGE_ROOTS: Dict[str, List[str]]`** — the SaveImage/SaveVideo node IDs per stage used to collect output images/videos in `poll_for_images`. Key entries:
- `image_first*` → `["110"]`; `image_second*` → `["109"]`; `image_third` → `["79"]`.
- `video_prompt` → `["9"]` (ShowText — text output).
- `video_single` / `video_transition` → `["75"]` (SaveVideo).
- `edit_inpaint`/`edit_instruct`/`edit_camera`/`edit_color_paint`/`edit_outpaint` → `["9"]` (edit_color_paint & edit_outpaint share edit_instruct's output).
- `sam_segment` / `bg_remove` → `["9"]` (comment: "adjust node ID to match your workflow").
- `preprocess_pose`/`depth`/`lineart`/`canny` → `["9"]`.
- `vid2vid` → `["9"]`.
- `wan_svi_segment` → `["video_output"]` (VHS_VideoCombine, per-segment template).
- `wan_svi_chain_segment` → `["2326"]` (VHS_VideoCombine grown combined clip; own clip = node 30).
- `ltx_chain` → `["75"]` (SaveVideo).
- `showcase_first` → `["96"]` (VHS_VideoCombine low-res 257f); `showcase_second` → `["883"]` (final RTX-upscaled output).

**`STEP_NODE_MAP: Dict[str, int]`** — maps a save-node ID to a step number for multi-step results: `"110"→1` (first pass), `"109"→2` (second pass, upscale+face detail), `"79"→3` (third pass, iterative upscale+face detail).

**`VIDEO_OUTPUT_NODE`** = `"10"` — VHS_VideoCombine output node for video stages.

**Default parameter dicts:**
- `DEFAULTS` = `{seed: -1, width: 768, height: 1360}`.
- `EDIT_DEFAULTS` = `{seed: -1, steps: 30, cfg: 7.0, denoise: 0.85}`.
- `VIDEO_DEFAULTS` = `{seed: -1, width: 1080, height: 1920, length: 300, cfg: 1.0, frame_rate: 30}`.
- `PROMPT_DEFAULTS` = `{ollama_seed: 0, ollama_temperature: 0.8, ollama_enable_num_ctx: True, ollama_num_ctx: 16384}` — comment: the vision prompt (image+system) is ~2k tokens; the old 4096 ctx truncated output, so num_ctx is enabled + raised to 16384.
- `WAN_SVI_DEFAULTS` (in config; **distinct** from the fuller dict in wan_svi_builder.py) = `{megapixels: 0.5, length: 41, high_steps: 1, low_steps: 3, cfg: 1, motion_latent_count: 1, slots_to_cut: 1, frame_rate: 16, crf: 19}`.
- `SHOWCASE_DEFAULTS` = `{seed: -1, negative_prompt: "deformed, contortion, cripple, broken, grotesque, weird, horror, conjoined, twins, talking, chattering"}` — the prompt (Multiscene Photoshoot LoRA) drives output more than the seed; positive prompt is built by the frontend from an action library; negative is overridable in settings.

**Showcase frame-count constants (with the workflow-split gotchas they patch):**
- `SHOWCASE_FRAME_COUNT` = 257. Pass 1 generates 257 frames.
- `SHOWCASE_CHUNK_OUTPUTS` = 4.
- `SHOWCASE_CHUNK_FRAMES` = `(257-1)//4` = **64**. Pass 2 drops the first frame (VHS_SelectEveryNthImage skip_first_images=1) → 256, then FL_VideoBatchSplitter (node 478) splits into 4 equal chunks of 64. The splitter requires `frames_per_batch == 64` or it errors with a frame-count mismatch; the exported workflow wrongly wired it to 257, so the correct per-chunk size is injected (see `SHOWCASE_SECOND_PARAM_MAP chunk_frames` in param_maps).
- `SHOWCASE_CHUNK_LENGTH` = `SHOWCASE_CHUNK_FRAMES + 1` = **65**. Before sampling, each 64-frame chunk gets the anchor image inserted at index 0 (InsertImagesToBatchIndexed) → 65 frames. WanImageToVideo (node 489) must use `length=65`, not 257, or the conditioning latent (temporal 65) won't match the chunk latent (temporal 17) and sampling errors with a tensor-size mismatch. Also lost in the workflow split.

---

## `G:\StoryBoard\backend\app\comfy_client.py`

**Purpose:** Thin async wrapper around ComfyUI's HTTP API (`/prompt`, `/history`). Uses `httpx.AsyncClient`. Imports `STAGE_ROOTS` from config and `StageParams` from models.

**`queue_prompt(client, comfyui_url, graph, client_id=None, preview_method=None, animated_preview=False) -> Dict[str, str]`** (async):
- POSTs the workflow `graph` to `{comfyui_url}/prompt` (timeout 60) and returns `{"prompt_id", "client_id"}`.
- If `client_id` is None, generates `f"storyboard-{uuid4()}"`. A shared `client_id` (from the frontend WS session) makes all prompts share one WS channel so concurrent jobs get progress events.
- `preview_method` (latent preview override: `'latent2rgb'|'taesd'|'auto'|'none'`) goes into `extra_data["preview_method"]`; omitting it leaves ComfyUI's startup `--preview-method` default.
- **`animated_preview` (WAN animated in-progress preview):** when True sets `extra_data["extra_pnginfo"] = {"workflow": {"extra": {"VHS_latentpreview": True, "VHS_latentpreviewrate": 0}}}`. This makes VideoHelperSuite's `WrappedPreviewer` decode and stream EVERY frame per sampler step instead of core's single-frame latent preview. **Gotcha (documented in code):** `extra_pnginfo` must live INSIDE `extra_data` — a previous top-level key was silently ignored. `VHS_latentpreviewrate 0` = auto-rate from VHS's table.
- Payload shape: `{"prompt": graph, "client_id": client_id, "extra_data": extra_data}`. `raise_for_status()`; falls back to a random prompt_id if the response lacks one.

**`poll_for_images(client, comfyui_url, prompt_id, stage, timeout_s=300) -> Dict[str, Any]`** (async):
- Polls `{comfyui_url}/history/{prompt_id}` every 0.5s until images appear, status is `success`/`completed`/`error`, or `timeout_s` elapses.
- Reads `roots = STAGE_ROOTS.get(stage, [])` (loaded but not actively filtered against — it iterates over ALL output nodes and collects every `images` entry).
- Builds view URLs as `/view?filename={fn}&subfolder={sub}&type={type}` (type defaults `output`).
- Returns `{"status": "completed" if images else status_str or "timeout", "outputs": [urls], "prompt_id": prompt_id}`. History-fetch exceptions are swallowed and retried.

---

## `G:\StoryBoard\backend\app\utils.py`

**Purpose:** Shared request-header extraction helpers + seed resolution. Imports `Request` (fastapi) and `ENV_COMFYUI_URL`.

**Functions:**
- `comfyui_from_header(req) -> str` — returns `x-comfyui-url` header (stripped) or falls back to `ENV_COMFYUI_URL`. This is how each request can target a different ComfyUI.
- `client_id_from_header(req) -> Optional[str]` — returns the `x-comfyui-client-id` header (stripped) or None. When present, all prompts share one WS channel for concurrent job tracking.
- `preview_method_from_header(req) -> Optional[str]` — returns the `x-comfyui-preview-method` header lowercased, only if in `_VALID_PREVIEW_METHODS = {"latent2rgb", "taesd", "auto", "none"}`, else None.
- `ensure_seed(seed) -> int` — **seed convention:** if `seed is None or < 0`, returns a fresh positive seed = `int(time.time_ns() & 0x7FFFFFFF)`; otherwise passes the seed through unchanged. Used server-side because plain KSampler rejects negative seeds (see test_krea2).

**Constant:** `_VALID_PREVIEW_METHODS = {"latent2rgb", "taesd", "auto", "none"}`.

---

## `G:\StoryBoard\backend\app\storage.py`

**Purpose:** Server-side JSON-file persistence for entities (styles/characters/locations/actions), their galleries, and storyboard shots. Atomic writes.

**Directory layout (documented in docstring):** `DATA_DIR/entities/<type>.json` (list of entities), `DATA_DIR/galleries/<type>.json` (`{entity_id: [{id,url,createdAt},...]}`), `DATA_DIR/storyboard.json` (list of shots). Imports `DATA_DIR, ENTITIES_DIR, GALLERIES_DIR, ENTITY_TYPES` from config.

**Bootstrap:** `_ensure_dirs()` creates ENTITIES_DIR + GALLERIES_DIR; called at import time.

**Low-level helpers:**
- `_read_json(path, default=None)` — returns parsed JSON, or `default` (or `[]` if default is None) when the file is missing.
- `_write_json(path, data)` — **atomic write:** dumps to `f"{path}.tmp.{os.getpid()}"` (indent 2, `ensure_ascii=False`) then `os.replace()` into place, so a crash/concurrent read can't corrupt the store (readers see old or new complete file). Creates parent dirs.
- `_entity_path(type)` → `entities/<type>.json`; `_gallery_path(type)` → `galleries/<type>.json`; `_storyboard_path()` → `DATA_DIR/storyboard.json`.

**Entity CRUD:**
- `list_entities(type) -> List[dict]`.
- `get_entity(type, id) -> Optional[dict]` — linear scan on `id`.
- `create_entity(type, data) -> dict` — appends; caller must supply `id`; sets `createdAt` (ms; keeps existing if present) and `updatedAt = createdAt`.
- `update_entity(type, id, patch) -> Optional[dict]` — merges patch into the matching entity, bumps `updatedAt` (ms), writes; returns updated entity or None.
- `delete_entity(type, id) -> bool` — removes the entity AND calls `delete_gallery`; returns False if it didn't exist.

**Gallery CRUD:**
- `_load_gallery_file(type) -> dict` (default `{}`).
- `list_gallery(type, id) -> List[dict]`.
- `add_gallery_image(type, id, image_url) -> dict` — **prepends** a new entry `{id: "img_<ms>_<hex6>", url, createdAt}` (id uses `os.urandom(3).hex()`).
- `delete_gallery(type, id)` — drops the entity's gallery key if present.

**Storyboard shots:**
- `list_shots() -> List[dict]`.
- `add_shot(shot) -> dict` — appends.
- `update_shot(id, patch) -> Optional[dict]` — merges patch into the matching shot (no updatedAt bump here).
- `delete_shot(id) -> bool`.
- `clear_shots()` — writes `[]`.
- `reorder_shots(shot_ids) -> List[dict]` — reorders by the given ID list; appends any shots not in the list (safety) preserving the store's order for the remainder.

---

## `G:\StoryBoard\backend\app\media.py`

**Purpose:** Phase-2 media service — video metadata probing, single-frame extraction, and clip concatenation via ffmpeg. **Portable by design (public-release rule):** uses system `ffmpeg` first, then the `imageio-ffmpeg` bundled binary if installed; no GPU, no hard dependency — endpoints degrade with a clear message when ffmpeg is missing. Pure helpers (parsing/list-building) are framework-free and unit-tested; subprocess/IO at the bottom.

**Pure helpers:**
- `parse_ffmpeg_info(stderr_text) -> dict` — parses `ffmpeg -i <file>` stderr into `{duration, fps, frames, width, height}`. Uses regexes: `_DURATION_RE` (`Duration: HH:MM:SS(.ms)`), `_FPS_RE` (`N fps`) falling back to `_TBR_RE` (`N tbr`), `_DIMS_RE` (`, WWWWxHHHH[ ,[`). Duration → rounded seconds (3dp). fps → int if integral else float. **frames** = `round(duration * fps)` (derived — "exact enough for timeline math on generated clips"). Missing fields stay None.
- `build_concat_list(paths) -> str` — content of the ffmpeg concat-demuxer list file; one `file '<path>'` line per path with quotes escaped per ffmpeg's rule (`'` → `'\''`); trailing newline.
- `frame_to_seconds(frame, fps) -> float` — timestamp of a frame index (frame 0 = t 0), `max(0.0, frame/fps)`; **raises ValueError** if fps ≤ 0.

**ffmpeg discovery:**
- `_ffmpeg_cache: Optional[str]` (module cache).
- `ffmpeg_exe() -> Optional[str]` — `shutil.which("ffmpeg")`, else `imageio_ffmpeg.get_ffmpeg_exe()`, else None; cached.

**Subprocess wrappers:**
- `probe_file(path) -> dict` — runs `ffmpeg -hide_banner -i <path>` (exits 1 by design; stderr carries the info; timeout 60), returns `parse_ffmpeg_info(stderr)`. Raises RuntimeError with an install hint if ffmpeg is absent.
- `extract_frame(path, seconds, out_path) -> str` — `ffmpeg -hide_banner -y -ss <s.4f> -i <path> -frames:v 1 <out>` (timeout 120); raises RuntimeError (last 400 chars of stderr) on failure/missing output.
- `concat_videos(paths, out_path, workdir) -> str` — writes a concat list file `concat_<hex8>.txt` in `workdir`. **Tries stream-copy first** (`-f concat -safe 0 -i list -c copy`, fast/lossless when codecs match — the normal single-engine case, timeout 600); if that yields a non-zero/empty output, **falls back to re-encode** (`-c:v libx264 -pix_fmt yuv420p -c:a aac`, timeout 1800). Raises RuntimeError on final failure.

---

## `G:\StoryBoard\backend\app\custom_workflows.py`

**Purpose:** "App-mode" custom (user-imported) ComfyUI workflows — users export any workflow in API format, declare input bindings (named params → node.field) and output nodes, and StoryBoard runs it as a form. **Deliberately framework-free** (no fastapi) so binding/validation/extraction logic is unit-testable standalone.

**Definition schema** (stored in `data/custom_workflows.json`, documented in docstring): `{id: "cwf_<hex>", name, description, category (image|video|edit|preprocess|other), graph: {<nodeId>: {class_type, inputs, _meta}}, inputs: [{key, label, type, node_id, field, default}], outputs: [{node_id, kind}], createdAt, updatedAt}`.

**Constants:**
- `INPUT_TYPES = {"text", "number", "seed", "boolean", "image", "video"}`.
- `OUTPUT_KINDS = {"image", "video", "text"}`.
- `_SEED_MAX = 2**50 - 1` — rgthree Seed nodes cap at 2^50; stays comfortably below.

**Validation:**
- `validate_definition(defn) -> List[str]` — returns human-readable problems ([] == valid). Checks: defn is a dict; `name` non-empty; `graph` is a non-empty dict (else short-circuits — everything else needs it); each graph node has `class_type` and a dict `inputs`; `inputs` is a list with unique non-empty `key`s, valid `type` (in INPUT_TYPES), `node_id` present in graph, and a `field` that exists in that node's inputs; `outputs` is a non-empty list where each has a valid `kind` and an existing `node_id`.

**Binding application:**
- `_resolve_seed(value) -> int` — coerces to int; if `< 0` (or invalid) returns a fresh random seed = `int.from_bytes(os.urandom(6), "big") % _SEED_MAX`. **Seed convention:** seeds are ALWAYS resolved explicitly per call; the actual value used is returned so results are reproducible.
- `_coerce(btype, value)` — `number` → int if integral else float (None on failure); `boolean` → truthy string/bool; `seed` → `_resolve_seed`; else passthrough.
- `apply_bindings(defn, values) -> (patched_graph_copy, resolved_values)` — deep-copies the graph; for each input binding takes `values[key]` (falling back to the binding default), skips if None **unless** it's a seed (seeds always resolved, never sent as -1), coerces, and sets `graph[node_id]["inputs"][field]`. Returns the patched copy plus the dict of values actually injected. Image/video values must already be ComfyUI input filenames (the route uploads them first).
- `seed_node_ids(defn) -> List[str]` — node IDs of `seed`-type inputs (frontend reads the executed seed back from history via these).

**Output extraction:**
- `extract_outputs(history_outputs, output_bindings) -> {images, videos, texts}` — collects declared outputs from a ComfyUI history `outputs` dict into lists of `/view` URLs (via inner `_view_url`) + texts. Handles SaveImage (`images`), VHS_VideoCombine (`gifs`), SaveVideo (`videos`/`images`) — for video it checks `gifs`→`videos`→`images` and stops at the first populated key — and ShowText-style (`text`/`string`, list or scalar).

**Persistence (atomic JSON list file):**
- `_now_ms()`, `_atomic_write_json(path, data)` (same temp-file+`os.replace` pattern as storage.py; this helper is also reused by `feature_workflows.py`).
- `load_all(store_path) -> List[dict]` — returns [] if missing or on JSON/OS error (or if the top-level isn't a list).
- `get_by_id(store_path, wf_id) -> Optional[dict]`.
- `upsert(store_path, defn) -> dict` — create (no/unknown id → new `cwf_<hex12>` id, sets createdAt/updatedAt) or replace (existing id → preserves createdAt, bumps updatedAt). Caller must validate first.
- `delete(store_path, wf_id) -> bool` — False if nothing removed.

**Bundled templates:**
- `list_templates(templates_dir) -> List[dict]` — loads every `*.sbwf.json` in the dir (sorted), tagging each with `_template_file`; skips unparseable files.

---

## `G:\StoryBoard\backend\app\feature_workflows.py`

**Purpose:** Per-feature workflow SLOTS — every generation feature (image arches, video engines, editing, tools) can have a user-imported workflow dropped onto it in settings; the user binds the feature's required roles (logical params + output nodes) to nodes in THEIR graph via the visual binder. The role spec is GENERATED from `PARAM_MAP` + `STAGE_ROOTS` (the existing source of truth) so it can never drift from the built-in workflows. Framework-free.

**Status (per docstring):** STORE + VALIDATE + (as of the phase-7 runtime switch) runtime routing exists — a bound, `status: "ready"` slot makes `workflow.load_workflow`/`apply_param_map` use the user's graph. Builder stages never switch (see test_runtime_switch).

**Imports of note:** `PARAM_MAP` (param_maps), `STAGE_ROOTS` (config), and reuses `_atomic_write_json` (+ `load_all` as `_noop`, noqa) from `custom_workflows`.

**`SLOT_META: Dict[str, dict]`** — per-stage `{label, group, builder?}`. Groups: `arch-illustrious` (image_first/second/third), `arch-flux`, `arch-anima`, `arch-z-image`, `arch-krea2`, `ollama` (video_prompt), `video` (video_single/transition/ltx_chain/vid2vid), `wan-svi` (wan_svi_segment/chain_segment), `showcase` (showcase_first/second), `editing` (edit_*), `tools` (sam_segment, bg_remove, preprocess_*). **Builder stages** (marked `builder: True` — param injection goes through dedicated builders, so only output validation applies): `ltx_chain`, `wan_svi_segment`, `wan_svi_chain_segment`.

**`REQUIRED_ROLES: Dict[str, List[str]]`** — roles the routes ALWAYS inject; a bound workflow must map these. All image stages are direct-path (BranchingWildcard retired 2026-07-04) so prompt + LoRAs are first-class on every arch. Highlights:
- `image_first*`: `seed, resolved_prompt, lora_stack, output_prefix, save_latent_prefix`.
- `image_second*`: `...output_prefix, latent_filename`.
- `image_third`: `...output_prefix, input_image`.
- `video_prompt`: `source_image, keywords`; `video_single`/`video_transition`: `seed, positive_prompt, start_image`.
- `edit_*`: seed+source_image + (mask_image | edit_instruction | camera_prompt).
- tools (`sam_segment`, `bg_remove`, `preprocess_*`): `source_image`.
- `vid2vid`: `source_video, seed, positive_prompt`.
- `showcase_first`: `seed, positive_prompt, source_image`; `showcase_second`: adds `input_video, chunk_frames, chunk_length`.

**`_store_path()`** → `DATA_DIR/feature_workflows.json` (lazy import of DATA_DIR; monkeypatched by tests).

**Spec generation:**
- `DIRECT_PATH_ROLES = ["resolved_prompt", "lora_stack", "pose_image"]` — extra OPTIONAL roles offered on image stages beyond PARAM_MAP (resolved_prompt/lora_stack are now first-class PARAM_MAP roles too, kept here as a fallback; pose_image stays purely optional). Roles already in the stage's PARAM_MAP aren't duplicated.
- `slot_spec() -> List[dict]` — one entry per slot: `{stage, label, group, builder, params, outputs}`. `params` come from `PARAM_MAP[stage]` (skipping keys with empty targets), each `{key, required (∈ REQUIRED_ROLES), builtin: [{node_id, field}]}` (the built-in binding shown as the binder's example). For `image_*` stages it appends any missing DIRECT_PATH_ROLES as optional (`builtin: []`). `outputs` = `[{root} for r in STAGE_ROOTS[stage]]`.
- `spec_for(stage) -> Optional[dict]`.

**Validation:**
- `validate_binding(stage, record) -> List[str]` — record = `{graph, bindings: {param_key: [{node_id, field},...]}, outputs: {root: node_id}, name?}`. Checks: known stage; graph is a non-empty dict of API-format nodes; each binding key is a known role and maps to a non-empty target list; each target's node exists in graph, `field` is present, and is NOT a link (`isinstance(value, list)` → rejected as "a link, not a literal value"). **Builder slots skip the required-role check.** Each `spec.outputs` root must be assigned to an existing node.

**Persistence:**
- `load_store() -> dict` (`{}` on missing/corrupt/non-dict).
- `get_binding(stage) -> Optional[dict]`.
- `save_binding(stage, record) -> dict` — sets `stage`, `status="ready"` (bound+validated; runtime switch is live), `updatedAt` (ms), preserves createdAt on update. Caller must validate first.
- `delete_binding(stage) -> bool`.
- `summaries() -> dict` — slot state for the settings UI WITHOUT the (potentially large) graphs: per stage `{stage, name, status, updatedAt, nodeCount, boundRoles}`.

---

## `G:\StoryBoard\backend\app\wan_svi_builder.py`

**Purpose:** Template-based workflow builder for WAN SVI single-shot video generation. Loads `workflows/wan_svi_segment.json` (kijai WanVideoWrapper SVIPro graph) and configures it for a single anchor image. Also builds Gen-3 chain segments (segment_index ≥ 1) from `workflows/wan_svi_chain_segment.json`. Imports `PROJECT_DIR` from config.

**Scope / design (docstring):** The base template is **single-shot** — one anchor LoadImage, no separate end-frame node. Multi-shot chains (2+ different anchors) are NOT representable and `build_segment_workflows` raises for multi-shot input. Single-anchor EXTEND is supported via the chain template: it keeps the same anchor, appends a new segment continuing from the previous segment's saved latent (node 2319) + combined video, joined by a **last-5-frames overlap blend**. Per segment the pose LoRA (via wildcard) and prompt change; continuity rides the latent + overlap. In single-shot mode both `first_frame`/`last_frame` resolve to the anchor image (no separate end-frame path).

**Key node IDs (wan_svi_segment.json, documented in module docstring):** 2315 LoadImage (anchor), 2320 ImageResizeKJv2 (width/height), 660 WanVideoTextEncode (positive+negative prompt), 2316 WanVideoSVIProEmbeds (num_frames, motion_latent_count), 664 INTConstant "Steps" (total), 651 INTConstant "Split" (high/low boundary), 665 CreateCFGScheduleFloatList (cfg start/end), 1884 rgthree Seed (wildcard/seed), 2049 WanVideoSamplerv2 (high-noise seed), 2051 WanVideoSamplerv2 (low-noise seed), 662/663 WanVideoModelLoader (high/low UNET), 2318 WanVideoVAELoader, 646 LoadWanVideoT5TextEncoder, **30 VHS_VideoCombine** (frame_rate/crf/filename_prefix — video output).

**`WAN_SVI_DEFAULTS`** (in THIS module — the authored template defaults, distinct from config's WAN_SVI_DEFAULTS): `{length: 81 (num_frames, must be 4n+1), width: 1280, height: 720 (hardware cap ≤1280x720), steps_total: 8 (node 664), split_step: 4 (node 651), cfg_scale_start: 2.0, cfg_scale_end: 1.0 (node 665), motion_latent_count: 2 (node 2316), frame_rate: 16, crf: 19 (node 30), high_noise_unet: "DasiwaWAN22I2V14BTruevision_boundbiteHighV10.safetensors", low_noise_unet: "...LowV10.safetensors", vae_name: "wan_2.1_vae.safetensors", t5_name: "umt5-xxl-enc-bf16.safetensors"}`.

**`DEFAULT_NEGATIVE_PROMPT`** — a Chinese+English negative prompt from the reference workflow.

**Paths:** `_TEMPLATE_PATH` = `workflows/wan_svi_segment.json`; `_CHAIN_TEMPLATE_PATH` = `workflows/wan_svi_chain_segment.json`.

**Loaders:** `_load_template()`, `_load_chain_template()` — read the JSON templates. Chain-template docstring notes the 4 added nodes: **2322 LoadLatent** (prev latent), **2323 ImageBatchExtendWithOverlap** (overlap=5 blend), **2325 VHS_LoadVideo** (prev combined video), **2326 VHS_VideoCombine** (grown combined clip).

**`_set(graph, nid, key, val)`** — guarded setter: sets `inputs[key]=val` only if node + its inputs dict exist; a renamed/removed node degrades to "leave the authored value" rather than KeyError.

**`_configure_single(graph, anchor_img, prompt, neg, s, seed, wildcard=None, video_prefix="SB_svi/segment_000", endframe_int_node="2323")`** — configures the single-shot graph in place:
- 2315 image = anchor; 2320 width/height.
- **BranchingWildcardNode inputs** (must always be injected, possibly `""`, or the node errors): 2312 PATH, 2004 MAPPING, 2313 HIGH lora mapping, 2314 LOW lora mapping. (Wildcard nodes 1899 HIGH / 2311 LOW resolve a tag `path` against `mapping` and emit the per-tag WAN LoRA stack for each noise model.)
- 660 positive/negative prompt; 2316 num_frames + motion_latent_count; 664 total steps; 651 split step; 665 cfg start/end.
- **Seeds:** 1884 (wildcard), 2049 (high sampler), 2051 (low sampler) all set to the same base `seed` for reproducibility.
- 662/663 UNET, 2318 VAE, 646 T5.
- 30 frame_rate/crf/filename_prefix (`video_prefix`).
- **End-frame extraction:** if `endframe_int_node` is set, its `value = length - 1` (the ImageFromBatch+ node reads index num_frames-1 = the last decoded frame; SaveImage writes it). The Int feeding that index differs per template — **base 2323 / chain 2329** — pass None to skip.

**`_configure_chain_segment(graph, anchor_img, prompt, neg, s, seed, prev_latent, prev_video, wildcard=None, video_prefix="SB_svi/segment_001", combined_prefix="SB_svi/combined_001")`** — calls `_configure_single(..., endframe_int_node="2329")` (chain uses 2329 for the end-frame Int, NOT 2323 which is the overlap-blend node here), then:
- 2322 LoadLatent `latent = prev_latent`; 2325 VHS_LoadVideo `video = prev_video`.
- **Forces 2316 motion_latent_count = 1** (the chain wires SVIProEmbeds.prev_samples, which expects a single motion latent — overriding the single-shot default of 2).
- 2326 (grown combined clip) frame_rate/crf/filename_prefix (`combined_prefix`).
- `prev_latent`/`prev_video` must already be in ComfyUI input/ (the route downloads each from /view and re-uploads before queuing).

**The node-2322 base/chain collision GOTCHA (critical):** Node **2322 exists in BOTH templates but is a DIFFERENT node** — `ImageFromBatch+` (end-frame extraction) in the base template vs `LoadLatent` (continuity) in the chain template. So 2322 can't be used to tell the templates apart. Correspondingly the end-frame Int node differs: **base = 2323, chain = 2329** (and in the chain, 2323 is the overlap-blend node and must NOT receive a spurious `value`). `test_wan_svi_builder.py` locks all of this in.

**`build_segment_workflows(shot_filenames, segment_prompts, negative_prompt=None, seed=0, settings=None, single_shot_mode=None, segment_lengths=None, wildcard=None, segment_index=0, prev_latent=None, prev_video=None) -> List[dict]`** — the public entry:
- Merges `settings` over `WAN_SVI_DEFAULTS`; `neg` = override or DEFAULT_NEGATIVE_PROMPT.
- **Raises ValueError** if `single_shot_mode` is falsy ("Multi-shot WAN chain is not supported... single-shot only") or if no images.
- Uses `segment_prompts[0]` and `shot_filenames[0]`; if `segment_lengths[0]` present it overrides `length`.
- `segment_index >= 1` (chain): requires BOTH `prev_latent` and `prev_video` (else ValueError); deep-copies the chain template and calls `_configure_chain_segment` with `video_prefix=f"SB_svi/segment_{i:03d}"`, `combined_prefix=f"SB_svi/combined_{i:03d}"`.
- `segment_index == 0` (base): deep-copies the base template, `_configure_single(..., video_prefix="SB_svi/segment_000")`. The base segment's own clip (node 30) is the "combined" video for segment 0, and it SaveLatents (2319) so segment 1 can continue.
- Returns a list with the single configured graph.

**`wildcard` dict keys:** `path`, `mapping`, `lora_mapping_high`, `lora_mapping_low` (BranchingWildcardNode inputs).

---

## `G:\StoryBoard\backend\app\ltx_chain_builder.py`

**Purpose:** Template-based workflow builder for LTX 2.3 sequenced video. Loads `workflows/ltx_chain.json` and injects num_images + per-image insert_frame/strength (LTXSequencer), image paths (MultiImageLoader), prompt, seed, dimensions, frame count, etc. **Unlike WAN SVI (per-segment), LTX runs a SINGLE denoise pass over the full video length with shot images as guide keyframes.** Imports `PROJECT_DIR`.

**Custom nodes required (docstring):** WhatDreamsCost-ComfyUI (`MultiImageLoader`, `LTXSequencer`) + core LTX nodes (LTXVConditioning, EmptyLTXVLatentVideo, etc.).

**`LTX_CHAIN_DEFAULTS`** = `{frame_rate: 24, cfg: 1.0, segment_frames: 73 (frames per segment between two shots), sigmas: "1.0, 0.995, 0.99, 0.9875, 0.975, 0.65, 0.28, 0.07, 0.0", width: 1920, height: 1088, img_compression: 0, preview_rate: 8, nag_scale: 11, nag_alpha: 0.25, nag_tau: 2.5, vae_tile_size: 512, vae_overlap: 64, vae_temporal_size: 2048, vae_temporal_overlap: 8}`.

**`DEFAULT_NEGATIVE_PROMPT`** — English list (text, subtitles, logo, low quality, distorted, bad anatomy, oversaturated, pixelated, low resolution, grainy, compression/jpeg artifacts, glitches, watermark, signature, copyright).

**`_TEMPLATE_PATH`** = `workflows/ltx_chain.json`; `_load_template()` reads it.

**`build_ltx_chain(shot_filenames, prompt, negative_prompt=None, seed=0, settings=None, segment_lengths=None, single_shot_mode=None) -> Dict[str, Any]`:**
- Merges `settings` over defaults; `neg` = override or default. **Raises ValueError** if no shots.
- **Frame-position math:** For 1 shot, `total_frames = segment_lengths[0]` or `segment_frames`, and `frame_positions = [0]` (or `[total-1]` when `single_shot_mode == "last_frame"`). For N shots: builds `seg_frames` (per adjacent-shot span, using `segment_lengths[i]` or `segment_frames`), `total_frames = sum(seg_frames)`, and `frame_positions = [0]` then cumulative-1 after each span (guide keyframe positions).
- Deep-copies the template and injects by **node ID** (numeric string IDs unless noted):
  - 121 positive prompt text; 110 negative prompt text.
  - 115 `noise_seed` = seed.
  - 112 `value` = total_frames.
  - 108 width/height.
  - 129 `value` = float(frame_rate); 130 `value` = frame_rate.
  - 128 cfg.
  - 164 sigmas.
  - 222 (if present) nag_scale/nag_alpha/nag_tau.
  - 220 (if present) preview_rate.
  - 126 VAE decode: tile_size/overlap/temporal_size/temporal_overlap.
  - **`multi_image_loader`** (string key node): `image_paths` = shot_filenames joined by newlines; width/height/img_compression.
  - **`ltx_sequencer`** (string key node): `num_images` = num_shots, `frame_rate`. Clears any template `insert_frame_*`/`strength_*` keys, then sets **1-based** `insert_frame_{i}` = frame_positions[i-1] and `strength_{i}` = 1.0 for each shot.
- Returns the single configured graph (NOT wrapped in a list, unlike wan builder).

**Note:** This builder indexes graph nodes with bare `graph["121"]["inputs"][...]` (no guarded `_set` like the WAN builder), so a renamed/removed core node would KeyError — only 222 and 220 are guarded behind `if in graph`.

---

## Backend tests

Located in `G:\StoryBoard\backend\tests\`. Each is a standalone runner (executable directly or via pytest) — most print `PASS/FAIL` and `sys.exit(1)` on failure.

**`test_krea2.py`** — Verifies the Krea 2 arch (the first fully direct-path arch, no BranchingWildcard). Asserts registration (`image_first_krea2`/`image_second_krea2` in WORKFLOW_FILES; STAGE_ROOTS `["110"]`/`["109"]`; PARAM_MAP entries are the K2 maps), that `queue.py`/`refine.py` map `"krea2" → "_krea2"` suffix and call `ensure_seed` (plain KSampler rejects negatives), and that queue.py uploads `/view` conditioning maps (depth_image + pose_image). Confirms the seed convention (`ensure_seed(-1)` → real seed, explicit passes through). Validates the bundled K2 firstpass/secondpass JSONs against the param maps (every target node+section exists), that they're BW-free, and loader/sampler settings: CLIPLoader type `krea2` (node 84), Turbo UNET default (node 83), Qwen Image VAE (node 85), beta scheduler + cfg 1 (node 61), firstpass full denoise/12 steps, refine denoise 0.55 / 1.5× latent upscale sampling the upscaled latent. Also verifies the **depth Control-LoRA branch** via `strip_krea2_control`: with a depth_image the branch is kept (sampler reads control model 205; encode node 203 grayscale/per_image_minmax; 204 = `depth-control-lora.safetensors`), and without depth the branch is stripped (sampler rewired to node 37; nodes 202-205 removed; LoRA chain 37/90 untouched). Confirms `fill_lora_stack_node` fills the CR LoRA Stack (node 90) slots with on/off switches.

**`test_sam_params.py`** — Verifies `build_sam_params` and `strip_conditioning_for_points` in `routes/sam.py` for SAM3 split requests. Empty body → source image only; prompt trimmed and whitespace-only omitted; multi-concept prompt kept verbatim; positive/negative points serialized to a JSON **string** with rounded int coords; empty point lists omitted; `threshold`/`individual_masks` coerced to float/bool with 0/False still injected but absent knobs staying absent (workflow defaults win). `strip_conditioning_for_points`: pins WITHOUT an explicit prompt strip the SAM3_Detect `conditioning` link (pins pick ONE subject); pins WITH a prompt keep it; no pins → untouched; negative-only pins also strip; non-SAM3 nodes untouched. Also checks the bundled `sam_segment.json` wiring: InvertMask (node 6) reads SAM3_Detect masks (node 4) and JoinImageWithAlpha (node 5) reads the INVERTED mask; coords absent from the bundled graph; `individual_masks` on by default.

**`test_runtime_switch.py`** — Verifies the phase-7 runtime switch in `app/workflow.py`. When a feature slot has a `status: "ready"` bound workflow, `load_workflow` returns the user's (renumbered) graph and `apply_param_map` injects through their bindings (node 41, not the bundled node 1). `load_workflow` must **deep-copy** so a mutated result can't poison the store on the next load. Unbound stages fall back to the built-in PARAM_MAP; **builder stages never substitute graphs at runtime** (`get_active_binding("ltx_chain")` is None even with a record); a non-`ready` (draft) binding is ignored. Also tests `fill_lora_stack_node` (CR LoRA Stack: fills slots, switches unused slots Off, honors slot count / non-stack nodes) and that `lora_stack` bindings route through fill; asserts direct-path roles (`resolved_prompt`, `lora_stack` required; `pose_image` optional) on image specs post-BW-retirement and that new stages (preprocess_*, vid2vid) are registered in PARAM_MAP + slot spec.

**`test_custom_workflows.py`** — Verifies `app/custom_workflows.py` (loaded directly from file so it runs without fastapi/httpx). Validation: a valid definition passes; missing name/graph flagged; bad input bindings caught (duplicate key, bad type, missing node, missing field); at least one output required + bad kind flagged; a UI-format graph (`{nodes, links}`) rejected for missing `class_type`. Binding application: values injected + number coerced with the original defn untouched (deep copy); **seed -1 resolved explicitly to a real ≥0 seed and reported back** for reproducibility; a fixed seed passes through; missing values fall back to binding default then baked-in workflow value (seed default -1 still resolves); `seed_node_ids` returns the seed node IDs. Output extraction: images/videos(gifs)/text collected into `/view` URLs + strings, missing nodes safe. Persistence: upsert→load→get→delete roundtrip keeps id/createdAt, leaves no `.tmp.` files (atomic), corrupt store → empty list, `list_templates` reads only `*.sbwf.json` and tags `_template_file`.

**`test_feature_workflows.py`** — Verifies `app/feature_workflows.py`. Spec generation: `slot_spec()` covers exactly `SLOT_META` keys; a consistency guard asserts every curated `REQUIRED_ROLES` role is an actual injectable PARAM_MAP param with non-empty targets (catches typos/param-map drift); the `image_first` spec shape (seed + save_latent_prefix present, `positive_prompt` excluded because its built-in targets are empty, required set == REQUIRED_ROLES, outputs == STAGE_ROOTS, seed builtin = node 82 field seed); builder slots (`ltx_chain`, `wan_svi_segment`) marked `builder: True`, `image_first` not. Validation: valid SAM record passes; unknown stage message; missing required role flagged; a **link field** (`["1",0]`) rejected as not bindable; unknown role and unknown output node flagged; missing output flagged; a **builder slot needs only outputs** (no required-role check). Persistence: save→get→delete roundtrip (status `ready`, createdAt set, summaries omit the graph, update keeps createdAt).

**`test_media.py`** — Verifies the pure logic of `app/media.py` (loaded directly from file, no fastapi dep). `parse_ffmpeg_info` on real WAN (832x480, 16fps, duration 5.06 → 81 frames) and LTX-with-audio (1920x1080, 30fps, 10.03 → 301 frames) stderr; fractional fps (23.976 → 96 frames over 4s) and tbr-fallback (24 tbr → 24fps → 1440 frames over 60s); garbage input → all-None dict. `build_concat_list` escapes quotes (`it's` → `it'\''s`) and ends with newline. `frame_to_seconds`: 0→0.0, 32@16fps→2.0, 30@23.976≈1.2512, and **fps=0 raises ValueError**.

**`test_proxy_view.py`** — Verifies the ComfyUI `/view` proxy (`app/routes/proxy.py`) using in-file fakes (FakeRequest/FakeResp/FakeClient) — locks in the looping-video connection-exhaustion fix. The client's `Range` header is forwarded upstream and the upstream 206 + range headers (Content-Range/Accept-Ranges/Content-Length) are propagated back, body passes through unchanged, and the upstream response is closed after streaming. A no-Range request forwards no Range, passes 200 through, and still advertises `Accept-Ranges: bytes`. Streamed media uses **no read timeout** (`timeout.read is None`). An unreachable ComfyUI (ConnectError) returns **502**. Ships a minimal monkeypatch shim so it runs without pytest.

**`test_wan_svi_builder.py`** — Verifies `app/wan_svi_builder.py`. Template integrity: base template contains the expected kijai node IDs plus BranchingWildcardNode (1899/2311) + its text inputs (2312/2004/2313/2314) + end-frame nodes (2322/2323/2324); chain template contains SaveLatent 2319 + the 4 chain nodes (2322/2323/2325/2326) + chain end-frame nodes (2327/2328/2329). Single-shot injection lands params on the correct new nodes (anchor 2315, resolution 2320, prompt 660, frames 2316, steps 664/651, seeds 2049/2051, output 30); defaults stay within the 1280x720 HW ceiling and length 81; `segment_lengths` overrides num_frames; default vs custom negative prompt; model paths inject to 662/663. Wildcard injection into 2312/2004/2313/2314, defaults to `""` when omitted, and the base seed is shared across 1884/2049/2051. **Multi-shot raises ValueError.** Gen-3 chain: segment 0 uses the base template (no 2325/2326; node 2322 is `ImageFromBatch+`, prefix segment_000); segment 1 uses the chain template and injects prev_latent→2322 / prev_video→2325, forces motion_latent_count=1, prefixes segment_001/combined_001; segment ≥1 requires BOTH prev artifacts; wildcard + segment_lengths respected. **End-frame Int:** base sets node 2323 = length-1 (SaveImage 2324 present); chain sets node 2329 = length-1 (SaveImage 2328) and leaves 2323 (overlap node) untouched.

**`test_wan_svi_preview.py`** — Verifies WAN SVI streams ANIMATED previews. `comfy_client.queue_prompt` emits the VHS flag (`extra_data.extra_pnginfo.workflow.extra.VHS_latentpreview is True`) when `animated_preview=True` and omits `extra_pnginfo` by default. The `/api/video/wan-svi-chain` route (`video_mod.api_wan_svi_chain`, exercised with monkeypatched upload/build/queue) queues with `animated_preview=True` and returns `stage == "wan_svi_segment"`. Output-node selection + chain prev-artifact wiring: segment 0 → `stage wan_svi_segment`, `combined_node`/`output_node` = "30", `latent_node` = "2319"; segment 1 → uploads prev latent+video, `stage wan_svi_chain_segment`, combined/output_node = "2326", latent_node = "2319", builder gets the uploaded prev names; segment 1 without prev artifacts → **400**. Also asserts `video_mod._SEED_MAX <= 2**50` (rgthree Seed node 1884 rejects seeds > 2^50) over 2000 random samples.

**`test_video_prompt_ctx.py`** — Verifies the Ollama context fix for the `video_prompt` workflow (vision prompts were truncated because OllamaOptionsV2 ran with `enable_num_ctx=false` so num_ctx was ignored and Ollama fell back to 4096, while `think=true` filled that window with a reasoning trace). Asserts the workflow JSON itself: node 7 `enable_num_ctx is True` and `num_ctx >= 8192`, and node 8 `think is False`. `num_ctx` is configurable through the param map (`PromptGenParams(ollama_enable_num_ctx=True, ollama_num_ctx=12000)` → node 7 num_ctx 12000). Defaults flow through like the route (seed PROMPT_DEFAULTS dict → apply). `PROMPT_DEFAULTS` present & sane (`ollama_enable_num_ctx True`, `ollama_num_ctx >= 8192`). Regression: existing mappings (temperature/seed/enable_seed) still work and **None values do not overwrite** baked-in JSON defaults (`apply_param_map` skips unset fields).

---

## Cross-cutting conventions (summary)

- **Seed handling:** `-1`/negative means "randomize." Never sent to ComfyUI as -1 — resolved explicitly per call and reported back. `utils.ensure_seed` uses `time_ns() & 0x7FFFFFFF`; `custom_workflows._resolve_seed` uses `os.urandom(6) % (2**50-1)` (rgthree Seed node caps at 2^50). Sampler passes in a segment share one base seed.
- **Atomic JSON writes:** every persistence layer (storage.py, custom_workflows.py, feature_workflows.py) writes to `<path>.tmp.<pid>` then `os.replace()` — no partial-file corruption; leaves no temp files.
- **Portability (public-release rule):** media.py uses whichever ffmpeg is on PATH or the imageio-ffmpeg fallback and degrades with a clear message; deps unpinned; ComfyUI URL + preview method configurable via env/headers.
- **Per-request overrides:** `x-comfyui-url` (target instance), `x-comfyui-client-id` (shared WS channel for concurrent jobs), `x-comfyui-preview-method` (latent preview).
- **Builder vs param-map stages:** image/edit/tool stages inject via `PARAM_MAP` + `STAGE_ROOTS`; the WAN SVI and LTX chain stages are `builder: True` and inject via their dedicated builders (only output validation applies in feature slots; runtime switch never substitutes their graphs).
