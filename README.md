# StoryBoard

A visual storyboarding tool that integrates with [ComfyUI](https://github.com/comfyanonymous/ComfyUI) for AI image and video generation. Define styles, characters, locations, and actions as wildcard entities, then compose them into storyboard shots with automatic prompt building, multi-step image refinement, LTX 2.3 video generation, and Ren'Py visual novel export.

---

## Overview

StoryBoard is a two-part application: a **vanilla JavaScript frontend** served as static files, and a **FastAPI backend** that acts as a proxy/orchestrator for ComfyUI workflows. The frontend manages entity libraries and storyboard projects in localStorage, while the backend loads ComfyUI workflow JSON files, injects parameters, and queues jobs.

The core prompt system uses the [BranchingWildcard](https://github.com/StableVibrations/Comfyui-BranchingWildcard) ComfyUI node. Entities are combined into a hierarchical mapping that the BW node resolves at generation time, with an explicit path ensuring deterministic selection.

---

## Features

- **Entity Library** — Create and manage Styles, Characters, Locations, and Actions, each with prompt descriptions (image + video/motion), image LoRAs, WAN LoRAs, optional checkpoints, and named variants.
- **Storyboard Projects** — Organize shots into distinct projects. Each shot references one entity per type. Shots display as visual cards with thumbnails, entity tag chips, and connectors.
- **3-Step Image Pipeline** — Step 1 (base generation with latent saving) → Step 2 (1.2× upscale + face/hand detailing) → Step 3 (2× iterative upscale + face detailing). Each step builds on the previous output.
- **Video Generation (LTX 2.3)** — Generate video clips from a single shot image, or create transition videos between two adjacent shots using start/end frame conditioning.
- **Image Editing** — Three edit workflows powered by Qwen-Image-Edit-2511: instruction-based editing, inpainting with mask, and camera angle adjustment via a 3D interactive picker.
- **Ollama Video Prompt Generation** — Uses a local Ollama vision-language model to generate video prompts from shot images + keywords.
- **BranchingWildcard Integration** — All entities feed into a single BW node via a combined mapping. The frontend builds the mapping string and explicit path, ensuring the correct entities are selected.
- **Real-Time Preview** — WebSocket connection to ComfyUI provides live progress percentages and preview frames during generation. Animated GIF previews from VHS are auto-patched for infinite looping.
- **Per-Entity Gallery** — Each entity has its own image gallery with filtering, a detail viewer with step navigation, edit/video bundles, and refinement controls.
- **Unified Asset Registry** — All generated media (images, videos, edits, A-poses) tracked in a single registry with Ren'Py-aware metadata, plus backward-compatible per-entity galleries.
- **Ren'Py Export** — Export storyboard as a `.rpy` script with organized image assets (backgrounds, character sprites, CG scenes) downloaded from ComfyUI.
- **Configurable Settings** — All generation parameters (dimensions, seed, steps, CFG, frame rate, checkpoint, workflow node IDs, path tokens) configurable via a settings page.

---

## Architecture

```
StoryBoard/
├── backend/                    # FastAPI backend (Python)
│   ├── main.py                 # Entry point (uvicorn)
│   └── app/
│       ├── __init__.py         # App factory with CORS
│       ├── config.py           # Workflow paths, stage roots, defaults
│       ├── models.py           # Pydantic models (StageParams, VideoParams, EditParams, PromptGenParams)
│       ├── workflow.py         # Load workflow JSON + inject params via param maps
│       ├── comfy_client.py     # ComfyUI HTTP API wrapper (queue, upload, history)
│       ├── param_maps.py       # Node-level parameter mappings per workflow stage
│       ├── utils.py            # Helpers (URL extraction, seed generation)
│       └── routes/
│           ├── system.py       # GET  /api/system-ping
│           ├── config.py       # GET  /api/config
│           ├── queue.py        # POST /api/queue
│           ├── run.py          # POST /api/run
│           ├── history.py      # GET  /api/history/{prompt_id}
│           ├── refine.py       # POST /api/refine, /api/refine/step2, /api/refine/step3
│           ├── video.py        # POST /api/video/single, /api/video/transition
│           ├── edit.py         # POST /api/edit/inpaint, /api/edit/instruct, /api/edit/camera
│           └── export.py       # POST /api/export/renpy
│
├── frontend/                   # Vanilla JS frontend (no build step)
│   ├── index.html              # Single-page app shell
│   ├── styles.css              # All styling (dark theme, flexbox/grid layout)
│   └── src/
│       ├── main.js             # App entry, navigation routing, feature switching
│       ├── config.js           # Entity type definitions, feature/tab config
│       ├── state.js            # localStorage CRUD: entities, projects, shots, settings, galleries
│       ├── api.js              # Backend URL helpers, connection testing
│       ├── comfy-ws.js         # Multi-job WebSocket client for ComfyUI progress + preview
│       ├── jobs.js             # Centralized job manager with event bus
│       ├── assets.js           # Unified asset registry with Ren'Py manifest
│       └── ui/
│           ├── dom.js          # DOM query helpers ($, $$, escapeHtml)
│           ├── icons.js        # SVG icon library (Lucide-style, 40+ icons)
│           ├── forms.js        # Entity and storyboard form handlers, LoRA row management
│           ├── panels.js       # Entity editor/preview, storyboard editor/preview, shot detail,
│           │                   #   video generation, transitions, edit tools, Ren'Py export
│           ├── gallery.js      # Image gallery, detail viewer, step refinement, quick generation
│           ├── mappings.js     # BranchingWildcard mapping string builders
│           ├── settings.js     # Settings page renderer + connection status
│           └── camera-control-3d.js  # Three.js 3D camera angle picker
│
└── workflows/                  # ComfyUI workflow JSON files (API format)
    ├── image.json              # Legacy single-pass image generation
    ├── image_firstpass.json    # Step 1: base image + SaveLatent
    ├── image_secondpass.json   # Step 2: LoadLatent → upscale + face/hand detail
    ├── image_thirdpass.json    # Step 3: LoadImage → iterative upscale + face detail
    ├── video_prompt.json       # Ollama vision → video prompt text
    ├── video_single.json       # LTX 2.3 image-to-video (single frame input)
    ├── video_transition.json   # LTX 2.3 transition (start + end frame)
    ├── edit_instruct.json      # Qwen-Image-Edit instruction-based editing
    ├── edit_inpaint.json       # Qwen-Image-Edit inpainting with mask
    └── edit_camera.json        # Qwen-Image-Edit camera angle (+ Angles LoRA)
```

---

## Requirements

### Backend

Python 3.10+ with:

```
pip install fastapi uvicorn httpx pydantic
```

### ComfyUI Custom Nodes

- [BranchingWildcard](https://github.com/StableVibrations/Comfyui-BranchingWildcard) — required for prompt resolution and LoRA mapping
- [ComfyUI-VideoHelperSuite](https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite) — required for video output (VHS_VideoCombine, animated GIF previews)
- [ComfyUI-LTXVideo](https://github.com/Lightricks/ComfyUI-LTXTrick) — required for LTX 2.3 video generation
- [ComfyUI-Impact-Pack](https://github.com/ltdrdata/ComfyUI-Impact-Pack) — FaceDetailer / HandDetailer in steps 2 and 3
- [ComfyUI-Qwen-Image-Edit](https://github.com/...) — Qwen-Image-Edit-2511 for image editing workflows
- [ComfyUI-KJNodes](https://github.com/kijai/ComfyUI-KJNodes) — ImageResizeKJ, RTXVideoSuperResolution
- [ComfyUI-OllamaNodes](https://github.com/...) — OllamaConnectivityV2 / OllamaGenerateV2 for video prompt generation

### Frontend

No build step required. Vanilla JavaScript served as static files. Only external dependency is Three.js (loaded from CDN for the 3D camera picker).

---

## Setup

1. **Start ComfyUI** on the default port (8188) or configure the URL in settings.

2. **Start the backend:**
   ```bash
   cd backend
   python -m uvicorn main:app --host 0.0.0.0 --port 9000
   ```

3. **Serve the frontend:**
   ```bash
   cd frontend
   python -m http.server 8080
   ```
   Then open `http://localhost:8080` in your browser.

4. **Configure connection** — Click the gear icon to open Settings. Set the ComfyUI URL and Backend API URL, then click "Test Connection".

---

## Usage

### Entity Workflow

1. Navigate to a category tab (Styles, Characters, Locations, Actions) using the side navigation.
2. Fill in the entity form: name, wildcard tag, image prompt (desc1), video/motion prompt (desc2), image LoRAs, WAN LoRAs, optional checkpoint (styles only), and named variants.
3. Click "Save" to persist the entity to localStorage.
4. Use "Quick image" on the right panel to generate a test render using a random BranchingWildcard path.
5. Click any gallery thumbnail to open the detail viewer where you can refine through steps 2 and 3, view edits and videos, or add to a storyboard project.

### Storyboard Workflow

1. Switch to the "Storyboard" tab.
2. Create a project using the project bar (or use the default one).
3. Add shots by picking a style, character, location, and action from the card pickers, selecting variants via chip strips, then filling Ren'Py fields (scene label, speaker, dialogue, expression, render mode, transition).
4. Each shot card shows a **(+)** button — click it to generate the shot image.
5. Click a generated thumbnail to open the shot detail overlay with step navigation, entity info, refinement, video generation, and edit tools.

### Video Generation

- **Single shot video** — Open a shot detail and click "Generate Video". Uses the shot image as input with a prompt built from entity desc2 fields. Optionally generate the prompt first via Ollama.
- **Transition video** — When two adjacent shots both have images, a play button appears on the arrow between them. Click it to generate a transition clip interpolating between the two frames.

### Image Editing

From the shot detail overlay:

- **Instruct Edit** — Text-based edit instructions processed by Qwen-Image-Edit-2511.
- **Inpaint** — Draw a mask on the image, provide a prompt, and inpaint the region.
- **Camera Angle** — Interactive 3D picker (8 azimuth × 4 elevation × 3 distance) generates angle-adjusted images using Qwen + Angles LoRA.

### Ren'Py Export

Click the download icon in the storyboard form to export. The system builds a `.rpy` script with image definitions, scene labels, character dialogue, expressions, and transitions. Assets are downloaded from ComfyUI and organized into `game/images/bg/`, `game/images/characters/`, and `game/images/cg/` directories based on render mode.

---

## Frontend Module Reference

All modules live in the `SB` global namespace. No build system — scripts are loaded in dependency order via `<script>` tags in `index.html`.

### Script Load Order

```
Three.js (CDN) → config.js → state.js → ui/dom.js → ui/mappings.js →
api.js → comfy-ws.js → jobs.js → assets.js → ui/settings.js →
ui/icons.js → ui/forms.js → ui/gallery.js → ui/camera-control-3d.js →
ui/panels.js → main.js
```

---

### config.js — Application Constants

Defines the entity types and feature/tab structure used throughout the app.

| Export | Type | Description |
|--------|------|-------------|
| `SB.ENTITY_TYPES` | `string[]` | `["styles", "characters", "locations", "actions"]` |
| `SB.FEATURES` | `object[]` | Feature definitions with `{ id, label, icon, side }` for nav rendering |

---

### state.js — Global State & localStorage CRUD

Central persistence layer. All data flows through these functions.

**Entity CRUD** — Storage key: `bw_entities_{type}`

| Function | Returns | Description |
|----------|---------|-------------|
| `SB.loadEntities(type)` | `Entity[]` | Load all entities for type |
| `SB.saveEntities(type, list)` | void | Save entity list |
| `SB.addEntity(type, entity)` | `Entity` | Push new entity, save, return it |
| `SB.deleteEntity(type, id)` | void | Remove entity by id |

**Entity Object:**
```javascript
{
  id: "styles_abc123",        // type prefix + random
  name: "Cinematic",
  tag: "cinematic",           // wildcard tag (used in BW path)
  desc1: "cinematic lighting, dramatic shadows, ...",     // image prompt
  desc2: "sweeping camera movement, dramatic angles, ...", // video/motion prompt
  notes: "",
  checkpoint: "sd_xl_base.safetensors",  // styles only
  imageLoras: [{ id, path, strength }],
  wanLoras: [{ id, path, strength, lowmem }],
  variants: [{ id, name, tag, desc1, desc2 }],
  createdAt: 1713300000000
}
```

**Project Management** — Storage keys: `bw_projects`, `bw_active_project`

| Function | Returns | Description |
|----------|---------|-------------|
| `SB.loadProjects()` | `Project[]` | All projects |
| `SB.saveProjects(list)` | void | Save projects |
| `SB.getActiveProjectId()` | `string\|null` | Current project ID |
| `SB.setActiveProjectId(id)` | void | Switch project |
| `SB.createProject(name)` | `Project` | Create + auto-activate |
| `SB.deleteProject(id)` | void | Delete project + associated shots |
| `SB.renameProject(id, name)` | void | Rename project |

**Storyboard Shots** — Storage key: `bw_shots_{projectId}`

| Function | Returns | Description |
|----------|---------|-------------|
| `SB.loadStoryboardShots()` | `Shot[]` | Shots for active project |
| `SB.saveStoryboardShots(shots)` | void | Save shots |

**Shot Object:**
```javascript
{
  id: "shot_abc123",
  label: "Shot 01",
  styleId: "styles_xxx",       // entity references (nullable)
  characterId: "characters_xxx",
  locationId: "locations_xxx",
  actionId: "actions_xxx",
  styleVariant: "",            // variant tag or empty
  characterVariant: "",
  locationVariant: "",
  actionVariant: "",
  notes: "",
  // Ren'Py fields
  sceneLabel: "classroom_day",
  speaker: "Alice",
  dialogue: "Hello there!",
  expression: "happy",
  renpyTransition: "dissolve",
  renderMode: "scene",         // "scene" | "sprite" | "bg"
  // Generation state (set after image gen)
  imageUrl: "/view?filename=...",
  videoUrl: "/view?filename=...",
  transitionVideoUrl: "/view?filename=...",
  steps: { "2": [url], "3": [url] },
  params: { seed: 12345, ... },
  _viewStep: 1,               // UI state: which step is displayed
  _baseImageUrl: "...",        // original base image (before edits)
}
```

**Gallery Persistence (Legacy)** — Storage key: `bw_gallery_{type}`

| Function | Returns | Description |
|----------|---------|-------------|
| `SB.loadGallery(type, entityId)` | `GalleryItem[]` | Gallery for entity |
| `SB.saveGallery(type, entityId, list)` | void | Save gallery |
| `SB.addImageToGallery(type, entityId, url, meta, params)` | `GalleryItem[]` | Push image |
| `SB.addImageToAllGalleries(url, meta, params)` | void | Add to all referenced entity galleries |
| `SB.getLatestGalleryImage(type, entityId)` | `string\|null` | Most recent URL |
| `SB.addEditToGalleryItem(baseUrl, meta, editEntry)` | void | Attach edit result |
| `SB.addVideoToGalleryItem(baseUrl, meta, videoEntry)` | void | Attach video result |
| `SB.findGalleryItemByUrl(url)` | `{item, galleryType, entityId}\|null` | Find owner |
| `SB._updateGalleryItemSteps(item)` | void | Sync step data across all galleries |

**Gallery Item:**
```javascript
{
  id: "img_abc123",
  url: "/view?filename=ComfyUI_00042.png&type=output",
  createdAt: 1713300000000,
  meta: { style: {id,name,tag}, character: {...}, location: {...}, action: {...} },
  params: { seed: 12345 },
  steps: { "1": [url], "2": [url], "3": [url] },
  edits: [{ type: "instruct"|"inpaint"|"camera", url, prompt, createdAt }],
  videos: [{ url, prompt, createdAt }]
}
```

**Settings** — Storage key: `bw_settings`

| Function | Returns | Description |
|----------|---------|-------------|
| `SB.loadSettings()` | `object` | Merged defaults + localStorage |
| `SB.saveSettings(settings)` | void | Save full settings |
| `SB.getSetting(key)` | `any` | Get single value |

`SB.SETTINGS_DEFAULTS` contains all defaults organized in groups: Connection (comfyUrl, apiBaseUrl), Image (seed, width, height, checkpoint, upscale factor/steps), Video (seed, width, height, length, cfg, frameRate, ltxModel), Ollama (url, model, seed, temperature), Node IDs (all workflow node mappings), and Path Tokens (compositions, angles as CSV).

**Global In-Memory State:**

| Property | Description |
|----------|-------------|
| `SB.state.activeFeature` | Current tab ID |
| `SB.state.activeEntity` | Proxy tracking active entity ID per type: `{ styles, characters, locations, actions }` |
| `SB.state.storyboardShots` | In-memory shot array for active project |
| `SB.lastStepOutputs` | `{ "type:id": { "1": [urls], "2": [...], "3": [...] } }` — step outputs per entity |
| `SB.lastStepSelected` | Tracks which step is displayed per entity |

---

### main.js — Navigation & Feature Routing

Entry point. Renders the sidebar navigation and dispatches to the appropriate renderers when features change.

| Function | Description |
|----------|-------------|
| `SB.NAV` | Navigation structure with Storyboard and Library (Styles, Characters, Locations, Actions) groups |
| `SB.renderNav()` | Render left sidebar nav buttons |
| `SB.setActiveFeature(featureId)` | Switch feature, persist to sessionStorage, re-render panels |
| `SB.renderFeaturePanels(featureId)` | Dispatch: "storyboard" → editor+preview, entity types → entityEditor+entityPreview, "settings" → settingsPanel |
| `SB.updateActiveSideTabs()` | Update visual active states in nav |

**Initialization (DOMContentLoaded):** Render nav, set active feature, test connection, wire settings toggle.

---

### api.js — Backend URL Helpers

| Function | Returns | Description |
|----------|---------|-------------|
| `SB.getComfyUrl()` | `string` | Trimmed ComfyUI URL from settings |
| `SB.getApiBaseUrl()` | `string` | Trimmed backend API base URL |
| `SB.getApiRunUrl()` | `string` | Legacy: `{apiBase}/api/run` |
| `SB.testConnection()` | `Promise<boolean>` | Calls `/api/system-ping`, updates status indicator |

All backend calls include the `x-comfyui-url` header for CORS bypass.

---

### comfy-ws.js — Multi-Job WebSocket Client

Manages a single shared WebSocket connection to ComfyUI, routing progress/preview events to multiple concurrent jobs. Handles binary preview frames with automatic image format detection and GIF loop patching.

**Public API:**

| Function | Description |
|----------|-------------|
| `SB.comfyWs.track(comfyUrl, clientId, promptId, callbacks)` | Track a job on the shared WS. Callbacks: `{ onNode, onProgress, onPreview, onComplete }` |
| `SB.comfyWs.untrack(promptId)` | Stop tracking one job (WS stays open) |
| `SB.comfyWs.start(comfyUrl, clientId, promptId, callbacks)` | Stop all, track one (backward compat) |
| `SB.comfyWs.stop()` | Stop everything — all jobs + close WS |

**Callback Signatures:**

| Callback | Data | Description |
|----------|------|-------------|
| `onNode(info)` | `{ node }` | Currently executing node ID |
| `onProgress(info)` | `{ step, totalSteps, percent }` | KSampler progress |
| `onPreview(data)` | `{ url, mime, fromNode? }` | Preview image (blob URL or patched GIF blob) |
| `onComplete(data)` | `{ prompt_id }` | Job execution finished |

**Internal Architecture:**

- **Message routing:** JSON messages contain `prompt_id` and are routed to the matching tracked job. Binary frames have no prompt_id and route to `_activePromptId` (most recently queued).
- **Auto-reconnect:** On unexpected close, reconnects with exponential backoff (max 12 attempts). All tracked jobs survive reconnection.
- **Poll fallback:** Each tracked job gets a 2.5s polling timer that calls `/api/history/{promptId}` as a safety net if WS misses the completion event.
- **Binary preview handling:** Scans for image magic bytes (JPEG `FF D8 FF`, PNG `89 50 4E 47`, GIF `47 49 46 38`, WebP `52 49 46 46...57 45 42 50`) in the first 1024 bytes. Skips ComfyUI/VHS headers automatically.
- **GIF loop patching (`_patchGifLoop`):** VHS animated GIF previews often have loop count = 1 (play once). The code finds the NETSCAPE 2.0 application extension block and sets the loop count bytes to 0 (infinite loop) before creating the blob URL.
- **Executed event handling:** When VHS emits a GIF preview via the `executed` JSON event, the code fetches the GIF from the `/view` URL, patches it for infinite looping, and emits it as a patched blob URL.

**Image Format Detection (`detectMime`):**

| Magic Bytes | Format |
|-------------|--------|
| `89 50 4E 47` | PNG |
| `FF D8 FF` | JPEG |
| `47 49 46 38` | GIF |
| `52 49 46 46 ... 57 45 42 50` | WebP |
| `42 4D` | BMP |

---

### jobs.js — Centralized Job Manager

Event-driven job lifecycle manager. Wraps `comfy-ws.js` with higher-level abstractions: job types, result extraction, persistence across page reloads.

**Job Object:**
```javascript
{
  id: "job_abc123",
  type: "image"|"video"|"edit_instruct"|"edit_inpaint"|"edit_camera"|"apose"|"video_prompt"|"transition",
  shotIdx: number | null,
  entityId: string | null,
  entityType: string | null,
  promptId: "comfyui-prompt-uuid",
  comfyUrl: "http://127.0.0.1:8188",
  percent: 0-100,
  status: "Sampling step 5/20...",
  previewUrl: "blob:...",
  result: { outputs, seed, imageUrl|videoUrl|editUrl|text, histData },
  error: string | null,
  createdAt: timestamp,
  completedAt: timestamp | null,
  meta: { /* arbitrary */ }
}
```

**Public API:**

| Function | Returns | Description |
|----------|---------|-------------|
| `SB.jobs.on(event, callback)` | `unsubscribe()` | Listen to: "start", "node", "progress", "preview", "fetching", "complete", "error" |
| `SB.jobs.start(opts)` | `string` (jobId) | Create + track job. Opts: `{ type, shotIdx?, entityId?, entityType?, comfyUrl, clientId, promptId, meta?, onComplete?, onError?, ... }` |
| `SB.jobs.getAll()` | `Job[]` | All jobs |
| `SB.jobs.getActive()` | `Job[]` | In-progress jobs |
| `SB.jobs.getById(jobId)` | `Job\|null` | Get by ID |
| `SB.jobs.getForShot(shotIdx, type?)` | `Job\|null` | First active job for shot |
| `SB.jobs.getForEntity(entityId, type?)` | `Job\|null` | First active job for entity |

**Result Extraction by Type:**

| Job Type | Result Field | Source |
|----------|-------------|--------|
| `image` | `result.imageUrl` | `outputs[0]` — first output URL |
| `video`, `transition` | `result.videoUrl` | `SB._extractVideoUrl()` — searches VHS_VideoCombine/SaveVideo nodes |
| `edit_*` | `result.editUrl` | `SB._extractEditUrl()` — searches SaveImage node output |
| `video_prompt` | `result.text` | `_extractTextOutput()` — ShowText node 9 |

**Persistence:** Active jobs (non-completed, < 30 min old) saved to `bw_active_jobs` in localStorage. Restored on page load and re-tracked via WS polling.

---

### assets.js — Unified Asset Registry

Single source of truth for all generated media. Replaces fragmented per-entity gallery storage with a project-scoped asset store.

**Asset Object:**
```javascript
{
  id: "asset_abc_xyz",
  url: "/view?filename=...",
  type: "image"|"video"|"edit"|"apose"|"sprite"|"bg",
  shotIdx: number | null,
  shotId: string | null,
  renderMode: "scene"|"sprite"|"bg" | null,
  sourceEntity: {
    style: { id, name, tag } | null,
    character: { id, name, tag } | null,
    location: { id, name, tag } | null,
    action: { id, name, tag } | null
  },
  params: { seed, ... } | null,
  prompt: string | null,
  expression: string | null,
  sceneLabel: string | null,
  parentUrl: string | null,        // for edits/videos: the source image
  meta: { editType: "instruct"|"inpaint"|"camera" },
  createdAt: timestamp
}
```

**Public API:**

| Function | Returns | Description |
|----------|---------|-------------|
| `SB.assets.add(asset)` | `Asset` | Add or merge (dedup by URL). Auto-syncs to legacy gallery (except videos). |
| `SB.assets.addEdit(parentUrl, editUrl, editType, prompt)` | `Asset` | Add edit linked to parent image |
| `SB.assets.addVideo(shotImageUrl, videoUrl, prompt)` | `Asset` | Add video linked to shot image |
| `SB.assets.query(filters)` | `Asset[]` | Filter by `{ type?, renderMode?, entityId?, shotIdx?, sceneLabel? }`. Newest first. |
| `SB.assets.getByUrl(url)` | `Asset\|null` | Lookup by URL |
| `SB.assets.getById(id)` | `Asset\|null` | Lookup by ID |
| `SB.assets.getEditsFor(parentUrl)` | `Asset[]` | All edits of a base image |
| `SB.assets.getVideosFor(parentUrl)` | `Asset[]` | All videos of a base image |
| `SB.assets.renpyManifest()` | `Manifest` | Ren'Py-ready manifest with clean filenames organized into `{ sprites, backgrounds, scenes, edits, videos }` |

**Storage:** `bw_assets_{projectId}` — JSON array, newest first.

**Migration:** Auto-migrates from old per-entity gallery format on first load. Imports all gallery items, edits, and videos with dedup.

**Legacy Sync:** New image/edit assets are synced back to the old per-entity gallery format for backward compatibility. Video assets are excluded from legacy sync (they're stored in `galleryItem.videos[]` via `addVideoToGalleryItem`).

---

### ui/dom.js — DOM Helpers

| Function | Description |
|----------|-------------|
| `SB.$(selector)` | `document.querySelector` wrapper |
| `SB.$$(selector)` | `Array.from(document.querySelectorAll)` wrapper |
| `SB.escapeHtml(str)` | Escape `&`, `<`, `>`, `"`, `'` for safe HTML insertion |

---

### ui/icons.js — SVG Icon Library

Inline SVG icon rendering using Lucide-style paths.

| Function | Returns | Description |
|----------|---------|-------------|
| `SB.icon(name, size?)` | `string` (SVG) | Render icon. Default size 16px. 40+ icons available. |
| `SB.iconLabel(iconName, text, iconSize?)` | `string` (HTML) | `<span class="icon-label">icon text</span>` |

Available icons: film, palette, user, map-pin, zap, settings, plus, trash, x, check, save, download, upload, refresh-cw, edit, copy, eraser, play, video, image, camera, sparkles, wand, layers, grid, layout, move, message-square, smile, tag, bookmark, type, body, clapperboard, git-branch, shuffle, monitor, sliders, paintbrush, file-text, wifi, chevron-right, arrow-right.

---

### ui/forms.js — Form Handlers

**LoRA Row Management:**

| Function | Description |
|----------|-------------|
| `SB.addImageLoraRow(container, initial?)` | Append image LoRA row (path + strength) |
| `SB.addWanLoraRow(container, initial?)` | Append WAN LoRA row (path + strength + lowmem flag) |
| `SB.wireLoraRow(row, container)` | Wire remove button behavior |
| `SB.collectLorasFromForm(form)` | Extract `{ imageLoras, wanLoras }` arrays from form |

**Entity Form:** `SB.handleEntityFormSubmit(event)` — Collects all fields (name, tag, desc1, desc2, notes, checkpoint, imageLoras, wanLoras, variants), creates or updates entity, re-renders panels.

**Storyboard Form:** `SB.handleStoryboardSubmit(event)` — Collects shot data (scene label, entity IDs, variants, Ren'Py fields, render mode), creates shot object, saves, preserves form selections for the next shot.

---

### ui/panels.js — Main Panel Renderers

The largest module. Renders left (control) and right (generation/preview) panels for all features.

**Entity Editor (Left Panel):**

| Function | Description |
|----------|-------------|
| `SB.renderEntityEditor(type, title, subtitle)` | Card strip of entities + full form with LoRA rows, variants, etc. |
| `SB.buildEntityCardStrip(type, entities, activeEntity)` | Render clickable entity card strip HTML |

**Entity Preview (Right Panel):**

| Function | Description |
|----------|-------------|
| `SB.renderEntityPreview(type, title)` | Wildcard mapping snippet + quick-image generator + step gallery + A-pose (chars only) + full gallery |

**Storyboard Editor (Left Panel):**

| Function | Description |
|----------|-------------|
| `SB.renderStoryboardEditor()` | Project bar + shot form with card pickers, variant chips, Ren'Py fields, export/clear buttons |

**Storyboard Preview (Right Panel):**

| Function | Description |
|----------|-------------|
| `SB.renderStoryboardPreview()` | Visual shot cards with thumbnails, entity chips, generation buttons, transition arrows with video gen |

**Shot Detail Overlay:**

| Function | Description |
|----------|-------------|
| `SB._showShotDetail(shotIdx)` | Modal: step card fan, refine/upscale buttons, video gen, edit tools, metadata, update/delete controls |

**Generation Functions:**

| Function | Description |
|----------|-------------|
| `SB._generateShotImage(shotIdx)` | Queue step 1 image for a shot |
| `SB._generateShotVideo(shotIdx)` | Queue LTX video from shot image |
| `SB._showTransitionDetail(fromIdx, toIdx)` | Inline transition panel between two shots |
| `SB._generateAPose(entity, btn)` | Generate neutral A-pose reference (characters only) |

**Edit Tools:**

| Function | Description |
|----------|-------------|
| `SB._showEditPanel(shotIdx, overlay)` | Tabbed edit panel: Instruct / Inpaint / Camera |

**Ren'Py Export:**

| Function | Description |
|----------|-------------|
| `SB.exportRenpy()` | Build .rpy script + asset manifest, POST to `/api/export/renpy`, download from ComfyUI |

**Video URL Extraction:**

| Function | Description |
|----------|-------------|
| `SB._extractVideoUrl(histData, promptId)` | Search VHS_VideoCombine/SaveVideo output nodes for video file URL |
| `SB._extractEditUrl(histData, stage)` | Search SaveImage output for edit result URL |

---

### ui/gallery.js — Gallery & Detail Viewer

**Gallery Rendering:**

| Function | Description |
|----------|-------------|
| `SB.renderEntityGallery(type, entityId)` | Filtered thumbnail grid with filter buttons (all/styles/chars/locations/actions) |
| `SB.resolveImageUrl(url)` | Convert `/view?...` to full ComfyUI URL |

**Image Detail Overlay:**

| Function | Description |
|----------|-------------|
| `SB._showImageDetail(item, galleryItems, currentIdx)` | Modal: step card fan with peek effect, refine buttons, metadata line, "Add to Storyboard" action, edits bundle, videos bundle, side gallery navigation |

**Quick Generation:**

| Function | Description |
|----------|-------------|
| `SB.generateQuickImageForEntity(type, entityId, btn)` | Generate image using random BW path, store in `SB.lastStepOutputs`, update gallery |

**Refinement:**

| Function | Description |
|----------|-------------|
| `SB._refineImage(item, galleryItems, currentIdx, overlay, step)` | Queue step 2/3 refinement, update `item.steps`, sync across galleries |

**Gallery State:**

| Property | Description |
|----------|-------------|
| `SB._galleryFilter` | Active filter: `"all"\|"styles"\|"characters"\|"locations"\|"actions"` |

---

### ui/mappings.js — BranchingWildcard Mapping Builders

Builds the hierarchical wildcard mapping strings that feed into the BranchingWildcard ComfyUI node.

**Mapping Tree Structure:**
```
Styles (root) → Compositions → Angles → Characters → Actions → Locations (leaf)
```

| Function | Target Node | Description |
|----------|-------------|-------------|
| `SB.buildBranchingWildcardMapping(libs)` | — | Build combined mapping string from all entity libraries |
| `SB.buildActionsMapping(libs)` | — | Actions-only mapping (legacy) |
| `SB.buildImageLoraMapping(libs)` | Node 108 | Image LoRA mapping: `tag:lora1@strength1,lora2@strength2` per line |
| `SB.buildWanLoraMapping(libs)` | — | WAN LoRA mapping (includes `:lowmem` flag where set) |
| `SB.buildCombinedMapping(libs)` | Node 108 | Full combined mapping: Styles + Compositions + Angles + Entities with inline descriptions |
| `SB.buildWildcardPreviewSnippet(entity)` | — | Readable preview of entity mapping + LoRAs for the editor |

**BranchingWildcard Format Rules:**

1. Only lines containing `>` are processed (lines without `>` are silently ignored).
2. Format: `tag:desc1:desc2>child1|child2|child3`
3. Descriptions attach via `:` — `tag:image prompt:video prompt`
4. Children on the right side of `>`, separated by `|`.
5. Path tokens joined with `>` traverse the tree deterministically.
6. Leaf node descriptions must appear inline as children — standalone definition lines are skipped by the parser.

---

### ui/settings.js — Settings Panel

| Function | Description |
|----------|-------------|
| `SB.renderSettingsPanel()` | Full settings page: Connection, Image, Video, Ollama, Node IDs, Path Tokens |
| `SB.setStatus(connected)` | Update connection status indicator (green dot / orange dot) |
| `SB.wireConnectionButton()` | Wire test button to `SB.testConnection()` |

---

### ui/camera-control-3d.js — 3D Camera Angle Picker

Interactive Three.js viewport for selecting camera angle presets. Used by the camera edit tool.

**Preset Grid:** 8 azimuth × 4 elevation × 3 distance = 96 possible presets.

| Dimension | Presets |
|-----------|---------|
| Azimuth | front, front-right, right, back-right, back, back-left, left, front-left |
| Elevation | low angle, eye level, high angle, overhead |
| Distance | close-up, medium shot, wide shot |

**Public API:**

| Function | Description |
|----------|-------------|
| `SB.CameraControl3D.init(containerId, callbacks)` | Initialize 3D view. Callbacks: `{ onAzimuthChange, onElevationChange, onDistanceChange, onChange }` |

Three colored arcs for drag interaction: green (azimuth), pink (elevation), amber (distance). Snaps to nearest preset on release.

---

## Backend Reference

### Pydantic Models (`models.py`)

| Model | Fields | Used By |
|-------|--------|---------|
| `StageParams` | positive/negative prompt, seed, width, height, mapping_styles, image_lora_mapping, lora_mapping, path, checkpoint, latent_filename, input_image, save_latent_prefix | Image workflows |
| `VideoParams` | positive/negative prompt, seed, width, height, length, steps, cfg, frame_rate, ltx_model, start_image, end_image | Video workflows |
| `EditParams` | positive/negative prompt, edit_instruction, seed, steps, cfg, denoise, checkpoint, flux_model, qwen_model, camera_prompt, lora_name, lora_strength, source_image, mask_image | Edit workflows |
| `PromptGenParams` | keywords, source_image, ollama_url, ollama_model, ollama_seed, ollama_enable_seed, ollama_temperature, system_prompt, resize_width, resize_height | Ollama prompt gen |
| `LoRAItem` | name, strength_model, strength_clip | LoRA stacking |
| `RunPayload` | stage, params (StageParams) | Legacy `/api/run` |

### Parameter Maps (`param_maps.py`)

Maps logical parameter names to ComfyUI workflow node paths `(nodeId, "inputs", fieldName)`.

| Map | Workflow | Key Nodes |
|-----|----------|-----------|
| `IMAGE_FIRST_PARAM_MAP` | `image_firstpass.json` | Seed(82), Size(99), Mapping(108), BW(93), Checkpoint(83), SaveLatent(200) |
| `IMAGE_SECOND_PARAM_MAP` | `image_secondpass.json` | Same base + LoadLatent(201) |
| `IMAGE_THIRD_PARAM_MAP` | `image_thirdpass.json` | Same base + LoadImage(202) |
| `VIDEO_PROMPT_PARAM_MAP` | `video_prompt.json` | Ollama(1), LoadImage(2), Resize(3), Keywords(4), SystemPrompt(6), Options(7) |
| `VIDEO_SINGLE_PARAM_MAP` | `video_single.json` | Prompt(121/110), Seed(115), Size(197), Frames(112), FPS(129/130), CFG(128), UNET(215), LoRAs(132/184), StartImage(195) |
| `VIDEO_TRANSITION_PARAM_MAP` | `video_transition.json` | Same as single + end_image placeholder |
| `EDIT_INSTRUCT_PARAM_MAP` | `edit_instruct.json` | Prompt(112), Seed/Steps/CFG(106), Source(41), UNET(108), Lightning LoRA(102) |
| `EDIT_INPAINT_PARAM_MAP` | `edit_inpaint.json` | Same as instruct + Mask(42) |
| `EDIT_CAMERA_PARAM_MAP` | `edit_camera.json` | CameraPrompt(112), Angles LoRA(109), Source(41), UNET(108) |

### API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/system-ping` | Health check (proxies to ComfyUI `/system_stats`) |
| GET | `/api/config` | Stage defaults from workflow configuration |
| POST | `/api/queue` | Queue a workflow, return `{ prompt_id }` immediately |
| POST | `/api/run` | Queue workflow and poll until complete (legacy) |
| GET | `/api/history/{prompt_id}` | Get execution history, outputs, and metadata |
| POST | `/api/refine` | Re-run step 1 with latent saving |
| POST | `/api/refine/step2` | Queue step 2 (LoadLatent → upscale + detail) |
| POST | `/api/refine/step3` | Queue step 3 (LoadImage → iterative upscale) |
| POST | `/api/video/single` | Generate video from single image |
| POST | `/api/video/transition` | Generate transition video from two images |
| POST | `/api/edit/instruct` | Instruction-based image edit |
| POST | `/api/edit/inpaint` | Inpaint with mask |
| POST | `/api/edit/camera` | Camera angle adjustment |
| POST | `/api/export/renpy` | Download assets + save .rpy script to exports directory |

All endpoints accept `x-comfyui-url` header to override the default ComfyUI URL.

---

## Data Flow Examples

### Entity → Quick Image → Gallery

```
User fills entity form → SB.handleEntityFormSubmit() → saves to localStorage
  → User clicks "Quick image"
  → SB.generateQuickImageForEntity()
    → SB.buildCombinedMapping(libs) → mapping string for BW node
    → Random path: pick entities + composition + angle
    → POST /api/queue { stage: "image_first", params: { mapping, path, seed, ... } }
    → Backend loads image_firstpass.json, injects params via IMAGE_FIRST_PARAM_MAP
    → Returns { prompt_id }
  → SB.jobs.start({ type: "image", promptId, ... })
    → SB.comfyWs.track() → WebSocket progress/preview/complete events
  → onProgress → update percent bar
  → onPreview → show preview image (blob URL, GIF patched for loop)
  → onComplete → SB.jobs fetches /api/history → extracts output URL
    → SB.addImageToAllGalleries(url, meta, params)
    → SB.assets.add({ url, type: "image", sourceEntity, ... })
    → Gallery re-renders with new thumbnail
```

### Shot → Step Refinement → Video

```
User creates shot (entity picks + Ren'Py fields)
  → SB.handleStoryboardSubmit() → saves shot to bw_shots_{projectId}

User clicks (+) on shot card
  → SB._generateShotImage(shotIdx) → queues step 1
  → onComplete → shot.imageUrl set, thumbnail renders

User clicks "Refine to Step 2"
  → SB._refineImage(item, ..., 2)
  → POST /api/refine/step2 { latent from step 1 }
  → onComplete → shot.steps["2"] updated

User clicks "Generate Video"
  → SB._generateShotVideo(shotIdx)
  → POST /api/video/single { start_image: shot image, prompt: desc2 fields }
  → onPreview → animated GIF preview (loop-patched)
  → onComplete → shot.videoUrl set
    → SB.assets.addVideo(imageUrl, videoUrl, prompt)
    → SB.addVideoToGalleryItem(baseUrl, meta, { url, prompt })
```

### Ren'Py Export

```
User clicks export icon
  → SB.exportRenpy()
  → Iterates shots, builds Ren'Py image definitions + script
  → Categorizes by renderMode: "sprite" → characters/, "bg" → bg/, "scene" → cg/
  → POST /api/export/renpy { project_name, assets: [{url, filename}], rpy_content }
  → Backend downloads each asset from ComfyUI → saves to exports/{project}/game/images/
  → Saves .rpy script alongside
  → Returns { path, downloaded, errors }
```

---

## BranchingWildcard Mapping Format

The BW parser only processes lines containing `>`. Each line defines parent-to-child relationships:

```
Styles>cinematic|anime
cinematic:cinematic lighting, dramatic shadows>Full|portrait
Full>side|high|dutch
side>alice|bob
alice:a woman with red hair, blue dress>walking|standing
walking:walking slowly through the scene>PARK:outdoor park with cherry blossoms|CITY:busy city street at night
```

Key rules:

1. Lines without `>` are silently ignored.
2. Tags use `:` to attach descriptions: `tag:desc1` or `tag:desc1:desc2` (desc1 = image, desc2 = video/motion).
3. Children appear right of `>`, separated by `|`.
4. Leaf node descriptions must appear inline as children of their parent — standalone definition lines are skipped.
5. The frontend sends an explicit path (e.g., `Styles>cinematic>Full>side>alice>walking>PARK`) to ensure deterministic selection.
6. The BW node concatenates all descriptions along the path into the final prompt.

---

## Workflow Customization

The workflow JSON files in `workflows/` are standard ComfyUI API format. To customize:

1. Design your workflow in ComfyUI.
2. Export it via "Save (API Format)".
3. Replace the corresponding JSON file.
4. Update the node IDs in Settings (Advanced panel) if they changed.
5. Update `param_maps.py` if the parameter → node mapping changed.

The backend injects parameters by node ID path (e.g., node `"82"` → `inputs.seed`).

---

## Data Storage

All frontend data is stored in the browser's localStorage:

| Key Pattern | Contents |
|-------------|----------|
| `bw_entities_{type}` | Entity definitions per type (styles, characters, locations, actions) |
| `bw_gallery_{type}` | Legacy per-entity image galleries (auto-synced from asset registry) |
| `bw_assets_{projectId}` | Unified asset registry — all images, videos, edits |
| `bw_projects` | List of storyboard projects |
| `bw_active_project` | Currently selected project ID |
| `bw_shots_{projectId}` | Shots array per project |
| `bw_settings` | All user-configurable settings |
| `bw_active_jobs` | Persisted in-progress jobs (restored on reload) |

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `COMFYUI_URL` | `http://127.0.0.1:8188` | ComfyUI server URL (overridden by settings or `x-comfyui-url` header) |

---

## License

This project is provided as-is for personal and creative use.
