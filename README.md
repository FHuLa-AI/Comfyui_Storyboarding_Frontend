# SB Studio (StoryBoard)
# EARLY WIP EXPECT ANYTHING TO CHANGE/BREAK
A local-first studio for building AI-generated visual stories. Define reusable **entities** (styles, characters, locations, actions), develop characters with A-Poses, reference sheets, multi-view contact sheets and animated **showcase videos**, then compose everything into **storyboard shots** — including multi-character shots staged on a visual canvas with regional prompting and per-actor structural control — with multi-step image refinement, video generation, image editing, and Ren'Py visual-novel export — all driven by [ComfyUI](https://github.com/comfyanonymous/ComfyUI).

---

## Overview

SB Studio is a two-part application that runs entirely on your machine:

- **Frontend** — a vanilla-JavaScript single-page app (no build step) living under the global `window.SB` namespace. All project data is stored locally in the browser via an IndexedDB-backed store (`SB.db`).
- **Backend** — a FastAPI server that *also serves the frontend*. It loads ComfyUI workflow JSON, injects parameters, queues jobs, proxies the ComfyUI WebSocket, and handles exports. One server (default port **9000**) hosts both the UI and the API.

**Prompt assembly (images — the "direct path"):** image prompts are assembled in the frontend as a single `resolved_prompt` string plus a literal `lora_stack` list, injected straight into the workflow's encode + LoRA-stack nodes. The older [BranchingWildcard](https://github.com/StableVibrations/Comfyui-BranchingWildcard) ComfyUI node is **retired for image generation** but still drives the **video** paths (WAN SVI per-segment LoRA swapping), so the node remains a requirement.

The app is **architecture-aware**: each entity can carry per-architecture *render profiles* across the five supported image architectures (Illustrious/SDXL, Flux, Anima, Z-Image, Krea 2), and the backend selects the matching image workflow per architecture.

---

## Key Features

### Entities & prompting
- **Entity library** — Styles, Characters, Locations, Actions, each with image and video/motion prompts, **canonical traits** (an arch-neutral description that drives prompt drafting), per-architecture **render profiles**, image/WAN LoRAs, and optional checkpoints.
- **Branching characters** — characters form hierarchies via a `parentId` + child tags (e.g. `kael` → `kael_battle`), so variants inherit traits from their parent.
- **Arch-aware resolution** — the scene style's architecture gates everything: image LoRAs are hard-excluded on arch mismatch, prompt text soft-falls-back (profile → canonical → default).

### Character development (the character panel)
A character opens into a three-tab panel: **Showcase · Ref Sheet · Training**.
- **Showcase** — a two-pass WAN video that animates the character through varied scenes. Pass 1 makes a low-res preview to review; Pass 2 upscales/refines to a final clip. The prompt is written from a free-text **action/type** field plus the character's canonical traits via a local vision LLM (gender inferred from the traits). Each multi-view contact sheet keeps **its own** showcase video.
- **Ref Sheet** — a per-cell sheet of reference angles (front, sides, back, ¾, above) **plus** the showcase angles and a dedicated **A-Pose** cell. Each view can be generated **with and without background** (both stored, per-cell toggle), enlarged in a lightbox, or filled from the gallery.
- **Multi-view contact sheet** — face-front, face-side, full-body + reference composited into the sheet that feeds the showcase. Ref Sheet and Multiview are two views of the **same sheet** — they share the selected source and any common cells; switching the selected sheet swaps both.
- **Training** — batch-generate a training-data set (compositions / angles / styles / actions / locations axes) with captions, exportable as a ZIP.

