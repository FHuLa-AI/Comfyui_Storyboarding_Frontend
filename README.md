# SB Studio (StoryBoard)
# EARLY WIP EXPECT ANYTHING TO CHANGE/BREAK
A local-first studio for building AI-generated visual stories. Define reusable **entities** (styles, characters, locations, actions), develop characters with A-Poses, reference sheets, multi-view contact sheets and animated **showcase videos**, then compose everything into **storyboard shots** with multi-step image refinement, video generation, image editing, and Ren'Py visual-novel export — all driven by [ComfyUI](https://github.com/comfyanonymous/ComfyUI).

---

## Overview

SB Studio is a two-part application that runs entirely on your machine:

- **Frontend** — a vanilla-JavaScript single-page app (no build step) living under the global `window.SB` namespace. All project data is stored locally in the browser via an IndexedDB-backed store (`SB.db`).
- **Backend** — a FastAPI server that *also serves the frontend*. It loads ComfyUI workflow JSON, injects parameters, queues jobs, proxies the ComfyUI WebSocket, and handles exports. One server (default port **9000**) hosts both the UI and the API.

Prompt assembly is built on the [BranchingWildcard](https://github.com/StableVibrations/Comfyui-BranchingWildcard) ComfyUI node: entities are combined into a hierarchical mapping that the node resolves at generation time, with an explicit path for deterministic selection.

The app is **architecture-aware**: each entity can carry per-architecture *render profiles* (Illustrious/SDXL, Flux, Anima, Z-Image), and the backend selects the matching image workflow per architecture.

---

## Key Features

### Entities & prompting
- **Entity library** — Styles, Characters, Locations, Actions, each with image and video/motion prompts, **canonical traits** (an arch-neutral description that drives prompt drafting), per-architecture **render profiles**, image/WAN LoRAs, and optional checkpoints.
- **Branching characters** — characters form hierarchies via a `parentId` + child tags (e.g. `kael` → `kael_battle`), so variants inherit traits from their parent.
- **BranchingWildcard integration** — all entities feed one BW node through a combined mapping string + explicit path.

### Character development (the character panel)
A character opens into a three-tab panel: **Showcase · Ref Sheet · Training**.
- **Showcase** — a two-pass WAN video that animates the character through varied scenes. Pass 1 makes a low-res preview to review; Pass 2 upscales/refines to a final clip. The prompt is written from a free-text **action/type** field plus the character's canonical traits via a local vision LLM (gender inferred from the traits). Each multi-view contact sheet keeps **its own** showcase video.
- **Ref Sheet** — a per-cell sheet of reference angles (front, sides, back, ¾, above) **plus** the showcase angles and a dedicated **A-Pose** cell. Each view can be generated **with and without background** (both stored, per-cell toggle), enlarged in a lightbox, or filled from the gallery.
- **Multi-view contact sheet** — face-front, face-side, full-body + reference composited into the sheet that feeds the showcase. Ref Sheet and Multiview are two views of the **same sheet** — they share the selected source and any common cells; switching the selected sheet swaps both.
- **Training** — batch-generate a training-data set (compositions / angles / styles / actions / locations axes) with captions, exportable as a ZIP.

### Storyboard
- **Projects & shots** — organize shots into projects; each shot references one entity per type and renders as a visual card with thumbnails and connectors.
- **3-step image pipeline** — base generation (with latent saving) → upscale + face/hand detail → iterative upscale. Each step builds on the last.
- **Image editing** — instruct edit, inpaint (mask), camera-angle (3D picker), color-paint, outpaint, SAM segment, and background removal (Qwen-Image-Edit).
- **Video** — single-shot and transition clips (LTX), multi-shot **WAN-SVI** and **LTX** chains, plus the character showcase (WAN).
- **Ren'Py export** — emit a `.rpy` script with assets organized into backgrounds / character sprites / CG scenes.

### Platform
- **Universal job resume** — every in-flight generation (image, refine 2/3, video, transition, WAN-SVI, LTX chain, edits, A-Pose, char-views, ref-sheet, showcase) survives a page refresh: the floating mini-preview reappears and animates, clicking it navigates back to the right view, and the result saves to the right place on completion. Showcase passes reconnect by polling history (their WS completion is unreliable across multi-sampler passes).
- **Real-time preview** — a backend-proxied ComfyUI WebSocket streams progress and preview frames; animated previews loop.
- **Unified asset registry** — all generated media tracked in one project-scoped registry with Ren'Py-aware metadata.
- **Local-first storage** — everything persists in the browser via `SB.db` (IndexedDB), no account or cloud.

---

## Architecture

```
StoryBoard/
├── backend/                         # FastAPI server (also serves the frontend)
│   ├── main.py                      # Entry: uvicorn on :9000, opens the browser
│   └── app/
│       ├── __init__.py              # App factory: CORS, no-cache static, mounts frontend
│       ├── config.py                # Workflow paths, stage roots, defaults
│       ├── models.py                # Pydantic request models
│       ├── workflow.py              # Load workflow JSON + inject params
│       ├── comfy_client.py          # ComfyUI HTTP API wrapper
│       ├── param_maps.py            # Node-level parameter maps per workflow
│       ├── wan_svi_builder.py       # Build WAN-SVI multi-shot chain graphs
│       ├── ltx_chain_builder.py     # Build LTX multi-shot chain graphs
│       ├── storage.py               # Server-side storage helpers
│       ├── utils.py                 # URL extraction, seed helpers
│       └── routes/
│           ├── system.py            # /api/health, /api/system-ping, /api/view
│           ├── config.py            # /api/config
│           ├── queue.py             # /api/queue
│           ├── run.py               # /api/run (legacy queue+poll)
│           ├── interrupt.py         # /api/interrupt, /api/queue/cancel
│           ├── history.py           # /api/history/{prompt_id}
│           ├── refine.py            # /api/refine, /refine/step2, /refine/step3
│           ├── video.py             # single, transition, wan-svi-chain, ltx-chain, showcase/pass1+2, prompt
│           ├── edit.py              # inpaint, instruct, camera, color-paint, outpaint, translate-zh, draft_prompt
│           ├── sam.py               # /api/sam/segment, /api/edit/remove-bg
│           ├── export.py            # /api/export/renpy, /api/export/training-data
│           ├── proxy.py             # /api/comfyui/view
│           ├── thumbnail.py         # /api/comfyui/thumb
│           └── ws_proxy.py          # /ws/comfyui (WebSocket proxy)
│
├── frontend/                        # Vanilla JS SPA (no build step)
│   ├── index.html                  # App shell + ordered <script> tags
│   ├── styles.css                  # All styling (dark/light theme)
│   └── src/
│       ├── storage.js              # SB.db — IndexedDB-backed key/value store + cache
│       ├── config.js               # ENTITY_TYPES + FEATURES (nav)
│       ├── state.js                # Entities/projects/shots/settings CRUD, entity media model, migrations
│       ├── seed-data.js            # First-run seed entities/styles
│       ├── showcase-data.js        # Showcase prompt presets + buildPrompt helpers
│       ├── api.js                  # Backend/ComfyUI URL helpers, connection test
│       ├── comfy-ws.js             # Shared WebSocket client (progress/preview/complete)
│       ├── jobs.js                 # Centralized job manager + universal resume
│       ├── assets.js               # Unified asset registry + Ren'Py manifest
│       ├── mappings.js             # BranchingWildcard mapping/path builders + arch helpers
│       └── ui/
│           ├── dom.js              # $, $$, escapeHtml
│           ├── icons.js            # Inline SVG icon library
│           ├── settings.js         # Settings page + connection status
│           ├── forms.js            # Entity/storyboard form handling, LoRA rows
│           ├── panels.js           # Shared panel/title helpers
│           ├── entity-panels.js    # Entity editor + the 3-tab character panel shell
│           ├── storyboard-panels.js# Storyboard editor + shot-card preview
│           ├── gallery.js          # Galleries + filters
│           ├── image-detail.js     # Image detail overlay + entity refine
│           ├── quick-gen.js        # Quick image gen, step chains, mini-preview + navigation
│           ├── gen-helpers.js      # Shared refinement helper (steps 2/3)
│           ├── shot-generate.js    # Shot image generation + refine
│           ├── shot-detail.js      # Shot detail overlay
│           ├── shot-video.js       # Shot video + transition + video-prompt
│           ├── shot-wan-svi.js     # WAN-SVI + LTX multi-shot chains
│           ├── shot-edit.js        # Inpaint/instruct/color-paint/outpaint/SAM/bg-remove/camera
│           ├── shot-quick-convert.js# Quick conversions (e.g. outpaint helpers)
│           ├── entity-tools.js     # A-Pose, ref-sheet/multiview cells, composites, resume
│           ├── character-views.js  # Multi-view contact-sheet generation + composite
│           ├── showcase.js         # Character showcase video (2-pass WAN) + resume
│           ├── training-tools.js   # Training-data batch + style transfer (inline panel)
│           ├── wildcard-io.js      # Wildcard import/export
│           └── camera-control-3d.js# Three.js 3D camera-angle picker
│
└── workflows/                       # ComfyUI workflow JSON (API format)
    ├── image_firstpass[_flux|_anima|_zimage].json   # Step 1 per architecture
    ├── image_secondpass[_flux|_anima|_zimage].json  # Step 2 per architecture
    ├── image_thirdpass.json                          # Step 3
    ├── video_single.json / video_transition.json     # LTX image-to-video
    ├── wan_svi_segment.json / wan_svi_chain_2shot.json / wan_svi_chain_3shot.json
    ├── ltx_chain.json                                # LTX multi-shot chain
    ├── wan_showcase_1st.json / wan_showcase_2nd.json # Showcase pass 1 / pass 2
    ├── video_prompt.json                              # Ollama vision → prompt text
    └── edit_instruct[_nolora].json / edit_inpaint.json / edit_camera.json / edit_outpaint.json
```

---

## Requirements

### Backend
Python 3.10+:
```
pip install fastapi uvicorn httpx pydantic
```

### ComfyUI custom nodes (as used by the bundled workflows)
- [BranchingWildcard](https://github.com/StableVibrations/Comfyui-BranchingWildcard) — prompt resolution + LoRA mapping (required)
- [ComfyUI-VideoHelperSuite](https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite) — video output + animated previews
- LTX-Video and WAN video nodes — for video / SVI / showcase workflows
- [ComfyUI-Impact-Pack](https://github.com/ltdrdata/ComfyUI-Impact-Pack) — face/hand detailing in refine steps
- Qwen-Image-Edit-2511 nodes — image editing (instruct/inpaint/camera/outpaint)
- [ComfyUI-KJNodes](https://github.com/kijai/ComfyUI-KJNodes) — resize / super-resolution
- An Ollama vision node + a local Ollama model — video/showcase prompt generation
- A background-removal / SAM workflow for the segment + remove-bg endpoints

Exact node requirements depend on the checkpoints/architectures you enable; the per-architecture image workflows (`*_flux`, `*_anima`, `*_zimage`, and the default Illustrious/SDXL) let you mix model families.

### Frontend
No build step. Vanilla JS served by the backend. The only external dependency is Three.js (loaded from CDN for the 3D camera picker).

---

## Setup

1. **Start ComfyUI** (default `http://127.0.0.1:8188`).
2. **Start SB Studio** (serves both API and UI):
   ```bash
   cd backend
   python -m uvicorn main:app --host 0.0.0.0 --port 9000
   ```
   It opens `http://127.0.0.1:9000` automatically.
3. **Configure** — open Settings (gear icon) and set the ComfyUI URL, model/checkpoint per architecture, node IDs, and path tokens as needed.

> The connection "Offline/Online" pill is a best-effort indicator and can read "Offline" even when ComfyUI is reachable — the real test is whether a generation runs.

---

## Usage

### Entities
1. Pick a category from the bottom dock (Storyboard, Styles, Characters, Locations, Actions).
2. Fill the form: name, wildcard tag, image prompt, video/motion prompt, **canonical traits**, render profile(s) per architecture, LoRAs, optional checkpoint.
3. Use **Quick image** to test-render via a BranchingWildcard path. Tip: draft the per-profile image prompt from the canonical traits so generations have a concrete prompt to work from.

### Character panel (Showcase · Ref Sheet · Training)
- **Ref Sheet** — generate the **A-Pose** cell first (it's the base the other views derive from), then the reference angles and showcase angles. Use the **source thumbnail** in the header to pick/change the shared source. Each view offers a background toggle (✂ to make a no-bg version; then switch BG / No-BG). Click any image to enlarge it.
- **Showcase** — build/refresh the multi-view contact sheet (the source for the video), type an **action/type** phrase, click **Generate prompt** (uses canonical traits), then **Generate Showcase**. Review Pass 1, then **Continue to Pass 2**. Multiple contact sheets each keep their own showcase video; switch sheets with the `‹ x/N ›` control.
- **Training** — set count/axes/caption template and generate a batch; export as ZIP.

### Storyboard
1. Create/select a project, add shots (entity picks + Ren'Py fields).
2. Click a shot's **(+)** to generate; open the shot detail to refine (steps 2/3), edit, or generate video.
3. Adjacent shots with images expose a transition control; multi-shot WAN-SVI / LTX chains are available for sequences.

### Ren'Py export
Export builds a `.rpy` script and downloads assets into `game/images/{bg,characters,cg}` by render mode.

---

## Generation pipeline & jobs

```
UI action → build BranchingWildcard mapping + path → POST /api/<workflow>
  → backend loads workflow JSON, injects params via param_maps → POST to ComfyUI queue → { prompt_id }
  → SB.jobs.start(...) → SB.comfyWs.track() over the proxied WebSocket
  → onProgress / onPreview update the inline + floating mini-preview
  → onComplete → fetch /api/history → extract output → save to assets / shot / sheet
```

**Universal resume:** active jobs persist to `bw_active_jobs`. On reload, `SB.jobs.restore()` re-attaches WebSocket tracking and rebuilds a navigation descriptor (`job.meta._returnTo`) so the mini-preview reappears, click-navigates to the correct view, and the result saves to the right slot. Showcase passes additionally persist their in-progress phase + active prompt so `SB.showcaseUI.resumeActive()` can reconnect and finalize by polling history.

---

## Data model & storage

All data lives in the browser via `SB.db` (an IndexedDB-backed store with an in-memory cache). `SB.db.init()` warms the cache on boot before state/resume run.

### Entity (character) shape
```javascript
{
  id, name, tag,
  desc1, desc2, notes,
  canonical,                 // arch-neutral traits; drives prompt drafting + showcase gender inference
  profiles: [{ arch, default, ... }],   // per-architecture render profiles (illustrious|flux|anima|z-image)
  checkpoint, imageLoras, wanLoras,
  childTags, parentId,       // branching hierarchy
  aPosePrompt,
  media: {
    aposes: [{ url, sourceUrl, prompt, createdAt }], activeAPoseIdx,
    charViewsSheets: [{ id, source, sheetUrl, refSheetUrl, views: { key: { url, urlNoBg, kind, ... } }, createdAt }],
    activeCharViewsIdx
  }
}
```
Ref Sheet and Multiview share one sheet object: `sheetUrl` is the multi-view contact sheet (consumed by the showcase), `refSheetUrl` is the reference-grid composite, and `views[...]` cells are shared across both views.

### Storage keys (`SB.db`)
| Key | Contents |
|-----|----------|
| `bw_entities_{type}` | Entities per type |
| `bw_assets_{projectId}` | Unified asset registry |
| `bw_projects`, `bw_active_project` | Projects + selection |
| `bw_shots_{projectId}` | Shots per project |
| `bw_scene_rosters_{projectId}` | Scene rosters |
| `bw_settings` | User settings |
| `bw_active_feature`, `bw_active_entities` | UI state |
| `bw_active_jobs` | In-flight jobs (resume) |
| `bw_showcase_{entityId}_{sheetIdx}` | Per-sheet showcase resume record |
| `bw_refsheet_{entityId}`, `bw_viewjob_{promptId}` | Ref-sheet / per-cell resume records |

---

## Backend API

All endpoints accept an `x-comfyui-url` header to override the ComfyUI target.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/health`, `/api/system-ping` | Health / ComfyUI ping |
| GET | `/api/config` | Stage defaults |
| GET | `/api/history/{prompt_id}` | Execution history / outputs |
| GET | `/api/view`, `/api/comfyui/view`, `/api/comfyui/thumb` | Image proxy / thumbnails |
| POST | `/api/queue` | Queue a workflow → `{ prompt_id }` |
| POST | `/api/run` | Queue + poll (legacy) |
| POST | `/api/interrupt`, `/api/queue/cancel` | Cancel running / queued jobs |
| POST | `/api/refine`, `/api/refine/step2`, `/api/refine/step3` | Image refinement passes |
| POST | `/api/video/single`, `/api/video/transition` | LTX image-to-video / transition |
| POST | `/api/video/wan-svi-chain`, `/api/video/ltx-chain` | Multi-shot chains |
| POST | `/api/video/showcase/pass1`, `/pass2` | Character showcase (WAN, 2-pass) |
| POST | `/api/video/prompt` | Ollama vision → prompt text |
| POST | `/api/edit/instruct`, `/inpaint`, `/camera`, `/color-paint`, `/outpaint` | Image edits (Qwen) |
| POST | `/api/edit/remove-bg`, `/api/sam/segment` | Background removal / segmentation |
| POST | `/api/edit/translate-zh`, `/api/draft_prompt` | Prompt helpers |
| POST | `/api/export/renpy`, `/api/export/training-data` | Exports |
| WS | `/ws/comfyui` | Proxied ComfyUI WebSocket (progress/preview) |

---

## BranchingWildcard mapping format

The BW parser only processes lines containing `>`. Each line defines parent→child relationships; descriptions attach with `:`.

```
Styles>cinematic|anime
cinematic:cinematic lighting, dramatic shadows>Full|portrait
Full>side|high|dutch
side>alice|bob
alice:a woman with red hair, blue dress>walking|standing
walking:walking slowly>PARK:outdoor park|CITY:city street at night
```

Rules:
1. Lines without `>` are ignored.
2. `tag:desc1` or `tag:desc1:desc2` (desc1 = image, desc2 = video/motion).
3. Children appear right of `>`, separated by `|`.
4. Leaf descriptions must appear inline as children — standalone definition lines are skipped.
5. The frontend sends an explicit path (e.g. `Styles>cinematic>Full>side>alice>walking>PARK`) for deterministic selection; the node concatenates all descriptions along the path.

---

## Workflow customization

The files in `workflows/` are standard ComfyUI **API-format** exports. To customize:
1. Build the workflow in ComfyUI and export via *Save (API Format)*.
2. Replace the corresponding JSON file.
3. Update node IDs in Settings and the mapping in `backend/app/param_maps.py` if they changed.

The backend injects parameters by node-ID path (e.g. node `"82"` → `inputs.seed`).

---

## License

Provided as-is for personal and creative use.
