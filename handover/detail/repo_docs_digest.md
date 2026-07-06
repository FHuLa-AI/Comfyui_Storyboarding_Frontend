# Repo Docs Digest — StoryBoard project documentation

Exhaustive structured digest of the project's own docs, produced as source material for the master handover. Seven documents covered. Nothing intentionally omitted. Each section preserves specific node ids, file names, arch names, function names, and every item flagged unfinished/planned/abandoned/pending/next/TODO/open. A consolidated "UNFINISHED / PLANNED / ABANDONED" section appears at the end.

---

## 1. `G:\StoryBoard\README.md`

**What it is:** The project's top-level README — product overview, feature list, architecture map, requirements, setup, usage, generation-pipeline description, data model / storage keys, backend API table, BranchingWildcard mapping format, and workflow-customization docs. Header explicitly warns: "EARLY WIP EXPECT ANYTHING TO CHANGE/BREAK".

### Overview / positioning
- SB Studio (aka StoryBoard) = local-first studio for AI-generated visual stories. Define reusable **entities** (styles, characters, locations, actions); develop characters with A-Poses, reference sheets, multi-view contact sheets, animated **showcase videos**; compose into **storyboard shots** with multi-step image refinement, video generation, image editing, and Ren'Py visual-novel export. All driven by ComfyUI.
- Two-part app, runs entirely on the user's machine:
  - **Frontend** — vanilla-JS single-page app, no build step, under global `window.SB` namespace. Data stored locally in browser via IndexedDB-backed store (`SB.db`).
  - **Backend** — FastAPI server that *also serves the frontend*. Loads ComfyUI workflow JSON, injects parameters, queues jobs, proxies the ComfyUI WebSocket, handles exports. One server, default port **9000**, hosts both UI and API.
- Prompt assembly built on the **BranchingWildcard** ComfyUI node (StableVibrations/Comfyui-BranchingWildcard): entities combined into a hierarchical mapping resolved at generation time, with explicit path for deterministic selection.
- App is **architecture-aware**: each entity carries per-architecture render profiles (Illustrious/SDXL, Flux, Anima, Z-Image), backend selects matching image workflow per arch. (Note: Krea2 is a fifth arch per later docs, but README lists four here.)

### Key Features
- **Entities & prompting:** Entity library (Styles, Characters, Locations, Actions), each with image and video/motion prompts, **canonical traits** (arch-neutral description driving prompt drafting), per-architecture render profiles, image/WAN LoRAs, optional checkpoints. **Branching characters** via `parentId` + child tags (e.g. `kael` → `kael_battle`), variants inherit parent traits. **BranchingWildcard integration** — all entities feed one BW node through combined mapping string + explicit path.
- **Character development (character panel):** three tabs — **Showcase · Ref Sheet · Training**.
  - *Showcase*: two-pass WAN video animating character through varied scenes. Pass 1 = low-res preview to review; Pass 2 = upscale/refine to final clip. Prompt written from free-text action/type field + canonical traits via a local vision LLM (gender inferred from traits). Each multi-view contact sheet keeps its **own** showcase video.
  - *Ref Sheet*: per-cell sheet of reference angles (front, sides, back, ¾, above) plus showcase angles and dedicated **A-Pose** cell. Each view can be generated with and without background (both stored, per-cell toggle), enlarged in lightbox, or filled from gallery.
  - *Multi-view contact sheet*: face-front, face-side, full-body + reference composited into the sheet feeding the showcase. Ref Sheet and Multiview are two views of the **same sheet** — share selected source and common cells; switching selected sheet swaps both.
  - *Training*: batch-generate a training-data set (compositions / angles / styles / actions / locations axes) with captions, exportable as ZIP.