### Storyboard
- **Projects & shots** — organize shots into projects; each shot references its cast + location + action and renders as a visual card with thumbnails and connectors.
- **Shot composer (shelf + stage)** — stage multi-character shots by dragging cast members onto a canvas: per-actor pose skeletons (DWPose), placement/scale by direct manipulation, speech-bubble "what are they doing" lines, orientation toggle (9:16 / 16:9 / 1:1). The in-progress draft persists across refreshes.
- **Regional prompting** — placed characters become masked regions: **Attention Couple** (hard separation via `AttentionCouplePPM`, Illustrious only) or **masked prompting** (native `ConditioningSetMask`, model-agnostic), toggled on the stage. A per-character **detail pass** (Impact detailers) can re-render each actor's region for LoRA identity isolation.
- **Per-actor structural control** — each actor's pose / depth / canny maps are clipped to their SAM subject mask and composited into overall control maps.
- **3-step image pipeline** — base generation (with latent saving) → upscale + face/hand detail → iterative upscale. Each step builds on the last.
- **Image editing** — instruct edit, inpaint (mask), camera-angle (3D picker), color-paint, outpaint, SAM segment, and background removal (Qwen-Image-Edit).
- **Video** — single-shot and transition clips (LTX), the WAN SVI **segment/take tree** (extend, redo as sibling takes, per-segment end frames), LTX chains, plus the character showcase (WAN).
- **Editor (timeline v1)** — assemble generated clips into a film with a frame-proportional timeline and ffmpeg concat export.
- **Ren'Py export** — emit a `.rpy` script with assets organized into backgrounds / character sprites / CG scenes.