- **Storyboard:** Projects & shots; each shot references one entity per type, renders as a visual card. **3-step image pipeline**: base generation (with latent saving) → upscale + face/hand detail → iterative upscale. **Image editing**: instruct edit, inpaint (mask), camera-angle (3D picker), color-paint, outpaint, SAM segment, background removal (Qwen-Image-Edit). **Video**: single-shot and transition clips (LTX), multi-shot **WAN-SVI** and **LTX** chains, plus character showcase (WAN). **Ren'Py export**: emit `.rpy` script with assets organized into backgrounds / character sprites / CG scenes.
- **Platform:** Real-time preview (backend-proxied ComfyUI WebSocket streams progress + preview frames; animated previews loop). Unified asset registry (all generated media in one project-scoped registry with Ren'Py-aware metadata). Local-first storage (`SB.db` / IndexedDB, no account/cloud).

### Architecture map (full tree in README)
- `backend/` — FastAPI server (also serves frontend):
  - `main.py` (entry: uvicorn on :9000, opens browser)
  - `app/__init__.py` (app factory: CORS, no-cache static, mounts frontend), `config.py` (workflow paths, stage roots, defaults), `models.py` (Pydantic request models), `workflow.py` (load workflow JSON + inject params), `comfy_client.py` (ComfyUI HTTP API wrapper), `param_maps.py` (node-level param maps per workflow), `wan_svi_builder.py` (WAN-SVI multi-shot chain graphs), `ltx_chain_builder.py` (LTX multi-shot chain graphs), `storage.py` (server-side storage helpers), `utils.py` (URL extraction, seed helpers)
  - `app/routes/`: `system.py` (/api/health, /api/system-ping, /api/view), `config.py` (/api/config), `queue.py` (/api/queue), `run.py` (/api/run legacy queue+poll), `interrupt.py` (/api/interrupt, /api/queue/cancel), `history.py` (/api/history/{prompt_id}), `refine.py` (/api/refine, /refine/step2, /refine/step3), `video.py` (single, transition, wan-svi-chain, ltx-chain, showcase/pass1+2, prompt), `edit.py` (inpaint, instruct, camera, color-paint, outpaint, translate-zh, draft_prompt), `sam.py` (/api/sam/segment, /api/edit/remove-bg), `export.py` (/api/export/renpy, /api/export/training-data), `proxy.py` (/api/comfyui/view), `thumbnail.py` (/api/comfyui/thumb), `ws_proxy.py` (/ws/comfyui WebSocket proxy)
- `frontend/` — vanilla JS SPA, no build step:
  - `index.html` (app shell + ordered `<script>` tags), `styles.css` (all styling, dark/light), `src/storage.js` (SB.db IndexedDB k/v + cache), `config.js` (ENTITY_TYPES + FEATURES nav), `state.js` (entities/projects/shots/settings CRUD, entity media model, migrations), `seed-data.js` (first-run seed entities), `showcase-data.js` (showcase prompt presets + buildPrompt helpers), `api.js` (backend/ComfyUI URL helpers, connection test), `comfy-ws.js` (shared WebSocket client: progress/preview/complete), `jobs.js` (centralized job manager + universal resume), `assets.js` (unified asset registry + Ren'Py manifest), `mappings.js` (BranchingWildcard mapping/path builders + arch helpers)
  - `src/ui/`: `dom.js`, `icons.js`, `settings.js`, `forms.js`, `panels.js`, `entity-panels.js`, `storyboard-panels.js`, `gallery.js`, `image-detail.js`, `quick-gen.js`, `gen-helpers.js`, `shot-generate.js`, `shot-detail.js`, `shot-video.js`, `shot-wan-svi.js`, `shot-edit.js`, `shot-quick-convert.js`, `entity-tools.js`, `character-views.js`, `showcase.js`, `training-tools.js`, `wildcard-io.js`, `camera-control-3d.js`
- `workflows/` — ComfyUI workflow JSON (API format): `image_firstpass[_flux|_anima|_zimage].json`, `image_secondpass[_flux|_anima|_zimage].json`, `image_thirdpass.json`, `video_single.json`/`video_transition.json`, `wan_svi_segment.json`/`wan_svi_chain_2shot.json`/`wan_svi_chain_3shot.json`, `ltx_chain.json`, `wan_showcase_1st.json`/`wan_showcase_2nd.json`, `video_prompt.json` (Ollama vision → prompt), `edit_instruct[_nolora].json`/`edit_inpaint.json`/`edit_camera.json`/`edit_outpaint.json`

### Requirements
- Backend: Python 3.10+; `pip install fastapi uvicorn httpx pydantic`.
- ComfyUI custom nodes: BranchingWildcard (required), ComfyUI-VideoHelperSuite, LTX-Video + WAN video nodes, ComfyUI-Impact-Pack (face/hand detailing), Qwen-Image-Edit-2511 nodes, ComfyUI-KJNodes (resize/super-res), an Ollama vision node + local Ollama model (video/showcase prompt gen), a background-removal/SAM workflow (segment + remove-bg).
- Frontend: no build step; only external dependency is Three.js (CDN, for 3D camera picker).

### Setup
1. Start ComfyUI (default `http://127.0.0.1:8188`).
2. Start SB Studio: `cd backend`, `python -m uvicorn main:app --host 0.0.0.0 --port 9000`; opens `http://127.0.0.1:9000` automatically.
3. Configure via Settings: ComfyUI URL, model/checkpoint per arch, node IDs, path tokens.
- Note: the "Offline/Online" pill is best-effort and can read "Offline" even when ComfyUI is reachable; real test is whether a generation runs.

### Usage
- Entities: pick category from bottom dock; fill form (name, wildcard tag, image prompt, video/motion prompt, canonical traits, render profiles per arch, LoRAs, optional checkpoint); use Quick image to test-render via a BranchingWildcard path.
- Character panel: Ref Sheet (generate A-Pose cell first — it's the base other views derive from — then reference/showcase angles; source thumbnail picks/changes shared source; ✂ makes no-bg version). Showcase (build/refresh multi-view contact sheet → type action/type phrase → Generate prompt (canonical traits) → Generate Showcase → review Pass 1 → Continue to Pass 2; `‹ x/N ›` control switches sheets). Training (set count/axes/caption template, generate batch, export ZIP).
- Storyboard: create/select project, add shots (entity picks + Ren'Py fields); shot's **(+)** generates; shot detail refines (steps 2/3), edits, or generates video; adjacent shots with images expose transition control; multi-shot WAN-SVI/LTX chains for sequences.
- Ren'Py export: builds `.rpy` script + downloads assets into `game/images/{bg,characters,cg}` by render mode.

### Generation pipeline & jobs
- Flow: `UI action → build BranchingWildcard mapping + path → POST /api/<workflow> → backend loads workflow JSON, injects params via param_maps → POST to ComfyUI queue → { prompt_id } → SB.jobs.start(...) → SB.comfyWs.track() over proxied WebSocket → onProgress/onPreview update inline + floating mini-preview → onComplete → fetch /api/history → extract output → save to assets/shot/sheet`.
- **Universal resume:** active jobs persist to `bw_active_jobs`. On reload, `SB.jobs.restore()` re-attaches WebSocket tracking + rebuilds a navigation descriptor (`job.meta._returnTo`) so mini-preview reappears, click-navigates to correct view, result saves to right slot. Showcase passes additionally persist in-progress phase + active prompt so `SB.showcaseUI.resumeActive()` reconnects and finalizes by polling history.

### Data model & storage
- All data in browser via `SB.db` (IndexedDB-backed + in-memory cache); `SB.db.init()` warms cache on boot before state/resume.
- Entity (character) shape: `{ id, name, tag, desc1, desc2, notes, canonical, profiles: [{arch, default, ...}], checkpoint, imageLoras, wanLoras, childTags, parentId, aPosePrompt, media: { aposes: [{url, sourceUrl, prompt, createdAt}], activeAPoseIdx, charViewsSheets: [{id, source, sheetUrl, refSheetUrl, views: {key: {url, urlNoBg, kind, ...}}, createdAt}], activeCharViewsIdx } }`. Ref Sheet + Multiview share one sheet object: `sheetUrl` = multi-view contact sheet (consumed by showcase), `refSheetUrl` = reference-grid composite, `views[...]` cells shared across both.
- Storage keys: `bw_entities_{type}`, `bw_assets_{projectId}`, `bw_projects`, `bw_active_project`, `bw_shots_{projectId}`, `bw_scene_rosters_{projectId}`, `bw_settings`, `bw_active_feature`, `bw_active_entities`, `bw_active_jobs`, `bw_showcase_{entityId}_{sheetIdx}`, `bw_refsheet_{entityId}`, `bw_viewjob_{promptId}`.

### Backend API table
All endpoints accept `x-comfyui-url` header override. Endpoints: GET `/api/health`,`/api/system-ping`; GET `/api/config`; GET `/api/history/{prompt_id}`; GET `/api/view`,`/api/comfyui/view`,`/api/comfyui/thumb`; POST `/api/queue` → `{prompt_id}`; POST `/api/run` (queue+poll legacy); POST `/api/interrupt`,`/api/queue/cancel`; POST `/api/refine`,`/api/refine/step2`,`/api/refine/step3`; POST `/api/video/single`,`/api/video/transition`; POST `/api/video/wan-svi-chain`,`/api/video/ltx-chain`; POST `/api/video/showcase/pass1`,`/pass2`; POST `/api/video/prompt`; POST `/api/edit/instruct`,`/inpaint`,`/camera`,`/color-paint`,`/outpaint`; POST `/api/edit/remove-bg`,`/api/sam/segment`; POST `/api/edit/translate-zh`,`/api/draft_prompt`; POST `/api/export/renpy`,`/api/export/training-data`; WS `/ws/comfyui`.

### BranchingWildcard mapping format
- BW parser only processes lines containing `>`. Each line defines parent→child; descriptions attach with `:`. Rules: (1) lines without `>` ignored; (2) `tag:desc1` or `tag:desc1:desc2` (desc1=image, desc2=video/motion); (3) children right of `>`, separated by `|`; (4) leaf descriptions must appear inline as children — standalone definition lines skipped; (5) frontend sends explicit path (e.g. `Styles>cinematic>Full>side>alice>walking>PARK`); node concatenates all descriptions along the path.

### Workflow customization
- Files in `workflows/` are standard ComfyUI API-format exports. Customize: build in ComfyUI → Save (API Format) → replace JSON → update node IDs in Settings + mapping in `backend/app/param_maps.py` if changed. Backend injects params by node-ID path (e.g. node `"82"` → `inputs.seed`).
- **Per-feature workflows:** every feature section in Settings (each image arch, LTX video, WAN SVI, showcase, editing, tools) shows workflow slot chips. Drop a ComfyUI API-format export → visual map opens, required connections pre-wired by smart suggestion, remainder bound by tapping amber chip then the node. Bound slots show green ✓ ("ready"). Bindings live in `backend/data/feature_workflows.json`; role specs generated from `backend/app/param_maps.py`.
  - **NOTE — internal inconsistency within the README:** one paragraph says "The runtime switch — generation actually using your bound workflow instead of the bundled one — is the next milestone; until then bindings are stored and validated." A *later* paragraph in the same section says "Bound slots are **live at runtime**: once a slot shows the green ✓, generation for that feature runs YOUR workflow... (chain-builder slots — LTX chain, WAN SVI — are store-only for now)." Per the handovers, runtime switch (phase 7) DID ship; the "next milestone" wording is stale text. Chain-builder slots (LTX chain, WAN SVI) remain **store-only**.
- **Multiple characters per shot:** on the Board, tap a character card to make them the shot's star; hover a card and tap **+** corner to add extras (numbered badges = order). Every character's prompt + LoRA stack applied; chips show full cast; video prompts include everyone. Old shots keep working (legacy single-character field read as cast of one).
- **Editor (timeline v1):** Editor dock feature assembles clips into a film — tap clips in bin to add to frame-proportional timeline, drag to reorder, preview with frame-accurate counter, **Export film** (ffmpeg concat — stream-copy when codecs match, re-encode fallback). Clip metadata (fps/frames/duration) probed automatically by media service (`/api/media/probe|frame|concat`); ffmpeg found on PATH or via `pip install imageio-ffmpeg`.
- **Reference preprocessing + vid2vid:** `POST /api/preprocess/{pose|depth|lineart|canny}` extracts guidance maps from a reference image (bundled starters require `comfyui_controlnet_aux`; swap via feature slots). `POST /api/video/vid2vid` restyles a video through a user-supplied workflow — bind to the Vid2vid slot in Settings.
- **Custom workflows (import your own — "app mode" style):** import ANY ComfyUI workflow and run it from inside SB Studio. Steps: (1) ComfyUI File > Export (API); (2) Settings → Custom Workflows → Import workflow JSON; (3) bind inputs (pick node widgets to expose as named parameters: text/number/seed/boolean/image/video; image/video inputs accept uploads, URLs, or ComfyUI input filenames); (4) bind outputs (nodes whose results to collect: image/video/text); (5) Run — form generated from bindings, progress tracked through shared job system (survives navigation + refresh), results land in asset registry. Seed inputs follow app-wide convention: `-1` resolved to a real random seed per run, resolved value reported back. **Templates:** Settings → Custom Workflows → Add from template ships starter workflows for reference-based composition — pose (DWPose), depth (Depth Anything V2), lineart, Canny extraction (all requiring `comfyui_controlnet_aux`), plus a background remover (WAS Node Suite). Definitions stored server-side in `backend/data/custom_workflows.json`; bundled templates in `workflows/templates/*.sbwf.json`.

### License
- Provided as-is for personal and creative use.

---

## 2. `G:\StoryBoard\docs\architecture-review-2026-07.md`

**What it is:** A full-codebase architecture review (July 2026). Scope: (1) the job tracker losing progress during navigation, (2) structural debt, (3) gap analysis + roadmap for the timeline-editor / reference-composition / vid2vid vision. Includes a large 2026-07-03 addendum with extended roadmap (phases 7–10) and status updates.

### §1 Job tracker: why progress dies on navigation
- **Root cause:** `jobs.js` itself is sound (jobs in module-level `_jobs` map, state on the job object, events emitted globally). **The problem is the callers.** Every generation flow passes closure callbacks into `SB.jobs.start({onProgress, onPreview, onComplete})` capturing DOM element refs at start time. Navigation (`SB.setActiveFeature` → `renderFeaturePanels`) rebuilds panels via `innerHTML`, destroying those elements. Callbacks fire into detached nodes — job runs fine but no mounted UI reflects it, nothing re-binds on return.
- **Showcase is the only flow done correctly:** all session state in `SB._showcaseSession`; render function *reads* from that map. Every other flow (shot-generate, quick-gen, character-views, image-detail, shot-wan-svi live progress, edits) writes progress *into* the DOM.
- **Worse hidden consequence — lost results, not just progress:** restored jobs (page refresh) save via `_applyRestoredResult()` (DOM-free, type-keyed; jobs.js:325). Live jobs save inside per-flow `onComplete` closures — if a closure touches destroyed DOM/bails on missing elements, navigating away during generation can lose the *result*. Two save paths for the same event = core design flaw.
- **Secondary defects in jobs.js:**
  - **1-second cleanup** (`_cleanup`, jobs.js:285): completed jobs deleted from `_jobs` after 1s; any view rendered after can't show "done" or pick up result. Races with navigation.
  - **Restore cutoff vs. timeout mismatch:** `_restore()` drops jobs older than 30 min (jobs.js:456), but safety timeout allows 3 h runs (jobs.js:185). A long video pass refreshed mid-run is silently orphaned (still running on ComfyUI, invisible).
  - **Dual bookkeeping:** legacy `SB.activeJobs[legacyKey]` still maintained (jobs.js:126–128) and read by older code. Two sources of truth.
  - **Hardcoded node IDs in frontend:** `_fetchResults` scans seed nodes `"82","115","114","106"` and text node `"9"` (jobs.js:209–214, 275) — frontend copy of the backend's node-ID coupling.
  - **Only one job gets mini-preview on restore** (most recent, jobs.js:472–476); concurrent jobs restore tracking but no visible surface.
- **Recommended fix (design):** invert relationship — UI = pure projection of job state:
  1. Kill per-job DOM closures; flows pass only *data* (type, shotIdx, entityId, meta). No `_cbs`.
  2. One global listener per event type resolving target elements *at event time* (`getForShot`/`getForEntity`); if view not mounted, do nothing.
  3. Every render function paints current job state on mount (queries `SB.jobs.getForShot/getForEntity`).
  4. Unify save path: rename `_applyRestoredResult` → `_applyResult`, make it the *only* completion save path (already handles SVI extend, refine steps, A-pose, edits).
  5. Keep completed jobs queryable (status `done`) for a few minutes or until acknowledged, not 1s delete.
  6. Align restore cutoff with 3 h timeout — or better, on restore ask ComfyUI (`/queue` + `/history/{prompt_id}`) whether the prompt is running/done.
  7. Delete `SB.activeJobs` legacy layer once callers migrated.
- **Tests to add:** "start job → re-render panel → progress event → new DOM updated"; "job completes while another feature active → result saved"; "restore job older than 30 min still in ComfyUI queue".

### §2 Structural debt (prioritized)
- **2.1 Two save/render paths per flow — HIGH.** Highest-leverage fix; prerequisite for the editor (needs jobs.js as single source of truth).
- **2.2 ComfyUI node-ID coupling — HIGH.** Node IDs hardcoded in four places that must agree with workflow JSONs: `param_maps.py` (~300 lines of ID→field dicts), `config.py` (STAGE_ROOTS/STEP_NODE_MAP), `state.js` (SETTINGS_DEFAULTS node IDs — display-only, not actually wired), `jobs.js` (seed/text extraction). No validation IDs exist; renamed node fails silently. The node-2322 base/chain collision already bitten once is a symptom. **Fix:** resolve nodes by `class_type` + `_meta.title` at workflow load, with a per-workflow manifest validated at startup (fail loudly, list missing nodes). Matters doubly for public release; the swappable-workflow pattern in `sam.py` is the model to generalize.
- **2.3 `state.js` god module — MEDIUM.** ~1,100 lines mixing entity CRUD, project/shot storage, settings, three migration systems, media-map helpers. Split into `entity-store.js`, `project-store.js`, `settings-store.js`, `migrations.js`. Migrations use ad-hoc one-shot flags (`bw_media_migrated_*`); introduce a single numbered schema version per store so a buggy migration can re-run.
- **2.4 Duplicated generation UX — MEDIUM.** Param building centralized (`_buildGenParams`), but three separate preview systems (inline quick-gen, mini-preview, showcase session) + three refinement UIs. Job-tracker fix collapses most of this.
- **2.5 Backend persistence — MEDIUM.** `storage.py` is bare JSON load/dump: no locking, no schema validation, concurrent writes can corrupt. Fix: atomic write (temp file + rename) + lightweight Pydantic validation on load. No DB needed.
- **2.6 Testing gaps — MEDIUM.** 16 frontend Node tests (eval-based harness) but zero backend tests beyond two placeholders; nothing on ws_proxy/comfy-ws, storage/migrations, nor the navigate-during-generation scenario. Two resume tests cover refresh recovery only.
- **2.7 Minor.** Magic strings for architectures (`"illustrious"/"flux"/"anima"/"z-image"`) and entity types duplicated frontend+backend — centralize as constants. Full-panel `innerHTML` re-renders cause re-render storms (`renderStoryboardEditor` rebuilds everything per keystroke-adjacent change) — acceptable for forms, disqualifying for the editor surface. Storage pruning (50 gallery items / 200 assets) truncates silently.

### §3 Gap analysis: the editor vision
- Vision: frame-based timeline over generated clips; drag-drop reference video/image import with pose/depth/lineart extraction; reference-based composition with multiple characters per shot; vid2vid.
- **3.1 Data model — the biggest gap.** No timeline abstraction. Shots = flat ordered array; generated videos = bare URLs with **no fps/frame-count/duration metadata**; frame counts only ephemeral on SVI segments (`shot._wanSviFrames`); one output per step, no takes/versioning at shot level. The SVI segment/take tree (post-refactor: multiple roots, base not special, branch/panel/enhance unified) is the closest existing ancestor — should be *generalized*, not paralleled. Needed: `Clip { id, videoUrl, fps, totalFrames, sourceShotId, sourceSegmentId, trimIn, trimOut }`, `Track { clips[] }`, `Timeline { tracks[], fps }` — persisted per project, populated automatically on completion (via unified `_applyResult`).
- **3.2 Video/frame services — mostly missing, cheap to add.** Backend has video upload/re-use plumbing (`_upload_video_to_input`, video.py:92–119) and SVI endframe stills, but no metadata probe on save, no frame-extraction API, no concat/export. Add small backend media service: `ffprobe` on every video result, `GET /api/media/frame?url&frame=n`, `POST /api/media/concat` (ffmpeg). Plain ffmpeg, portable, no GPU.
- **3.3 Reference ingestion & preprocessing — pattern exists, routes don't.** `sam.py` proves the pattern (swappable user-supplied workflow JSON + flexible image upload). No pose/depth/canny/lineart preprocessing routes, no VACE nodes in any workflow, no drag-drop import UI. Build `/api/preprocess/{pose|depth|lineart|...}` as SAM-pattern clones, plus a frontend drop zone registering imports in `SB.assets` with a `reference` type.
- **3.4 Multi-character — schema + param-map change.** `shot.characterId` scalar; picker single-select; LoRA path applies exactly one character's stack via BranchingWildcard (node 93). Needed: `shot.characterIds[]` (with migration), multi-select UI, backend param routing composing N LoRA stacks — new plumbing in `param_maps.py`. Per-character regional conditioning (each character gets own pose reference/region) is a second step (VACE/regional-attention workflows).
- **3.5 Editor UI surface — build new, don't retrofit.** innerHTML-rebuild panel system cannot host a timeline. Editor = **new top-level feature** with own incremental renderer (keyed DOM updates or canvas for the strip; virtualized frame thumbnails); existing panels stay as-is. The filmstrip UI in `shot-wan-svi.js` and `PreviewAnimator` are conceptual seeds; `camera-control-3d.js` shows Three.js viable but its snapping logic isn't reusable. Persist all editor interaction state in module maps from day one.
- **3.6 vid2vid — thin layer once 3.2/3.3 exist.** Showcase pass 2 already feeds a generated video back as conditioning; missing is a standalone `/api/video/vid2vid` endpoint (swappable workflow, SAM pattern) + UI to pick a timeline range or imported reference as source.

### §4 Suggested sequencing (original table)
- Phase 0: Job tracker fix (§1) + tests. Phase 1: node-ID manifest + workflow validation (§2.2) + atomic backend writes (§2.5). Phase 2: Clip/Track/Timeline data model + media service (ffprobe, frame, concat). Phase 3: timeline editor surface (new feature, incremental renderer). Phase 4: drag-drop import + preprocess routes (pose/depth/lineart). Phase 5: multi-character (`characterIds[]`, multi-LoRA, regional conditioning). Phase 6: vid2vid endpoint + timeline integration. Bg: `state.js` split, magic-string constants, legacy `SB.activeJobs` removal.

### §4b Addendum (2026-07-03) — new directives + extended roadmap
- **UI philosophy (every phase):** "The full capability of ComfyUI in the backend with a Nintendo-class intuitive UI in the front" — usable at any age/technical level. Prefer visual/tappable/draggable over dropdowns and text boxes; pre-fill with smart suggestions (tap-tap-done); never expose node IDs/raw JSON in the primary flow (may exist behind an "advanced" fold); every state visible at a glance (colored chips, badges, progress).
- **Per-feature workflows (implemented: store + validate):** each feature settings section carries workflow slot chips; drop API-format export → visual node graph opens (auto-laid out, no free dragging); required roles pre-bound by suggestion, rest bound by tap-role → tap-node. Specs generated from `PARAM_MAP` + `STAGE_ROOTS`. Status "ready" = stored + validated. **Next step (as written): runtime switching** — queue/refine/video/edit routes read stored binding instead of static param map when a slot is bound. (This is phase 7, which the status line below marks as done.)
- **Extended phase list — Status 2026-07-03 (evening): phases 0–4 + 6–7 implemented.**
  - Phase 7: runtime switch live in `workflow.py` (bound slot → user graph + binding injection; builder stages excluded).
  - Phase 2: media service (`app/media.py` + `/api/media/{probe,frame,concat,exports}`), video assets auto-probed for fps/frames/duration on save.
  - Phase 3 v1: Editor dock feature — clip bin, frame-proportional timeline strip, drag reorder, frame counter, ffmpeg export.
  - Phase 4: `/api/preprocess/{pose,depth,lineart,canny}` with bundled starter workflows.
  - Phase 6: `/api/video/vid2vid` (user-supplied workflow via feature slot).
  - Phase 5 (same day): multi-character shots — `shot.characterIds[]` (legacy `characterId` = primary, no migration via `SB.shotCharacterIds`), "+" toggle on character picker cards with numbered badges, all character tags in BW path (every character's prompt AND LoRA stack resolves; `image_lora_mapping` already covers all entities by tag), video prompt builders include every character. **Per-character regional conditioning (pose/region per character) remains future work on top.**
- **De-BW direction (2026-07-03, per Fredrik):** BranchingWildcard node to be **RETIRED** — prompts and LoRA stacks resolved client-side and passed to ComfyUI directly. Foundation shipped: `SB.buildResolvedPrompt` + `SB.buildLoraStackList` (gen-helpers) emit `resolved_prompt` + `lora_stack` params on every image generation (parallel to BW params, which stay until bundled workflows replaced); image feature slots expose both as bindable roles; `workflow.fill_lora_stack_node` fills CR-LoRA-Stack-style nodes with literal LoRAs. **Completing the retirement = rebuilding the bundled image workflows as plain prompt+LoRA graphs bound through these roles.**
- **Composition builder (shipped v1):** shot creation starts from "+ New shot" card → overlay with tap-together style/cast/location and pose from library OR a reference image (drag-drop → /api/preprocess/pose extraction → pose map preview) with per-character segment prompts, stored as `shot.composition`, fed into `resolved_prompt` at generation. **Future: pose map as actual ControlNet conditioning + regional per-character masks.**
- **Remaining:** timeline phases beyond v1 (trims/tracks/reference drops), and phases 8–10.
- **Extended phase table:**
  - Phase 7: Runtime switch for per-feature workflows — ✅ done (apply stored bindings in routes; legacy node-ID settings can now be retired).
  - Phase 8: **LoRA training** — (a) auto dataset generation per entity type (style/pose/location/character or combined) and per arch (SDXL/Flux/Anima…), LLM-generated prompt variety via existing Ollama, batch generation through existing image pipeline with job-system progress; (b) training runs from the frontend (kohya-ss/sd-scripts or ComfyUI trainer nodes as swappable backend), live loss/progress via job tracker, output LoRA auto-registered on the entity's arch profile.
  - Phase 9: **3D asset generation** — new feature panel + workflow slots for image→3D / text→3D engines (e.g. Hunyuan3D-class); viewer via existing Three.js; assets registered with type "model3d".
  - Phase 10: **First-run installer / onboarding** — guided wizard: pick features → check GPU/VRAM → download required models + custom node packs (ComfyUI-Manager API or direct URLs with resume) → verify with smoke-test generation per enabled feature; feature flags hide panels whose dependencies aren't installed.
- Phases 0–6 unchanged; timeline editor (phases 2–3) + reference-based composition (phase 4) remain the backbone, with 7 slotting in before 4 (reference workflows will be user-bound).

### §5 Key file references
- Job registry: `frontend/src/jobs.js` (closures :90–96, dual save paths :158–164 vs :325, cleanup :285, restore cutoff :456, node IDs :209–214).
- Navigation/re-render: `frontend/src/main.js:69–96`, `frontend/src/ui/storyboard-panels.js`.
- Correct pattern to copy: `showcase.js` (`SB._showcaseSession`); memory: live-preview module map.
- Node-ID coupling: `backend/app/param_maps.py`, `backend/app/config.py:45–78`, `frontend/src/state.js:382–395`.
- Swappable-workflow pattern to generalize: `backend/app/routes/sam.py:24–174`.
- Video plumbing: `backend/app/routes/video.py:92–119, 396–579, 694–827`.
- SVI segment/take tree (timeline ancestor): `frontend/src/ui/shot-wan-svi.js:169–411`.

---

## 3. `G:\StoryBoard\docs\composition-system-plan.md`

**What it is:** "The Shot Workshop — composition system plan (v2, model-agnostic)". Status header: **"PLAN — nothing here is implemented until confirmed."** A capability map, pipeline model, phase plan, risk list, and Fredrik's confirmed decisions.

### Two framing rules (Fredrik)
1. Don't design around any single model family. Define composition *capabilities*; let the feature-slot system supply whichever model fits. Qwen-Edit is one candidate per verb, never the definition.
2. The bar is "an 11–13 year old draws out the shot" — direct manipulation, verbs not tools, stage not forms.

### §1 The needs map (composition capabilities → candidate models/tools)
Each capability = a **verb slot** (same mechanism as feature workflow slots). Tiers: **[B]** bundled-realistic today, **[S]** swap-in candidates, **[T]** tool we build ourselves.
- **Reference preparation:**
  - Re-pose/re-direct a subject: [B] Qwen-Image-Edit-2511; [S] FLUX.1 Kontext, OmniGen2, Step1X-Edit, HiDream-E; [S] dedicated pose-transfer (MagicPose/champ-class).
  - Re-angle/novel viewpoint: [B] Multiple-Angles LoRA (bundled edit_camera); [S] Kontext camera instructions; [S] novel-view synthesis (Zero123/SV3D-class); [T] the 3D blocking stage makes this deterministic.
  - Erase/de-clutter region: [B] inpaint; [S] LaMa-class object removal.
  - Extend frame/reveal cropped limbs/change aspect: [B] outpaint; [S] any outpaint-tuned model per arch.
  - Relight to match scene: [S] IC-Light-class relighting — its own verb slot, **no bundled equivalent**.
  - Restore/upscale poor references: [B] existing upscale pass; [S] SUPIR/face-restore class.
- **Extraction:**
  - Person/subject cutout: [B] rembg/BiRefNet (bundled slot); [S] SAM2 point-prompted matting.
  - Cast splitting (group photo → per-character refs): [B] SAM segment + crop (tool glue); [S] SAM2 for tap-to-select quality.
  - Pose/depth/lineart/canny: [B] controlnet_aux slots; [S] Depth Anything V2 vs Marigold, DWPose vs OpenPose (user's pick per slot).
  - From VIDEO references: [S] SAM2 video tracking (follow one actor through a clip) + per-frame DWPose → a pose *sequence* for the video pipeline (WAN/VACE consumption later). Bridge from composition builder → video conditioning.
- **Stage & layout (mostly TOOLS we build):**
  - [T] Layered 2D stage (**v1 shipped as pose stage**): background layer, actor layers (skeletons AND cutout sprites), drag/scale/z-order, flatten.
  - [T] 3D blocking stage — "the big one". Already ship Three.js + orbital camera widget. A posable-mannequin stage (capsule/doll proxies per cast member, location as ground plane or generated pano backdrop, real camera frustum) renders **deterministic depth + pose + normal maps from any angle** with zero reference photos/model calls. Future-proofs: phase-9 3D assets drop straight onto this stage as props.
  - [T] Paint layer ("crayon mode"): fat color blobs per cast member → feeds color_paint (bundled) or mask-based regional models.
  - [T] Box layout: actor rectangles (auto from placements) → feeds GLIGEN/box-conditioned or regional-attention workflows.
  - [T] LLM director (Ollama integrated): describe shot in one sentence → LLM proposes cast placement boxes, per-actor segment lines, camera suggestion onto the stage. Also: suggest library poses matching a described action.
- **Shooting (conditioned generation) — strategy slots, combinable:**
  - **S1 Collage-fusion/harmonization:** flatten sprite collage → harmonize. [B] instruct-edit; [S] AnyDoor/ObjectStitch-class subject insertion at region; [S] TF-ICON-class harmonizers.
  - **S2 Structure conditioning:** composite pose/depth/lineart maps (pose built; depth/lineart same pattern) → ControlNet/union-controlnet per arch. Bindable roles; templates shipped, user swaps.
  - **S3 Regional prompting:** (a) crayon → color_paint [B]; (b) masks/boxes → regional attention (Attention-Couple-class) or GLIGEN [S].
  - **S4 Identity injection:** [B] entity LoRAs (existing pipeline); [B] multi-reference latents (nodes already in bundled edit graphs; plumbing small); [S] IP-Adapter/InstantID/PuLID-class.
  - **Default recipe:** S1+S4 out of the box (no extra node packs); S2/S3 sharpen automatically once the user binds workflows. Builder picks recipe from what's bound — never a dead button.
- **Directing (after render):**
  - Tap-a-character → change them: SAM mask under tap + inpaint/instruct.
  - Re-angle whole shot: camera slot (+ 3D stage round-trip later).
  - Extend the frame: outpaint verb, auto-updates shot orientation.
  - Expression/face pass: [S] LivePortrait-class expression editing on stills; ties into existing expression field.
  - Continuity anchors: location pano per scene ([S] pano generation) and character turnarounds (existing ref sheets) pinned as standing refs for every shot in a scene.

### §2 The pipeline model
`PREP ──► EXTRACT ──► STAGE (2D / 3D / crayon) ──► SHOOT (S1–S4) ──► DIRECT`. Any image/video enters at any point; every step a tracked job; every output lands in the asset registry with lineage (parentUrl). Verbs are slots; models user-swappable per verb; UI never names a model.

### §3 Phases (revised)
- **A. Reference Workshop** — verb bench overlay on any image (bound-or-bundled). Pure assembly of existing routes + slot registry for new verbs (relight, erase, insert). LLM director button stubs in here (Ollama route exists).
- **B. Extraction hub + cast splitting** — extraction layers on references; SAM tap-to-split group photos into per-character refs; video-reference intake (frame pick via media service; SAM2/pose-sequence marked [S]).
- **C. Stage v2** — layers/sprites/z-order/flatten + crayon layer + box export. (Pose-skeleton drag/scale shipped as v1 already.)
- **D. SHOOT strategies** — S1 collage-fusion recipe + S4 ref plumbing (small param work), S2 depth/lineart roles (mirror pose_image), S3 wiring. Manual quality trial of S1/AnyDoor-class candidates BEFORE UI polish.
- **E. Director loop** — tap-to-direct verbs on rendered shots.
- **F. 3D blocking stage** — mannequins + camera frustum + deterministic depth/pose renders; feeds S2 directly; later hosts 3D-generated props (phase 9) and exports camera moves to the video pipeline.
- A→B are enablers; C→D deliver the visible magic; F is the deepest lever but biggest build (can start as a parallel track after C).

### §4 Risks / honesty
- S1 harmonization quality on real collages is **unproven** — D begins with a bench test, not UI. AnyDoor-class insertion may beat instruct-fusion; verb-slot design lets both compete.
- Identity via multi-reference varies by model; LoRA path (existing) stays gold standard; IP-Adapter-class is the middle ground — all three are S4 options behind one verb.
- SAM2 video / pose sequences / relight / NVS are node-pack-dependent — all [S] slots, never load-bearing for out-of-box story.
- 3D stage is the largest engineering item; mitigated by starting read-only (pose dolls + camera → depth render) before physics/IK niceties.

### §5 Decisions (Fredrik, 2026-07-03)
1. **Lead track: Reference Workshop first (A→B).** Verb bench + extraction hub ship before stage v2 / shooting strategies / 3D stage.
2. **Stage actors: EXPLORE, don't pick.** Stage must support multiple actor representations side by side — skeletons (shipped), cutout sprites, later 3D dolls — toggleable per actor. Design placements as `{ kind: "skeleton" | "sprite" | "doll", … }` from the start.
3. **LLM director: later**, after manual staging is proven.
4. **Identity for public release: LoRA-first + multi-reference latents.** IP-Adapter-class stays a swap-in slot, not a release dependency. Raises priority of phase-8 LoRA training tooling and of plumbing ref_image1/2 through the generation paths (small, phase D).

---

## 4. `G:\StoryBoard\docs\composition-control-plan.md`

**What it is:** "Composition control plan — ControlNets + masked prompting across arches". Status header: **"PLAN — awaiting Fredrik's confirmation before implementation."** Date 2026-07-04. Extends composition control past krea2's shipped depth control to the other four image arches. Two workstreams (A structural, B masked).

### Goal / confirmed scope
- Krea2 shipped a rudimentary depth control (model-path **control-LoRA**: `Krea2ControlLoRALoader` + `Krea2ControlImageEncode` → `KSampler.model`, stripped by `strip_krea2_control` when no depth map). This plan extends to the other four arches:
  - **A — Structural control** (depth/pose/canny) via ControlNet or control-LoRA.
  - **B — Masked conditional prompting** (per-region prompts via masks).
- Confirmed scope (Fredrik, 2026-07-04): structural-control arch order **illustrious → z-image → flux** (flux last: no Flux control models downloaded yet). Control maps: **depth + pose + canny** (full union) where supported. **Anima:** structural control via **ControlNet-LLLite** (kohya-ss/ComfyUI-Anima-LLLite, model-path like krea2, see A.4) — viable but gated on trained LLLite weights; falls back to masked-only until weights exist; slotting TBD. **Krea2:** keeps its shipped depth-only control-LoRA; pose/canny pending community control-LoRAs (tracked, not in this plan).

### The five arches (ground truth from workflow JSONs)
| Arch | Base model | Loader/guider | Chosen structural control path |
|---|---|---|---|
| illustrious | SDXL (`illustrij_v13`) | CheckpointLoaderSimple 83; CFGGuider 19 (pos+neg) | Union ControlNet (conditioning-path) |
| z-image | Z-Image Turbo (`z_image_turbo_bf16`) | UNETLoader 83; BasicGuider 19 (no CFG), 8 steps | Union ControlNet (conditioning-path) |
| flux | FLUX.1-dev (`flux1-dev`) | UNETLoader 83; FluxGuidance 86 → BasicGuider 19 | Union ControlNet (conditioning-path) |
| anima | Lumina-Image-2.0 (`anima-base-v1.0`) | UNETLoader 83; CFGGuider 19 (pos+neg) | model-path LLLite (kohya-ss) — needs trained weights; else masked |
| krea2 | Krea 2 (`krea2_turbo_fp8`) | UNETLoader 83; plain KSampler 61 | control-LoRA (shipped, depth only) |
- Shared node contract: positive `CLIPTextEncode` **29**, negative **27**, `CR Apply LoRA Stack` **37**, VAE **85**, empty-latent **14**, SaveImage **110** (first)/**109** (second). `resolved_prompt`→29, `lora_stack`→90 (direct path). These are the insertion anchors.

### What already exists (reuse, don't rebuild)
- **Control-map generation live:** `POST /api/preprocess/{depth,pose,lineart,canny}` (`preprocess.py`, `PREPROCESS_KINDS`) via `comfyui_controlnet_aux` (DWPose, DepthAnythingV2, canny, lineart). No new preprocessing needed.
- **Depth chip + plumbing:** builder depth chip → `/api/preprocess/depth` → `shot.depthMap` → `shot-generate.js` sets `params.depth_image` → `queue.py` `_upload_image_flexible` (`SB_depthmap`) → LoadImage. `pose_image` (`SB_posecomp`) follows same path (skeleton composite).
- **Strip pattern:** `strip_krea2_control` (workflow.py) = reference for "bundled branch that self-removes when its input is absent, so the JSON runs without the node pack installed."
- **Masks already produced:** SAM3 cutouts (per-instance RGBA), pose composites, `alphaBounds`/`cutRect`.
- Registration surface / arch checklist: memory `storyboard-krea2-arch`.

### Workstream A — Structural control (union ControlNet)
- Two structural shapes: **conditioning-path union ControlNet** (illustrious/z-image/flux, A.0–A.3) — one model gives depth+pose+canny, applied between `CLIPTextEncode` (29/27) and the guider; strip rewires conditioning back to raw text encoders. **Model-path control patch** — krea2 (shipped) and **anima** (A.4): node takes MODEL + control image → patched MODEL; strip rewires model back to node 37 (reuses `strip_krea2_control` shape almost verbatim).
- **A.0 Shared design:** union-controlnet wiring per control map: `LoadImage(map) [SB_ctrl_*] → ControlNetLoader(union model) → SetUnionControlNetType(type=depth|pose|canny) → ControlNetApplyAdvanced(positive, negative, control_net, image[, vae]) → (positive', negative') → guider`. Multiple maps = chain `ControlNetApplyAdvanced` nodes. Per-map strength/start/end percent are node inputs (defaults from research: depth 0.8, canny 0.7/end 0.8, pose 0.9/end 0.65 — expose later, bake sensible defaults first). New shared strip function `strip_controlnet(graph, p)` (workflow.py, pure, unit-tested), mirroring `strip_krea2_control`: for each absent control map delete its LoadImage/SetUnionControlNetType/ControlNetApplyAdvanced chain and rewire downstream pos/neg consumer back to upstream conditioning (ultimately 29/27 when all absent); if ALL absent whole branch vanishes (identical to current direct path); keep `ControlNetLoader` only while ≥1 apply node references it.
  - **Per-arch nuances to VERIFY at implementation (do not assume):** illustrious/SDXL `ControlNetApplyAdvanced` takes pos+neg, **no VAE** input; CFGGuider 19 consumes both; xinsir union uses `SetUnionControlNetType`. flux: FluxGuidance 86 sits between 29 and BasicGuider 19; flux apply **needs a VAE** input (85) + a (zeroed) negative; confirm whether apply goes before or after FluxGuidance. z-image: verify exact node set on Fredrik's build — union 2.1 may use a model-patch node rather than classic `ControlNetApplyAdvanced`; **highest-uncertainty arch; gate on a live probe first.**
- **A.1 Params/backend surface:** `models.py` add `canny_image` (keep `depth_image`, `pose_image` present); all optional data-URL/filename, uploaded like depth (`queue.py` loop: add `("canny_image","SB_ctrlcanny")`, pose already there). `param_maps.py`: per-arch first-pass maps bind depth/pose/canny images to LoadImages (node ids TBD per JSON); register maps in `PARAM_MAP` + `REQUIRED_ROLES` (roles optional). `workflow.py`: call `strip_controlnet` alongside `strip_krea2_control`. `config.py`: no new files unless splitting control variants (prefer embedding branch in existing `image_firstpass_<arch>.json`, like krea2).
- **A.2 Frontend surface:** builder stage chips — today one depth chip; add pose + canny chips (pose can auto-derive from placed-skeleton composite; depth/canny accept drop/pick → `/api/preprocess/{depth,canny}`). Store on `shot` top-level (`shot.depthMap` exists; add `shot.poseMap`, `shot.cannyMap`), NOT in `composition`. `shot-generate.js`: send depth/pose/canny when present; arches without a control branch drop them. Arch gating: only show control chips for arches supporting structural control (illustrious/z-image/flux/krea2-depth); hide for anima. Reuse `entityReadyForArch`/scene-style gating.
- **A.3 Phasing (confirmed order):** A-1 illustrious (SDXL union) — most mature ecosystem; establishes shared `strip_controlnet` + conditioning-path pattern + tests. A-2 z-image (union 2.1) — live-probe node set on Fredrik's build first; reuse A-1's strip + frontend. A-3 flux (Union-Pro-2.0) — last; needs control model downloaded; handle FluxGuidance/VAE nuance. Depth-LoRA (`flux1-depth-dev-lora`, `LoraLoaderModelOnly`) is a **fallback** if union proves fiddly (depth-only, closest analog to krea2).
- **A.4 anima — ControlNet-LLLite (model-path, optional):** `kohya-ss/ComfyUI-Anima-LLLite` adds one node **Apply Anima ControlNet-LLLite** (`loaders`): model (Anima) + `lllite_name` (from `models/controlnet/`) + image (control map, auto-resized) + strength → patched MODEL. CFG-supported. LLLite = low-rank correction injected into DiT attention projections; wrapper monkey-patches q/k/v Linears per step and restores them (never leaks across clones). Wiring = krea2-shaped: `LoadImage(map) → Apply Anima LLLite(model←37, image, lllite_name, strength) → KSampler/guider.model`. Simpler than krea2 (no separate encode node). `strip_controlnet` gets an anima branch rewiring model→37 when no map. One LLLite file **per control type** (not a union) — depth/pose/canny are separate weight files. **GATE — the blocker, not the code:** the repo is a minimal reference impl (no releases, no shipped weights); needs Anima LLLite `.safetensors` trained via `kohya-ss/sd-scripts` per control type. Until weights exist, anima structural control can't be tested — anima stays **masked-only** (workstream B) and joins A whenever weights land. Recommend slotting anima **after** the three union arches.

### Workstream B — Masked conditional prompting
- **Model-agnostic.** Native `ConditioningSetMask` + `ConditioningCombine` work on every arch (all five route `CLIPTextEncode → CONDITIONING → guider`). Zero new node packs → satisfies public-release portability.
- **B.0 Design:** per region `region_prompt → CLIPTextEncode → ConditioningSetMask(mask, strength, set_cond_area="mask bounds") → ConditioningCombine` chained (N regions ⇒ N encodes + N mask-sets + N−1 combines) → guider positive. A base/background prompt (existing `resolved_prompt`) covers full frame as first conditioning. Because region count is dynamic, **build these nodes server-side** (`build_regions(graph, regions)` helper in workflow.py) rather than baking a fixed branch in JSON. When `regions` empty, graph untouched (current direct path). Masks upload like control maps (`SB_region_<i>`). Masks come from SAM3 per-instance cutouts, placed-skeleton `alphaBounds`, or hand-drawn regions (new light UI). Region prompt = per-actor "what are they doing" line or per-region text field. Optional quality upgrades (later, per-arch, additive deps — NOT baseline): `ComfyUI-ppm` Attention Couple (SDXL + Anima), `ComfyUI-FluxRegionAttention`.
- **B.1 Surface:** `models.py` `regions: Optional[List[{prompt, mask}]]`. `workflow.py` `build_regions` + strip-to-single when empty; unit-tested pure. Frontend: region = a mask (SAM3 cutout / skeleton bounds / draw) + a prompt; builder ties each cast token's action line to its placement mask.
- **B.2 Phasing:** B-1 backend `build_regions` + tests (2 regions → correct combine chain; 0 regions → untouched graph) on illustrious first. B-2 wire SAM3 cutout/skeleton masks → regions in the builder. B-3 roll across the other four arches (should be free — same nodes).

### Test plan
- `backend/tests/test_controlnet.py` — `strip_controlnet` contract per arch (map-absent rewires to 29/27; all-absent ⇒ branch gone, no dangling refs; map targets exist; runs without node pack). `backend/tests/test_regions.py` — `build_regions` (N→N encodes + N−1 combines, mask wiring, 0-region no-op). Extend `sceneStyle.test.js` compile-gates for touched UI; `builderStage` for new chips. Live A/B per arch (same-seed screenshots) — the krea2 depth verify bar.

### Prerequisites Fredrik must download (per phase)
- illustrious: `xinsir/controlnet-union-sdxl-1.0` → `models/controlnet/`.
- z-image: Z-Image ControlNet Union 2.1 + a ComfyUI build that patches Z-Image with ControlNet (verify version first).
- flux: `Shakker-Labs/FLUX.1-dev-ControlNet-Union-Pro-2.0` → `models/controlnet/` (or `flux1-depth-dev-lora` for depth-only fallback); flux1-dev base needed.
- anima: `kohya-ss/ComfyUI-Anima-LLLite` custom node + **trained Anima LLLite weights** per control type → `models/controlnet/`. No weights ship — the gate (train via `kohya-ss/sd-scripts`, or wait for community).
- masked prompting: none for the native baseline.

### Open decisions to confirm before building
1. Structural control embedded in existing per-arch JSON (krea2 style) vs a separate `_ctrl` workflow file — recommend embedded + strip (portable).
2. Pose chip: auto-derive from skeleton composite (already produced) vs separate pose-map upload — recommend auto-derive.
3. Region masks source priority: SAM3 cutouts vs skeleton bounds vs hand-draw for first cut of workstream B.
4. Expose per-map strength now, or bake research defaults and expose later.
5. Anima: train LLLite weights (kohya-ss/sd-scripts) to bring it into workstream A, or leave anima masked-only for now? If training — which control types first?

**NOTE:** This is the plan whose implementation the 2026-07-05 handover reports as substantially shipped (illustrious Attention Couple confirmed; per-actor ControlNets composited). But per that handover, z-image/flux ControlNet remain placeholder filenames, and anima AC/structural control remains unsupported/gated.

---

## 5. `G:\StoryBoard\docs\handover-2026-07-03.md`

**What it is:** Session handover dated 2026-07-03. Says everything below shipped that day in one very long session; Fredrik was live-testing at the end. Directs next session to read this + `composition-system-plan.md` + memory.

### Hard rules (non-negotiable)
- Never use bash on G:\StoryBoard (edit OR verify) — file tools only (bash mount has served truncated reads). Verify by writing exact copies of authored code into the sandbox outputs dir (heredoc) and running there; hand Fredrik the real test commands.
- Never run git via the agent — hand commands to Fredrik.
- Seeds: -1 must be resolved explicitly per call, on both client and server, resolved value reported back.
- UI philosophy: Nintendo-class — direct manipulation, verbs not tools, canvases not forms, palettes not grids, never show node IDs/JSON in primary flows. Bar: "an 11–13 year old draws out the shot". Capabilities are verb slots, models are bindings.

### What shipped this session (chronological)
1. Architecture review → `docs/architecture-review-2026-07.md` (phases 0–10).
2. **Job tracker fix (phase 0):** `gen-progress.js` central projection (elements resolved at event time; flows with own callbacks are "self-managed" and skipped); `jobs.js` retention 5 min, restore cutoff 3 h, `rebuildGenFromJob`, `_applyResult` alias; shot cards paint ANY job type.
3. **Custom workflows ("app mode"):** `backend/app/custom_workflows.py` + routes; import any API-format export, bind inputs/outputs, run tracked. Templates in `workflows/templates/*.sbwf.json`.
4. **Per-feature workflow slots:** badge (custom `workflow` craft icon) on the LEFT of every settings feature card → popover → visual auto-laid-out node graph binder (tap role chip → tap node). Spec generated from PARAM_MAP+STAGE_ROOTS (`feature_workflows.py`). Store in `backend/data/feature_workflows.json`.
5. **Phase 7 runtime switch:** `workflow.py` — a "ready" slot's graph+bindings replace the bundled workflow/param-map at generation time (builder stages ltx_chain/wan_svi_* excluded). Legacy "Image Workflow Nodes"/"Output Nodes" settings sections now retirable.
6. **Phase 2 media service:** `app/media.py` + `/api/media/probe|frame|concat|exports`; video assets auto-probed (fps/frames/duration) via `SB.assets.probeVideo`; cache LRU-capped at 2 GB (Fredrik ran out of disk!).
7. **Phase 3 v1 Editor:** new dock feature — clip bin, frame-proportional timeline, drag reorder, frame counter, ffmpeg export (`editor.js`).
8. **Phases 4+6:** `/api/preprocess/{pose|depth|lineart|canny}` (bundled starter workflows, need comfyui_controlnet_aux) + `/api/video/vid2vid` (user-supplied workflow via slot).
9. **Phase 5 multi-character:** `shot.characterIds[]` (legacy characterId = primary; NO migration — `SB.shotCharacterIds` helper); "+" toggle on picker cards; all char tags in BW path; video prompts include full cast.
10. **De-BW foundation** (Fredrik: BranchingWildcard is to be RETIRED): `buildResolvedPrompt`/`buildLoraStackList` → `resolved_prompt`/`lora_stack`/`pose_image` params on every image gen (parallel to BW params); bindable roles on image slots; `fill_lora_stack_node` fills CR LoRA Stack nodes; queue.py uploads pose_image data URLs.
11. **Composition builder:** "+ New shot" card on the board → overlay: style/cast/location palettes + Library pose OR **pose stage** (per-character reference → auto pose extraction → drag skeleton onto stage → move/scale → composite pose map via canvas at save → shot.composition + pose_image). Segments ("who does what") feed resolved_prompt.
12. **Reference Workshop (Shot Workshop phase A):** `workshop.js` — verbs Change/Re-angle/Erase(brush mask)/Extend/Cut out/Split + extractions Pose/Depth/Lines/Edges as ATTACHED LAYERS (coexist; chips to flip views); filmstrip history with rewind-and-branch; opened from builder slots ("fix" button) with onUse round-trip → auto re-extract.
13. **Live-testing fixes:** edit routes now accept data URLs (instruct/camera/inpaint were passing base64 into LoadImage — the "Invalid image file" 400); `SB.normalizeImageFile` (browser downscale/re-encode before upload); mime honored in sam.py; system-ping fixed (was calling nonexistent /system; now /system_stats — pill works for the FIRST time); retry button on failed extraction slots; sections collapse-on-select; slot action row ("new"/"fix"); **palette pattern** (one-row scroll trays + global search + scene-roster→recency→alpha ordering).

### Test suite (Fredrik runs from G:\StoryBoard)
- `node frontend\tests\genProgress.test.js` (32), `customWorkflows.test.js` (14), `featureWorkflows.test.js` (26), `multiChar.test.js` (27), `directPath.test.js` (18 + placementRect), `workshop.test.js` (syntax gate + history/extend).
- `python backend\tests\test_custom_workflows.py` (15), `test_feature_workflows.py` (12), `test_runtime_switch.py` (10, incl. lora fill), `test_media.py` (6).
- **Pre-existing failure (NOT ours):** `buildSheetCells.test.js` (8 asserts, entity-tools ref-sheet expectations drifted).

### Live-testing status (end of session)
- Pose extraction WORKS (DWPose ran, skeleton in slot, placed on stage).
- Workshop verbs: data-URL fix landed but NOT yet re-tested by Fredrik.
- Palette/collapse/slot-action changes NOT yet seen by Fredrik.
- Known env facts: ComfyUI at 127.0.0.1:8188, controlnet_aux installed, disk space was tight (upload 500s), port 9000 stale-process bind errors on restart (kill via netstat/taskkill).

### Next steps (rough priority)
1. Get Fredrik's verdict on the palette + Workshop round-trip; iterate.
2. **Phase B:** SAM tap-to-crop cast splitting (Split verb currently only shows the segment map); extraction layers → send-to-slot; more Workshop entry points (shot detail, gallery, image-detail).
3. **S1 bench test:** flatten a sprite collage → edit_instruct "make coherent, keep positions" — quality trial BEFORE building stage v2 UI.
4. **BW retirement completion:** rebuild bundled image workflows as plain prompt+LoRA graphs bound via resolved_prompt/lora_stack/pose_image.
5. Stage v2 (sprites/z-order/crayon), Director loop (phase E), 3D blocking stage (F), timeline v2, LoRA training (phase 8, HIGH — identity decision is LoRA-first), 3D gen (9), installer (10).

### Gotchas for the next agent
- Frontend is no-build vanilla JS; load order in index.html matters; bump `?v=` on every changed file or Fredrik sees stale code.
- State-first modules: interaction state in module maps (SB._editor, SB._compBuilder pattern, workshop _s), DOM is projection; jobs get NO DOM-capturing callbacks unless self-managed painting is intended.
- `backend/app/storage.py` is **dead code** (fixed imports, still unused).
- Sandbox replicas live at /sessions/<s>/mnt/outputs/sbtest/ (backend app stubs + frontend copies) — extend rather than rebuild.
- Fredrik answers fast and tests immediately — ship small, verified increments and expect screenshots back.

---

## 6. `G:\StoryBoard\docs\handover-2026-07-04.md`

**What it is:** Session handover dated 2026-07-04. Everything below shipped that day, live-tested unless marked otherwise. Directs next session to read this + `handover-2026-07-03.md` + `composition-system-plan.md` + memory.

### Hard rules
- Never use bash on G:\StoryBoard — file tools only (bash mount serves STALE/TRUNCATED reads; bit them again today — a freshly edited `sam_segment.json` read as invalid JSON through the mount while the real file was fine). Verify in sandbox outputs dir.
- Never run git via the agent.
- Seeds: -1 resolved explicitly per call. **NEW today:** queue.py/refine.py now resolve -1 server-side via `ensure_seed`; `/api/queue` echoes the resolved seed (plain-KSampler archs reject negatives).
- UI philosophy: Nintendo-class. Bump `?v=` on every changed frontend file. Ship small verified increments; Fredrik tests immediately with screenshots.

### NEXT TASK (confirmed by Fredrik): BW retirement for the other arches
- Decouple BranchingWildcardNode from illustrious/flux/anima/z-image image workflows, using **krea2 as the reference pattern** (shipped today fully direct-path). Pattern per arch:
  - Workflow JSON: delete BW node 93 (+ its `Text Multiline` 108 mapping feeder where it only feeds BW); `resolved_prompt` → positive CLIPTextEncode text; literal `CR LoRA Stack` (krea2 uses node 90, 3 slots, all Off) → `CR Apply LoRA Stack` 37 (already present); negative stays bound via `negative_prompt`.
  - param_maps.py: replace `mapping_styles`/`path`/`image_lora_mapping`/`lora_mapping` bindings with `resolved_prompt` + `lora_stack` (see `_KREA2_BASE_PARAMS`). `lora_stack` targets the CR LoRA Stack node id; `fill_lora_stack_node` handles the fill.
  - feature_workflows.py REQUIRED_ROLES: swap `mapping_styles`/`path` for `resolved_prompt`/`lora_stack` per stage (krea2 entries show the shape).
  - Frontend already sends BOTH param sets on every image gen, so no frontend changes should be needed — but VERIFY `buildResolvedPrompt`/`buildLoraStackList` cover everything BW injected (triggers, desc2, negativeAdd?) before flipping each arch.
  - Per-arch loader differences (don't homogenize): illustrious = checkpoint loader + real negative; flux = FluxGuidance; anima = CFGGuider + Cfg Literal (25); z-image = BasicGuider (no CFG). Keep each arch's sampler section as-is; only prompt/LoRA sourcing changes.
  - Scope: IMAGE workflows only (first/second/third pass). Video (WAN/LTX) paths keep their own mapping system for now.
  - Tests: extend `test_krea2.py`-style contract checks per arch (map targets exist, BW-free assertion); consider one `test_direct_path.py` looping all image stages.
  - After flipping: the legacy "Image Workflow Nodes"/"Output Nodes" settings sections (already retirable per 07-03 handover) can go.
- **NOTE:** the 2026-07-04 memory ("BW retired") and 07-05 references indicate this NEXT TASK was subsequently completed — all image arches went direct-path with `test_direct_path.py` as the contract. Legacy settings-section retirement still pending as of 07-05.

### What shipped today (chronological)
1. **Per-scene style** — style is a scene-level choice: `SB.getSceneStyle/setSceneStyle` (state.js; `roster.styleId`, legacy fallback styles[0]). Side-panel style click saves it (user clicks only, never auto-select); scene switch re-selects it; builder inherits it read-only.
2. **Shot builder v2 (shelf + stage)** — full rebuild of `composition-builder.js` after Fredrik rejected the card-picker layout. ONE stage canvas IS the preview (location backdrop, style chip, placed skeletons, cast bench with per-actor popover: add ref / fix in Workshop / retry / remove / "what are they doing" line → speech bubble). Bottom shelf: search + one token row (cast green / places blue / poses purple), roster→recency→alpha. Drag a cast token onto the stage = pendingSpot, honoured when pose extraction lands. Aspect toggle 9:16/16:9/1:1 → `stageDims()` → canvas fit (`_fitStage`), composite dims, `shot.orientation`. No library/reference mode toggle: `resolveShotIntent` (placements or segment lines ⇒ stage mode, actionId dropped).
3. **Pose display pipeline** — skeletons get transparent display copies (`poseCutCanvas`: alpha = max(r,g,b), then crop to `alphaBounds` + 6px; `cutRect` is CANONICAL — compositePoseMap draws the same source region at crop aspect). Extraction at `resolution: 1536`; composite renders at 2× output dims (`COMPOSITE_SCALE`). NOTE: placement `scale` now means the skeleton's own width fraction, not the frame's.
4. **SAM3 Split** (Fredrik rejected messy auto-masking) — bundled `sam_segment.json` = native ComfyUI SAM 3.1 core nodes: LoadImage 1 → ckpt 2 (`sam3.1_multiplex_fp16.safetensors`) → CLIPTextEncode 3 → SAM3_Detect 4 (`individual_masks: true`) → **InvertMask 6** (JoinImageWithAlpha treats mask as a hole!) → JoinImageWithAlpha 5 → SaveImage 9. Route accepts prompt / positive_points / negative_points / threshold / individual_masks (`build_sam_params`, pure). SEMANTICS (from node source): points + text = UNION, not refinement — points describe ONE subject. So pins override the prompt: frontend `splitBody()` omits it, backend `strip_conditioning_for_points()` drops the baked conditioning link. Workshop split = panel verb: prompt (`person`, `cat, person:3`, 32-token cap) + tap pins (green keep / alt-tap red drop, tap pin to remove) → cutout strip with `use` (alpha-bbox crop → onUse) and `open` (crop → history step). `_flattenForPose` composites RGBA onto black before pose extraction (LoadImage drops alpha; ghost RGB underneath). LIVE-VERIFIED: `person:4` → 4 cutouts; single pin → single subject → single clean skeleton.
5. **Krea 2 arch (K1)** — fifth arch `krea2`, Turbo default, FIRST fully direct-path (no BW). Native core nodes: UNETLoader `krea2_turbo_fp8_scaled.safetensors` + CLIPLoader type **"krea2"** (`qwen3vl_4b_fp8_scaled.safetensors`) + `qwen_image_vae.safetensors`; plain KSampler 12 steps / cfg 1 / euler / **beta**. Registration surface (checklist in memory `storyboard-krea2-arch`): state.js ×3 dicts, entity-panels dropdown, settings archColors, feature-workflows groups, config.py, param_maps.py, queue.py `_MODEL_ARCH_SUFFIX`, refine.py `_ARCH_SUFFIX`, feature_workflows.py. LIVE-VERIFIED incl. LoRA patches ("263 patches attached" in Comfy log).
6. **Krea 2 depth control (K2)** — firstpass carries an OPTIONAL control branch (facok comfyui-krea2-controlnet): 202 LoadImage → 203 Krea2ControlImageEncode (grayscale + per_image_minmax, latent ← 14) → 204 Krea2ControlLoRALoader (`depth-control-lora.safetensors`, strength 1.0 baked) → 205 Krea2ControlApply → KSampler.model. No depth_image ⇒ `strip_krea2_control` (workflow.py, pure) removes the branch + rewires 61.model→["37",0] — bundled file runs WITHOUT the node pack. `depth_image` param: models.py, firstpass map → 202.image; queue.py uploads data:/view/http conditioning maps via `_upload_image_flexible` (pose_image too — /view was a live-found bug). Builder: blue "depth" chip on the stage (drop/pick any image → /api/preprocess/depth → thumb chip) → `shot.depthMap` (top-level, NOT composition) → shot-generate sends it. LIVE-VERIFIED: same-seed A/B "works really well at locking in the composition" (Fredrik).
7. **Arch gating in the builder** — shelf tokens without a profile for the scene style's arch (same `entityReadyForArch` as the side form) are dimmed/dashed/inert and sort to the back (`partitionByReady`); bench actors get an orange `!` badge if the style changed under them.
8. **Workshop entry points (phase B2)** — shot detail wand tab (`data-tab="workshop"` intercepted before drawer logic → `SB._openShotWorkshop`): "Use this image" → `_autoSaveEditResult(..., "workshop")` into the step's edits; "Use depth" (foot button when the step has a depth extract; keeps Workshop OPEN) → `shot.depthMap` + blue "depth" chip in shot meta. Gallery: Workshop button in image-detail's refine bar (opens the viewed step; lineage-only, no callback).

### Test suite (Fredrik runs from G:\StoryBoard)
- `node frontend\tests\sceneStyle.test.js` (scene style + krea2 arch decls + compile gates: storyboard-panels, composition-builder, entity-panels, settings, feature-workflows, shot-generate, shot-detail, workshop, image-detail), `builderStage.test.js` (37: stageDims, resolveShotIntent, composite dims/crop, alphaBounds, poseCutCanvas, partitionByReady, regressions), `workshop.test.js` (history, expandRect, clientPointToImage, splitBody, syntax gate), `directPath.test.js` (unchanged, still green vs new builder).
- `python backend\tests\test_sam_params.py` (build_sam_params, strip_conditioning_for_points, sam_segment.json wiring), `test_krea2.py` (registration, workflow contracts, BW-free, depth branch strip, lora fill, seed convention).
- Plus the 2026-07-03 suite (genProgress 32, customWorkflows 14, featureWorkflows 26, multiChar 27, workshop, test_custom_workflows 15, test_feature_workflows 12, test_runtime_switch 10, test_media 6). **Pre-existing failure (NOT ours):** `buildSheetCells.test.js`.

### Env facts / model files (Fredrik's machine)
- ComfyUI updated today to a build with native SAM 3.1 + Krea 2 + SAM3 checkpoint, Krea2 trio (diffusion_models/text_encoders/vae), facok pack + `depth-control-lora.safetensors` — all installed and working.
- TAESD preview warning for krea2 is cosmetic (`taew2_1.safetensors` into models/vae_approx if wanted). Qwen VAE logs as "WanVAE" — normal.
- ComfyUI 127.0.0.1:8188; port 9000 stale-process bind gotcha still applies.

### After BW retirement (rough priority)
1. Video-reference intake (last bit of phase B): frame pick via `/api/media/probe|frame` → PREP→EXTRACT flow; SAM2 tracking stays [S].
2. S1 bench test (Fredrik manual): flatten sprite collage → edit_instruct "make coherent, keep positions" — BEFORE stage v2 UI.
3. Per-shot depth strength control (204.strength is baked 1.0; offer stands).
4. Krea 2 pose Control-LoRA when the community ships one — ten-minute add (branch pattern + strip logic + builder pose composite all in place).
5. Stage v2 (sprites/z-order/crayon), Director loop (E), 3D stage (F), LoRA training (phase 8, HIGH), installer (10).

### Gotchas for the next agent
- Old `cb-card`/`cb-grid`/`cb-stage` CSS is dead but left in styles.css; new builder styles are `cb2-*`.
- Workshop/`_s`, builder/`SB._compBuilder`-pattern state maps: interaction state NEVER in the DOM; `_render()` is a projection; wire in `_wire`.
- `strip_krea2_control` runs on EVERY /api/queue stage (no-op without facok nodes) — keep it in mind when touching queue.py.
- sceneStyle.test.js compile-gates most touched UI files via `new Function` — add new files to its list when you touch them.
- The persisted-web-fetch tool results land outside the sandbox mounts — re-fetch rather than chase the file.
- Fredrik answers fast and tests immediately.

---

## 7. `G:\StoryBoard\docs\handover-2026-07-05.md`

**What it is:** Session handover dated 2026-07-05 (the most recent). Everything below shipped that day; all logic sandbox-verified; the **illustrious Attention Couple path is user-confirmed** (clean two-character separation in generated images). The backend AC diagnostic flag is new and needs a backend restart. Directs next session to read this + `handover-2026-07-04.md` + `composition-control-plan.md` + memory (especially `storyboard-attention-couple`, `storyboard-per-actor-controlnets`, `storyboard-composition-control-plan`, `storyboard-shot-builder-v2`).

### Hard rules
- Never use bash on G:\StoryBoard — file tools only (bash mount serves STALE/TRUNCATED reads). Verify by reconstructing authored logic in sandbox outputs dir.
- Never run git via the agent (a stray `.git/index.lock` blocks his git; truncated reads can commit bad files).
- Seeds: -1 resolved server-side (`ensure_seed`); `/api/queue` echoes resolved seed.
- Bump `?v=` on every changed frontend file in `index.html`.
- Ship small verified increments; every code change gets a test; Fredrik tests immediately with screenshots.
- UI philosophy: Nintendo-class — "an 11–13 year old draws out the shot".

### Restart matrix (what a change needs to take effect)
- Frontend (`src/*.js`, `styles.css`): hard-refresh (the `?v=` bump busts cache).
- Backend (`backend/app/*.py`): restart the StoryBoard backend. Workflow JSON is read per-generation, so JSON edits need no restart.
- New ComfyUI custom nodes (e.g. ComfyUI-ppm): restart ComfyUI.

### Where the shot composer stands
- The visual shelf+stage builder (`composition-builder.js`, see `storyboard-shot-builder-v2`) drives multi-character shots:
  - Per-actor **pose** (DWPose skeletons composited into one OpenPose map), **depth**, **canny** — each clipped to the actor's SAM subject mask, composited into overall control maps (`storyboard-per-actor-controlnets`).
  - **Regional prompting** two ways: **Attention Couple** (hard separation, illustrious only) or **masked** `ConditioningSetMask` (other arches). Toggled by the "attn couple" stage chip.
  - Attention Couple is **CONFIRMED working on illustrious** as of today.

### What shipped today (this session)
1. **Composition draft survives refresh.** In-progress shot persists to `SB.db` (IndexedDB, project-scoped key `bw_compdraft_<pid>`) — same store shots use, no size cap. `state.js` adds `loadCompositionDraft`/`saveCompositionDraft`/`clearCompositionDraft`. `composition-builder.open()` restores it (via `_sanitizeDraft`, clears transient `extracting`/`activeActor`/`searchQ` so a mid-extraction snapshot isn't stuck); `_render` persists (debounced 400ms); `close()` flushes; `newDraft()` clears. Test: `frontend/tests/compositionDraft.test.js`.
2. **Attention Couple is self-reporting.** `/api/queue` response now returns `attention_couple_built` (`routes/queue.py` captures the `build_attention_couple` return). `shot-generate.js` toasts "Attention Couple didn't engage…" when AC was requested but not built — no more silently-merged images.
3. **Composition tab on the generated shot.** `shot-detail.js` gains `SB._shotHasComposition` + `SB._compositionTabHtml` and a layers-icon tab (only when the shot has a composition) showing pose/depth/edge maps, per-actor tag + "what they're doing" line, control strengths (+ windows), and regional mode (Attention Couple vs Masked). CSS `.shot-comp-*`. Test: `frontend/tests/compositionTab.test.js`.
4. **Anima Attention Couple gated off (crash fix).** ppm's Anima/Cosmos branch crashes in ComfyUI's `resolve_areas_and_cond_masks_multidim` → `get_mask_aabb` (`y, x = torch.where(mask)` → "too many values to unpack": a 3-D mask attached as a cond area). Not fixable from our side. `gen-helpers` `acActive` now gated to `modelArch === "illustrious"`; other arches fall back to masked prompting and return `acUnsupportedArch`, which `shot-generate` toasts ("Attention Couple runs on illustrious only…"). Test: `multiChar.test.js`.
5. **Stage-chip overlap fixed + toggle clarity.** The "masks" and "attn couple" chips shared one absolute position and stacked ("masks" looked missing; the toggle felt bugged); depth/edges overlapped the same way. All top-right control chips now live in a `.cb2-stage-controls` flex column. Both toggle chips show explicit **ON/OFF** badges (accent-fill when on, dashed+dim when off).
6. **Builder style no longer frozen by a resumed draft.** Draft persistence froze `_state.styleId`, and `open()` only resolved the scene style when `styleId` was empty — so a resumed draft kept a stale style (picker "stuck on anima soft" until New). `open()` now always re-resolves via `_resolveSceneStyle()` (scene wins; draft styleId only a fallback). Test: `compositionDraft.test.js`.
7. **Character LoRAs applied globally for regional shots (identity fix).** Regional characters' LoRAs were removed from the global CR LoRA Stack and put on per-region masked hooks (`CreateHookLora`→`SetClipHooks`) that never take effect under Attention Couple (AC's attention wrapper bypasses ComfyUI's per-cond model-hook step) → identities lost. Fix: `gen-helpers` `loraEntities` uses `pChars` (ALL characters); `shot-generate` stops sending per-region `loras`. Only the base TEXT drops regional characters (their prompts live in the masked regions); AC/masking separates them. Test: `multiChar.test.js`.
- (Also: the per-control START/END number inputs were widened so values like 0.35 / 0.85 show in full.)

### Files touched today
- Frontend: `state.js` (v9), `gen-helpers.js` (v16), `composition-builder.js` (v29), `shot-generate.js` (v27), `shot-detail.js` (v13), `styles.css` (v32), `index.html` (version bumps).
- Backend: `app/routes/queue.py` (`attention_couple_built` in the response).
- Tests: `frontend/tests/compositionDraft.test.js` (new), `frontend/tests/compositionTab.test.js` (new), `frontend/tests/multiChar.test.js` (extended: AC arch gate + regional-LoRA-global).
- Memory: `storyboard-attention-couple.md` (new), `MEMORY.md` index.

### Tests
- `node frontend/tests/compositionDraft.test.js`, `compositionTab.test.js`, `multiChar.test.js`. Existing suite still applies: `builderStage.test.js`, `directPath.test.js`, `multiChar.test.js`, etc.; backend `python backend/tests/test_regions.py` (build_regions v5 + AC), `test_controlnet.py`, `test_direct_path.py`.

### Attention Couple contract (from ppm source — non-obvious, keep)
- `AttentionCouplePPM` (ComfyUI-ppm, a v3 `io.ComfyNode`): `define_schema` declares ONLY `model`, `base_cond`, `base_mask`. The region `cond_N`/`mask_N` inputs are added by the node's JS, NOT the schema — but **API submission works** because ComfyUI passes prompt inputs to `execute(**kwargs)`. `num_conds` counts keys containing "cond" (INCLUDING `base_cond`), so regions must be contiguous `cond_1..cond_n` (our build starts idx at 1 — correct). `base_mask` + region masks must cover every pixel or it raises "Masks contain non-filled areas"; we use `InvertMask(union of region masks)`.
- Built by `build_attention_couple` (`workflow.py`, node ids 960+) AFTER the control strips; gated by the `attention_couple` param; `build_regions` is guarded off when the AC flag is set.
- **Diagnostic:** a single MERGED character (two poses fused) = AC did NOT engage → it fell back to the bleed-prone `build_regions` path. Use `attention_couple_built` in the queue response / the new toast to confirm.

### Open items / next candidates
- **Per-region LoRA isolation is OFF.** LoRAs are global for regional shots, so two strong character LoRAs can bleed features. Proper fix: make the masked-hook LoRA actually apply under Attention Couple (backend still builds/accepts region `loras`). Start by checking whether ComfyUI applies a cond's model hooks when `AttentionCouplePPM` has patched attention. (Memory `storyboard-regional-lora-detailer` documents the alternative plan: a per-character DetailerForEach detail pass in refine step 2, `build_detailers`, node 700+.)
- **Anima Attention Couple:** unsupported (ppm cosmos mask-shape bug). To revisit, look at `cosmos_couple` mask dimensionality in ComfyUI-ppm.
- **z-image / flux ControlNet:** still placeholder ControlNet filenames + no dedicated OpenPose CN / VAE treatment (illustrious got the real ProMax + dedicated OpenPose + `vae [83,2]`). Extend when those arches are exercised.
- **Re-test AC after a backend restart** — the `attention_couple_built` flag + toast are new; illustrious separation itself already confirmed via images.
- **Composition draft persists even after committing a shot** (matches prior in-memory semantics). Revisit if it feels sticky (clear on commit).
- **Legacy settings-section retirement** (from the 07-04 handover) still pending.

### Env facts
- ComfyUI: `G:\ComfyUI-Easy-Install\ComfyUI-Easy-Install\ComfyUI` (v3 node API). ComfyUI-ppm installed (needed for Attention Couple).
- illustrious control stack: union ControlNet = **ProMax**; dedicated OpenPose CN `illustriousXL_v10_OPENPOSE.safetensors`; `vae [83,2]` on the apply nodes.
- Current frontend versions: `state v9`, `gen-helpers v16`, `composition-builder v29`, `shot-generate v27`, `shot-detail v13`, `styles.css v32`.

---

# UNFINISHED / PLANNED / ABANDONED items found across these docs

Consolidated list. Each item cites its source doc(s). "Planned/next" = forward work; "abandoned/dead" = explicitly retired or dead code; "pending/open" = flagged unresolved.

### Explicitly ABANDONED / RETIRED / DEAD
- **BranchingWildcard (BW) node — being retired** for image arches (prompts + LoRA stacks resolved client-side, passed directly). Foundation shipped 07-03; krea2 first fully direct-path 07-04; NEXT TASK 07-04 was to flip illustrious/flux/anima/z-image; per memory ("BW retired") this completed. Video (WAN/LTX) paths keep their own mapping system. (README still documents BW as the live prompt-assembly mechanism — README is partly stale on this.) [architecture-review §4b, handover-07-03 #10, handover-07-04 NEXT TASK]
- **Legacy "Image Workflow Nodes" / "Output Nodes" settings sections** — retirable since 07-03 (runtime switch shipped); **still pending / not yet removed as of 07-05.** [handover-07-03 #5, handover-07-04, handover-07-05 Open items]
- **`backend/app/storage.py`** — dead code (fixed imports, still unused). [handover-07-03 gotchas] (Also flagged as bare/unsafe in architecture-review §2.5 as a persistence-hardening target.)
- **Old CSS `cb-card`/`cb-grid`/`cb-stage`** — dead but left in styles.css; new builder styles are `cb2-*`. [handover-07-04 gotchas]
- **Legacy `SB.activeJobs` dual-bookkeeping layer** — to be deleted once callers migrated. [architecture-review §1, §2.7, §4 bg]
- **Auto-masking (messy)** — rejected by Fredrik and replaced by SAM3 Split (native SAM 3.1). [handover-07-04 #4]
- **Card-picker builder layout** — rejected by Fredrik, replaced by shelf+stage builder v2. [handover-07-04 #2]
- **Old library/reference mode toggle in builder** — dropped; `resolveShotIntent` decides stage mode. [handover-07-04 #2]

### PLANNED / NEXT / TODO (forward work)
- **Job tracker full redesign** (architecture-review §1): kill per-job DOM closures; one global listener per event type; every render paints job state on mount; unify save path (`_applyResult` sole path); keep completed jobs queryable a few minutes (not 1s); align restore cutoff with 3 h timeout (or ask ComfyUI directly); delete `SB.activeJobs`. Phase 0 partially shipped 07-03 (`gen-progress.js`, retention 5 min, restore cutoff 3 h, `_applyResult` alias), but the full inversion for all flows is not confirmed complete. Tests to add: navigate-during-generation scenarios. [architecture-review §1, §4 Phase 0; handover-07-03 #2]
- **Node-ID coupling / manifest** (architecture-review §2.2, §4 Phase 1): resolve nodes by `class_type`+`_meta.title` at load; per-workflow manifest validated at startup; generalize the `sam.py` swappable pattern. Runtime switch (phase 7, shipped) is described as "completing the §2.2 decoupling" but the manifest/validation itself is not reported shipped.
- **`state.js` split** into entity-store/project-store/settings-store/migrations; numbered schema version per store. [architecture-review §2.3, §4 bg]
- **Atomic backend writes + Pydantic-on-load** for `storage.py`. [architecture-review §2.5, §4 Phase 1]
- **Backend testing gaps** — no tests on ws_proxy/comfy-ws, storage/migrations, navigate-during-generation. [architecture-review §2.6]
- **Magic-string constants** for arch names and entity types (frontend+backend). [architecture-review §2.7, §4 bg]
- **Re-render storms** — `renderStoryboardEditor` full innerHTML rebuild; disqualifying for the editor surface (needs incremental renderer). [architecture-review §2.7, §3.5]
- **Storage pruning silent truncation** (50 gallery / 200 assets). [architecture-review §2.7]
- **Timeline data model** — `Clip`/`Track`/`Timeline` abstraction; videos currently bare URLs with no fps/frames/duration metadata; no takes/versioning at shot level; generalize the SVI segment/take tree. Phase 2 v1 media service + auto-probe shipped 07-03; **timeline phases beyond v1 (trims/tracks/reference drops) remain.** [architecture-review §3.1, §4b; handover-07-03 next steps #5]
- **Editor UI beyond v1** — new incremental-renderer feature; virtualized frame thumbnails; editing beyond read-only strip. [architecture-review §3.5, §4b]
- **Reference ingestion / drag-drop import UI** registering imports in `SB.assets` with a `reference` type. Preprocess routes shipped (phase 4); the drop-zone import UI + `reference` asset type not confirmed complete. [architecture-review §3.3]
- **Multi-character regional conditioning** (per-character pose reference/region) — beyond basic multi-character (shipped phase 5); VACE/regional-attention. Substantially advanced by the 07-05 per-actor ControlNets + Attention Couple / masked regions, but see z-image/flux/anima gaps below. [architecture-review §3.4, §4b]
- **vid2vid UI** — endpoint shipped (phase 6); UI to pick a timeline range or imported reference as source not confirmed. [architecture-review §3.6]
- **Phase 8 — LoRA training** (HIGH; identity decision is LoRA-first): (a) auto dataset generation per entity type + per arch via Ollama + existing image pipeline with job progress; (b) training runs from frontend (kohya-ss/sd-scripts or ComfyUI trainer nodes, swappable), live loss/progress, output LoRA auto-registered on entity arch profile. [architecture-review §4b; handover-07-03/-07-04 next steps]
- **Phase 9 — 3D asset generation** — feature panel + slots for image→3D/text→3D (Hunyuan3D-class); Three.js viewer; assets typed "model3d". [architecture-review §4b; handovers]
- **Phase 10 — First-run installer / onboarding wizard** — pick features → check GPU/VRAM → download models + node packs (ComfyUI-Manager API or direct URLs with resume) → smoke-test per feature; feature flags hide panels lacking deps. [architecture-review §4b; handovers]
- **De-BW completion nuance** — VERIFY `buildResolvedPrompt`/`buildLoraStackList` cover everything BW injected (triggers, desc2, negativeAdd). [handover-07-04 NEXT TASK]
- **Composition builder future** — pose map as actual ControlNet conditioning + regional per-character masks (largely delivered by 07-05 control plan work, but per-arch gaps remain). [architecture-review §4b]

### Composition-system-plan (all PLAN — nothing implemented until confirmed except noted v1 shipments)
- **Verb slots not yet built:** relight (IC-Light-class, no bundled equivalent), erase (LaMa-class object removal), subject-insert (AnyDoor/ObjectStitch-class), TF-ICON harmonizers, novel-view synthesis (Zero123/SV3D), pose-transfer (MagicPose/champ), SUPIR/face-restore, IP-Adapter/InstantID/PuLID identity, LivePortrait expression pass, pano generation for continuity. All [S] swap-in slots. [composition-system-plan §1]
- **Video-reference intake** (frame pick + SAM2 video tracking + per-frame DWPose → pose sequence for WAN/VACE) — [S], last bit of phase B; frame-pick shipped via media service, SAM2 tracking stays [S]. [composition-system-plan §1/§3 B; handover-07-04 after-BW #1]
- **Stage v2** (layers/sprites/z-order/flatten + crayon/paint layer + box layout export) — pose-skeleton drag/scale shipped as v1; sprites/z-order/crayon/box NOT yet. [composition-system-plan §1/§3 C; handovers next steps]
- **3D blocking stage (phase F)** — mannequins + camera frustum + deterministic depth/pose/normal renders; the largest engineering item; can start read-only after C. [composition-system-plan §1/§3 F; handovers]
- **LLM director** (Ollama) — describe shot → LLM proposes placements/segment lines/camera; decided LATER, after manual staging proven; button stubs in phase A. [composition-system-plan §1/§5.3]
- **SHOOT strategies (phase D)** — S1 collage-fusion recipe + **S1 bench test (Fredrik manual, BEFORE UI)**; S4 ref plumbing (ref_image1/2 through generation paths, small); S2 depth/lineart roles; S3 wiring. [composition-system-plan §3 D, §4, §5.4; handover-07-03/-07-04 next steps]
- **Director loop (phase E)** — tap-to-direct verbs on rendered shots. [composition-system-plan §3 E; handovers]
- **Stage actor kinds** — design placements as `{ kind: "skeleton"|"sprite"|"doll" }`; explore all three (skeletons shipped; sprites/dolls later). [composition-system-plan §5.2]
- **Risks flagged unproven:** S1 harmonization quality on real collages; identity via multi-reference varies by model; SAM2 video/pose-sequences/relight/NVS are node-pack-dependent (never load-bearing out-of-box). [composition-system-plan §4]

### Composition-control-plan (all PLAN — awaiting Fredrik's confirmation; substantially shipped per 07-05 for illustrious)
- **Workstream A structural control across arches** (order illustrious → z-image → flux → anima):
  - A-1 illustrious union ControlNet — shipped per 07-05 (ProMax + dedicated OpenPose + `vae [83,2]`).
  - **A-2 z-image (union 2.1)** — highest-uncertainty arch; **live-probe node set first**; per 07-05 still placeholder ControlNet filenames + no dedicated OpenPose CN/VAE. PENDING.
  - **A-3 flux (Union-Pro-2.0)** — last; needs control model downloaded; FluxGuidance/VAE nuance; depth-LoRA (`flux1-depth-dev-lora`) fallback. Per 07-05 still placeholder filenames. PENDING.
  - **A-4 anima (ControlNet-LLLite)** — GATED on trained LLLite `.safetensors` weights per control type (train via kohya-ss/sd-scripts or wait for community); anima stays masked-only until weights land. Structural control cannot be tested without weights. PENDING/GATED.
  - **Krea2 pose/canny control-LoRAs** — pending community control-LoRAs (tracked, not in this plan); depth-only shipped. [composition-control-plan Goal/A.3/A.4; handover-07-04 after-BW #4; handover-07-05 Open items]
- **Per-map strength / start / end exposure** — bake research defaults first, expose later (open decision #4). Note 07-05: per-control START/END inputs were widened (partial). [composition-control-plan A.0/B.1/open-decisions]
- **Workstream B masked prompting across all five arches** — B-1 illustrious first, B-2 wire SAM3/skeleton masks, B-3 roll across other four (should be free). `build_regions` shipped/tested (test_regions.py v5). Optional quality upgrades NOT baseline: `ComfyUI-ppm` Attention Couple (SDXL+Anima), `ComfyUI-FluxRegionAttention`. [composition-control-plan B; handover-07-05]
- **Open decisions to confirm** (5 listed): (1) embed control in per-arch JSON vs separate `_ctrl` file (recommend embedded+strip); (2) pose chip auto-derive vs separate upload (recommend auto-derive); (3) region-mask source priority (SAM3 vs skeleton vs hand-draw); (4) expose per-map strength now vs later; (5) anima — train LLLite weights vs leave masked-only, and which control types first. [composition-control-plan Open decisions]
- **Prerequisites Fredrik must download:** xinsir union-sdxl-1.0 (illustrious ✅ shipped as ProMax); Z-Image ControlNet Union 2.1 + patching build (pending); FLUX.1-dev-ControlNet-Union-Pro-2.0 / flux1-depth-dev-lora (pending); anima LLLite trained weights (the gate). [composition-control-plan Prerequisites]

### Handover-07-05 specific OPEN items
- **Per-region LoRA isolation is OFF** — LoRAs global for regional shots; two strong char LoRAs can bleed. Proper fix: make masked-hook LoRA apply under Attention Couple (backend still builds/accepts region `loras`); check whether ComfyUI applies a cond's model hooks when AttentionCouplePPM has patched attention. (Memory alt: per-character DetailerForEach detail pass in refine step 2, `build_detailers`, node 700+.) [handover-07-05 Open items]
- **Anima Attention Couple** — unsupported (ppm cosmos mask-shape bug, `get_mask_aabb` 3-D mask). Revisit `cosmos_couple` mask dimensionality in ComfyUI-ppm. [handover-07-05 #4, Open items]
- **z-image / flux ControlNet** — placeholder ControlNet filenames + no dedicated OpenPose CN/VAE treatment; extend when arches exercised. [handover-07-05 Open items]
- **Re-test AC after backend restart** — the `attention_couple_built` flag + toast are new. [handover-07-05 Open items]
- **Composition draft persists even after committing a shot** — matches prior semantics; revisit if sticky (clear on commit). [handover-07-05 Open items]

### Live-testing items awaiting Fredrik's verdict (07-03)
- Workshop verbs data-URL fix landed but not re-tested by Fredrik; palette/collapse/slot-action changes not yet seen by Fredrik. [handover-07-03 live-testing status, next steps #1]
- Phase B not fully done: SAM tap-to-crop cast splitting (Split then only showed segment map — later shipped as SAM3 Split 07-04); extraction layers → send-to-slot; more Workshop entry points (shot detail/gallery/image-detail — shipped 07-04 #8). [handover-07-03 next steps #2]

### Persistent env/process gotchas (operational, recurring across handovers)
- Port 9000 stale-process bind errors on restart (kill via netstat/taskkill). [handover-07-03/-07-04 env]
- Disk space tight → upload 500s; media cache LRU-capped at 2 GB. [handover-07-03 #6, live-testing]
- Bump `?v=` on every changed frontend file or stale code. [all handovers]
- `buildSheetCells.test.js` — pre-existing failing test (NOT introduced by these sessions; entity-tools ref-sheet expectations drifted). [handover-07-03/-07-04]
- Restart matrix: frontend hard-refresh; backend restart for `app/*.py`; ComfyUI restart for new node packs; JSON needs no restart. [handover-07-05]

---

*End of digest. Source files read in full: README.md, architecture-review-2026-07.md, composition-system-plan.md, composition-control-plan.md, handover-2026-07-03.md, handover-2026-07-04.md, handover-2026-07-05.md.*