### Platform
- **Real-time preview** — a backend-proxied ComfyUI WebSocket streams progress and preview frames; animated previews loop; jobs survive navigation and page reloads (universal resume).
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
│       ├── workflow.py              # Load workflow JSON + inject params + runtime switch
│       │                            #   + build_regions / build_attention_couple / build_detailers
│       ├── comfy_client.py          # ComfyUI HTTP API wrapper
│       ├── param_maps.py            # Node-level parameter maps per workflow
│       ├── feature_workflows.py     # Feature-slot bindings (validate / store / spec)
│       ├── custom_workflows.py      # Imported user workflows ("app mode")
│       ├── media.py                 # Media probe / frame / concat service (ffmpeg)
│       ├── wan_svi_builder.py       # Build WAN-SVI segment/chain graphs (defaults live HERE)
│       ├── ltx_chain_builder.py     # Build LTX multi-shot chain graphs
│       ├── storage.py               # Server-side storage helpers
│       ├── utils.py                 # URL extraction, seed helpers
│       └── routes/
│           ├── system.py            # /api/health, /api/system-ping, /api/view
│           ├── config.py            # /api/config
│           ├── queue.py             # /api/queue (image gen; regional + AC assembly)
│           ├── run.py               # /api/run (legacy queue+poll)
│           ├── interrupt.py         # /api/interrupt, /api/queue/cancel
│           ├── history.py           # /api/history/{prompt_id}
│           ├── refine.py            # /api/refine, /refine/step2, /refine/step3
│           ├── preprocess.py        # /api/preprocess/{pose|depth|lineart|canny}
│           ├── video.py             # single, transition, wan-svi-chain, ltx-chain, showcase, vid2vid, prompt
│           ├── edit.py              # inpaint, instruct, camera, color-paint, outpaint, translate-zh, draft_prompt
│           ├── sam.py               # /api/sam/segment, /api/edit/remove-bg
│           ├── media.py             # /api/media/probe|frame|concat|exports
│           ├── custom_workflows.py  # /api/custom-workflows CRUD + run
│           ├── feature_workflows.py # /api/feature-workflows (slot bindings)
│           ├── export.py            # /api/export/renpy, /api/export/training-data
│           ├── proxy.py             # /api/comfyui/view
│           ├── thumbnail.py         # /api/comfyui/thumb
│           └── ws_proxy.py          # /ws/comfyui (WebSocket proxy)
│
├── frontend/                        # Vanilla JS SPA (no build step)
│   ├── index.html                  # App shell + ordered <script> tags (?v= cache-bust)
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
│       ├── mappings.js             # Arch helpers + legacy BW mapping builders (video)
│       └── ui/
│           ├── dom.js              # $, $$, escapeHtml
│           ├── icons.js            # Inline SVG icon library
│           ├── settings.js         # Settings page + per-arch defaults + workflow slots
│           ├── forms.js            # Entity/storyboard form handling, LoRA rows
│           ├── panels.js           # Shared panel/title helpers
│           ├── entity-panels.js    # Entity editor + the 3-tab character panel shell
│           ├── storyboard-panels.js# Storyboard editor + shot-card preview
│           ├── gallery.js          # Galleries + filters
│           ├── image-detail.js     # Image detail overlay + entity refine
│           ├── quick-gen.js        # Quick image gen, step chains, mini-preview + navigation
│           ├── gen-helpers.js      # Direct-path prompt/LoRA assembly + refinement helpers
│           ├── gen-progress.js     # DOM-free generation progress/preview projector
│           ├── composition-builder.js # Shot composer: shelf+stage, control-map composites
│           ├── workshop.js         # Reference Workshop verb bench (Change/Re-angle/Erase/…)
│           ├── shot-generate.js    # Shot image generation + refine + regional assembly
│           ├── shot-detail.js      # Shot detail overlay (+ composition tab)
│           ├── shot-video.js       # Shot video: WAN SVI segment/take tree + LTX + prompts
│           ├── shot-wan-svi.js     # Legacy board-level WAN-SVI/LTX chain path
│           ├── shot-edit.js        # Inpaint/instruct/color-paint/outpaint/SAM/bg-remove/camera
│           ├── shot-quick-convert.js# Quick conversions (e.g. outpaint helpers)
│           ├── entity-tools.js     # A-Pose, ref-sheet/multiview cells, composites, resume
│           ├── character-views.js  # Multi-view contact-sheet generation + composite
│           ├── showcase.js         # Character showcase video (2-pass WAN) + resume
│           ├── training-tools.js   # Training-data batch + style transfer (inline panel)
│           ├── editor.js           # Timeline v1: clip bin, reorder, export film
│           ├── custom-workflows.js # Import/bind/run user workflows ("app mode")
│           ├── feature-workflows.js# Visual feature-slot binder
│           ├── wildcard-io.js      # Wildcard import/export
│           └── camera-control-3d.js# Three.js 3D camera-angle picker
│
└── workflows/                       # ComfyUI workflow JSON (API format)
    ├── image_firstpass[_flux|_anima|_zimage|_krea2].json   # Step 1 per architecture
    ├── image_secondpass[_flux|_anima|_zimage|_krea2].json  # Step 2 per architecture
    ├── image_thirdpass.json                          # Step 3 (shared)
    ├── image_detail.json                              # Per-character regional detail pass
    ├── preprocess_{pose,depth,lineart,canny}.json     # Reference-map extraction
    ├── sam_segment.json / bg_remove.json               # Subject masking / bg removal
    ├── video_single.json / video_transition.json     # LTX image-to-video
    ├── wan_svi_segment.json / wan_svi_chain_segment.json  # WAN SVI base + chain templates
    ├── wan_svi_chain_2shot.json / wan_svi_chain_3shot.json # Legacy multi-shot chains
    ├── ltx_chain.json                                # LTX multi-shot chain
    ├── wan_showcase_1st.json / wan_showcase_2nd.json # Showcase pass 1 / pass 2
    ├── video_prompt.json                              # Ollama vision → prompt text
    ├── edit_instruct[_nolora].json / edit_inpaint.json / edit_camera.json / edit_outpaint.json
    └── templates/*.sbwf.json                          # Custom-workflow starters
```

---

## Requirements

### Backend
Python 3.10+:
```
pip install fastapi "uvicorn[standard]" httpx websockets Pillow
```

### ComfyUI custom nodes (as used by the bundled workflows)
ComfyUI must be a recent build (v3 node API — needed by ppm and SAM3 nodes).
- [BranchingWildcard](https://github.com/StableVibrations/Comfyui-BranchingWildcard) — video-path prompt/LoRA resolution (image paths no longer use it)
- [ComfyUI-Impact-Pack](https://github.com/ltdrdata/ComfyUI-Impact-Pack) (+ Impact-Subpack) — face/hand detailing + the regional detail pass
- [ComfyUI-ppm](https://github.com/pamparamm/ComfyUI-ppm) — `AttentionCouplePPM` regional separation (Illustrious)
- [comfyui_controlnet_aux](https://github.com/Fannovel16/comfyui_controlnet_aux) — pose/depth/lineart/canny preprocessors
- [ComfyUI_Comfyroll_CustomNodes](https://github.com/Suzie1/ComfyUI_Comfyroll_CustomNodes) — CR LoRA Stack (the direct-path LoRA node)
- [rgthree-comfy](https://github.com/rgthree/rgthree-comfy), [ComfyUI-Easy-Use](https://github.com/yolain/ComfyUI-Easy-Use), [ComfyUI_ADV_CLIP_emb](https://github.com/BlenderNeko/ComfyUI_ADV_CLIP_emb), [ComfyUI-DetailDaemon](https://github.com/Jonseed/ComfyUI-DetailDaemon), [ComfyUI-KJNodes](https://github.com/kijai/ComfyUI-KJNodes), comfyui-essentials, ComfyMath, WAS Node Suite — utility nodes across the graphs
- [ComfyUI-VideoHelperSuite](https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite) — video output + animated previews
- [ComfyUI-WanVideoWrapper](https://github.com/kijai/ComfyUI-WanVideoWrapper) + native WAN SVI Pro FLF nodes + [ComfyUI-GGUF](https://github.com/city96/ComfyUI-GGUF) — WAN video / SVI / showcase
- [ComfyUI-LTXVideo](https://github.com/Lightricks/ComfyUI-LTXVideo) — LTX video
- SAM 3 nodes — subject masking for the shot composer
- Qwen-Image-Edit nodes — image editing (instruct/inpaint/camera/outpaint)
- An Ollama vision node + a local Ollama model — video/showcase prompt generation

Exact node requirements depend on the checkpoints/architectures you enable; the per-architecture image workflows (`*_flux`, `*_anima`, `*_zimage`, `*_krea2`, and the default Illustrious/SDXL) let you mix model families.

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
3. **Configure** — open Settings (gear icon) and set the ComfyUI URL, Ollama URL/model, and per-architecture defaults (checkpoints etc.) as needed.

> The connection "Offline/Online" pill is a best-effort indicator and can read "Offline" even when ComfyUI is reachable — the real test is whether a generation runs.

---

## Usage

### Entities
1. Pick a category from the bottom dock (Storyboard, Styles, Characters, Locations, Actions).
2. Fill the form: name, wildcard tag, image prompt, video/motion prompt, **canonical traits**, render profile(s) per architecture, LoRAs, optional checkpoint.
3. Use **Quick image** to test-render. Tip: draft the per-profile image prompt from the canonical traits so generations have a concrete prompt to work from.

### Character panel (Showcase · Ref Sheet · Training)
- **Ref Sheet** — generate the **A-Pose** cell first (it's the base the other views derive from), then the reference angles and showcase angles. Use the **source thumbnail** in the header to pick/change the shared source. Each view offers a background toggle (✂ to make a no-bg version; then switch BG / No-BG). Click any image to enlarge it.
- **Showcase** — build/refresh the multi-view contact sheet (the source for the video), type an **action/type** phrase, click **Generate prompt** (uses canonical traits), then **Generate Showcase**. Review Pass 1, then **Continue to Pass 2**. Multiple contact sheets each keep their own showcase video; switch sheets with the `‹ x/N ›` control.
- **Training** — set count/axes/caption template and generate a batch; export as ZIP.

### Storyboard
1. Create/select a project, add shots (entity picks + Ren'Py fields).
2. For multi-character shots, open the **shot composer**: drag cast members onto the stage, position/scale their skeletons, give each a "what are they doing" line, and toggle masks / attention-couple as needed.
3. Click a shot's **(+)** to generate; open the shot detail to refine (steps 2/3), inspect the composition tab (control maps, per-actor strengths, regional mode), edit, or generate video.
4. Adjacent shots with images expose a transition control; the WAN SVI take tree extends any shot's video segment by segment.

### Ren'Py export
Export builds a `.rpy` script and downloads assets into `game/images/{bg,characters,cg}` by render mode.

---

## Generation pipeline & jobs

```
UI action → SB._buildGenParams: resolved_prompt + literal lora_stack (+ control maps,
    region masks/prompts for staged shots) → POST /api/queue (stage image_first_<arch>)
  → backend: upload control maps/masks, resolve seed (-1 → random, echoed back),
    apply_param_map, build_regions / build_attention_couple, strip unused branches
  → POST to ComfyUI queue → { prompt_id }
  → SB.jobs.start(...) → SB.comfyWs.track() over the proxied WebSocket
  → onProgress / onPreview update the inline + floating mini-preview
  → onComplete → fetch /api/history → extract output → save to assets / shot / sheet
```

**Universal resume:** active jobs persist to `bw_active_jobs`. On reload, `SB.jobs.restore()` re-attaches WebSocket tracking and rebuilds a navigation descriptor (`job.meta._returnTo`) so the mini-preview reappears, click-navigates to the correct view, and the result saves to the right slot. Showcase passes additionally persist their in-progress phase + active prompt so `SB.showcaseUI.resumeActive()` can reconnect and finalize by polling history.

**Seeds:** `-1` means "randomize"; it is resolved to a real seed server-side per call and the resolved value is returned, so results stay reproducible.

---

## Data model & storage

All data lives in the browser via `SB.db` (an IndexedDB-backed store with an in-memory cache). `SB.db.init()` warms the cache on boot before state/resume run.

### Entity (character) shape
```javascript
{
  id, name, tag,
  desc1, desc2, notes,
  canonical,                 // arch-neutral traits; drives prompt drafting + showcase gender inference
  profiles: [{ arch, default, ... }],   // per-architecture render profiles (illustrious|flux|anima|z-image|krea2)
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
| `bw_scene_rosters_{projectId}` | Scene rosters (incl. per-scene style) |
| `bw_compdraft_{projectId}` | In-progress shot-composer draft |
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
| POST | `/api/queue` | Queue a workflow → `{ prompt_id, seed, attention_couple_built, … }` |
| POST | `/api/run` | Queue + poll (legacy) |
| POST | `/api/interrupt`, `/api/queue/cancel` | Cancel running / queued jobs |
| POST | `/api/refine`, `/api/refine/step2`, `/api/refine/step3` | Image refinement passes |
| POST | `/api/preprocess/{pose\|depth\|lineart\|canny}` | Reference guidance-map extraction |
| POST | `/api/video/single`, `/api/video/transition` | LTX image-to-video / transition |
| POST | `/api/video/wan-svi-chain`, `/api/video/ltx-chain` | Multi-shot chains |
| POST | `/api/video/vid2vid` | Restyle a video (user-bound workflow) |
| POST | `/api/video/showcase/pass1`, `/pass2` | Character showcase (WAN, 2-pass) |
| POST | `/api/video/prompt` | Ollama vision → prompt text |
| POST | `/api/edit/instruct`, `/inpaint`, `/camera`, `/color-paint`, `/outpaint` | Image edits (Qwen) |
| POST | `/api/edit/remove-bg`, `/api/sam/segment` | Background removal / segmentation |
| POST | `/api/edit/translate-zh`, `/api/draft_prompt` | Prompt helpers |
| POST | `/api/media/probe`, `/frame`, `/concat` | Media service (editor) |
| GET/POST | `/api/custom-workflows`, `/api/feature-workflows` | User workflows + slot bindings |
| POST | `/api/export/renpy`, `/api/export/training-data` | Exports |
| WS | `/ws/comfyui` | Proxied ComfyUI WebSocket (progress/preview) |

---

## Workflow customization

The files in `workflows/` are standard ComfyUI **API-format** exports. To customize:
1. Build the workflow in ComfyUI and export via *Save (API Format)*.
2. Replace the corresponding JSON file (edits are read per-generation, no restart), **or better: bind it to a feature slot** (below).
3. If you replace a bundled file and node IDs changed, update the mapping in `backend/app/param_maps.py`.

The backend injects parameters by node-ID path (e.g. node `"82"` → `inputs.seed`).

### Per-feature workflows (drop a workflow on any feature)

Every feature section in **Settings** (each image architecture, LTX video,
WAN SVI, showcase, editing, tools) shows workflow slot chips. Drop a ComfyUI
API-format export onto a slot — a visual map of your workflow opens, the
feature's required connections are pre-wired by smart suggestion, and anything
left is bound by tapping the amber chip and then the node it lives on. No node
IDs, no JSON editing.

Bound slots are **live at runtime**: once a slot shows the green ✓ ("ready"),
generation for that feature loads YOUR workflow and injects parameters through
your bindings instead of the bundled workflow + `param_maps.py`. Exception:
the **chain-builder stages** (LTX chain, WAN SVI segment/chain) programmatically
rebuild their graphs node-by-node, so their slots are store-only for now.
Bindings live in `backend/data/feature_workflows.json`; role specs are
generated from `backend/app/param_maps.py`, so they always match what the app
injects.

### Multiple characters per shot

Use the **shot composer** (shelf + stage): drag cast members onto the stage,
place and scale their pose skeletons, and give each a "what are they doing"
line. Every placed character becomes a masked region (Attention Couple on
Illustrious, masked prompting elsewhere), per-actor control maps are clipped
to each subject's SAM mask, and every character's LoRAs apply. On the Board,
character cards still support star/extras casting; old single-character shots
keep working untouched.

### Editor (timeline v1)

The **Editor** dock feature assembles generated clips into a film: tap clips
in the bin to add them to a frame-proportional timeline, drag to reorder,
preview with a frame-accurate counter, and **Export film** (ffmpeg concat —
stream-copy when codecs match, re-encode fallback). Clip metadata
(fps/frames/duration) is probed automatically by the media service
(`/api/media/probe|frame|concat`); ffmpeg is found on PATH or via
`pip install imageio-ffmpeg`.

### Reference preprocessing + vid2vid

`POST /api/preprocess/{pose|depth|lineart|canny}` extracts guidance maps from
a reference image (bundled starters require `comfyui_controlnet_aux`; swap via
the feature slots). `POST /api/video/vid2vid` restyles a video through a
user-supplied workflow — bind yours to the Vid2vid slot in Settings.

### Custom workflows (import your own — "app mode" style)

Beyond replacing the built-in workflow files, you can import **any** ComfyUI
workflow and run it from inside SB Studio:

1. In ComfyUI: *File > Export (API)* your workflow.
2. In SB Studio: **Settings → Custom Workflows → Import workflow JSON**.
3. Bind inputs: pick which node widgets to expose as named parameters
   (text / number / seed / boolean / image / video) — like ComfyUI's app mode.
   Image/video inputs accept file uploads, URLs, or ComfyUI input filenames.
4. Bind outputs: pick the nodes whose results to collect (image / video / text).
5. Hit **Run** — the form is generated from your bindings, progress is tracked
   through the shared job system (survives navigation and page refresh), and
   results land in the asset registry.

Seed inputs follow the app-wide convention: `-1` is resolved to a real random
seed per run and the resolved value is reported back, so results stay
reproducible.

**Templates**: *Settings → Custom Workflows → Add from template* ships starter
workflows for reference-based composition — pose (DWPose), depth
(Depth Anything V2), lineart and Canny extraction (all requiring the
`comfyui_controlnet_aux` node pack) plus a background remover (WAS Node
Suite). If your installed node versions differ, export your own variant and
rebind — the binding system is version-agnostic.

Definitions are stored server-side in `backend/data/custom_workflows.json`;
bundled templates live in `workflows/templates/*.sbwf.json`.

---

## License

Provided as-is for personal and creative use.
