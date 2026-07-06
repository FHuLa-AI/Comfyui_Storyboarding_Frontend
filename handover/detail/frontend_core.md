# StoryBoard Frontend — CORE + Shell

Documents the shell and core modules of the StoryBoard frontend: a **no-build vanilla-JS SPA** served as static files, talking to a FastAPI backend (default `http://127.0.0.1:9000`) which proxies ComfyUI (default `http://127.0.0.1:8188`). Everything hangs off the single global namespace `window.SB`. There is no bundler, no framework, no modules — plain `<script>` tags in a fixed load order, each guarded by `window.SB = window.SB || {}`.

This document covers the SHELL + CORE files only. Feature/UI modules under `src/ui/*` are documented elsewhere.

---

## `G:\StoryBoard\frontend\index.html`

**Purpose:** The single HTML page. Sets up the DOM skeleton, an inline pre-paint theme bootstrap, and loads every JS module in a strict order (core → UI → main).

### `<head>` / bootstrap
- Google Fonts: **Fredoka One** (headers) + **Nunito** (body).
- Stylesheet: `styles.css?v=32`.
- **Inline pre-paint theme script** (runs before body paints, avoids FOUC): reads `localStorage.getItem('sb_theme')`; if `'dark'` or `'light'`, sets `document.documentElement[data-theme]`. Otherwise leaves `@media prefers-color-scheme` in control. This is the ONLY inline script.

### DOM skeleton (`#app`)
- `header.topbar#topBar` — brand ("SB Studio"), and `.topbar-right` with:
  - `button.status-pill#connectionStatus` (contains `.status-dot#statusDot` + `#statusText`, default "Offline")
  - `button.topbar-btn#themeToggle` (contains `#themeIcon` = "◐")
  - `button.topbar-btn#settingsBtn` ("⚙")
- `div.project-bar#projectBar` — hidden by default (`display:none`), populated only in storyboard view.
- `main.main#mainContent` — three `<section>` panels:
  - `.control-panel#controlPanel`
  - `.generation-panel#generationPanel`
  - `.char-ref-panel#charRefPanel`
- `div.dock-wrap` → `nav.dock#bottomDock` — the bottom dock nav (rendered by main.js).
- `div#toastContainer` (outside `#app`) — toast host.

### External dependency
- **Three.js r128** from cdnjs (`three.min.js`) — loaded before the app scripts, used by `camera-control-3d.js` for the 3D camera control.

### Script load order (EXACT, with `?v=` versions)
Load order matters: storage/config/state first, then data, then UI helpers, then feature UI, then `main.js` last. The comment in the file says: *"Modular JS: load order matters (storage/config/state first, then UI, then main)."*

**CORE / shell (this doc):**
1. `src/storage.js?v=2`
2. `src/config.js` *(no version param)*
3. `src/state.js?v=9`
4. `src/seed-data.js` *(no version param)*
5. `src/showcase-data.js?v=2`
6. `src/ui/dom.js` *(no version)*
7. `src/ui/mappings.js?v=2`
8. `src/api.js` *(no version)*
9. `src/comfy-ws.js?v=3`
10. `src/jobs.js?v=10`
11. `src/assets.js?v=5`

**UI / feature modules (documented elsewhere), full remaining order:**
12. `src/ui/gen-progress.js?v=1`
13. `src/ui/custom-workflows.js?v=1`
14. `src/ui/feature-workflows.js?v=5`
15. `src/ui/settings.js?v=8`
16. `src/ui/editor.js?v=1`
17. `src/ui/icons.js?v=3`
18. `src/ui/forms.js?v=2`
19. `src/ui/gallery.js?v=2`
20. `src/ui/gen-helpers.js?v=18`
21. `src/ui/workshop.js?v=6`
22. `src/ui/composition-builder.js?v=36`
23. `src/ui/image-detail.js?v=4`
24. `src/ui/quick-gen.js?v=11`
25. `src/ui/camera-control-3d.js` *(no version)*
26. `src/ui/panels.js?v=3`
27. `src/ui/entity-panels.js?v=13`
28. `src/ui/storyboard-panels.js?v=7`
29. `src/ui/shot-generate.js?v=30`
30. `src/ui/shot-detail.js?v=13`
31. `src/ui/shot-video.js?v=33`
32. `src/ui/shot-wan-svi.js?v=10`
33. `src/ui/shot-edit.js?v=6`
34. `src/ui/shot-quick-convert.js?v=7`
35. `src/ui/entity-tools.js?v=13`
36. `src/ui/character-views.js?v=3`
37. `src/ui/showcase.js?v=18`
38. `src/ui/training-tools.js?v=5`
39. `src/ui/wildcard-io.js` *(no version)*
40. `src/main.js?v=9`

> `?v=N` is a manual cache-buster incremented per edit. Files with no `?v=` param are cached by URL alone. The high versions (`shot-video.js?v=33`, `composition-builder.js?v=36`) mark the most-churned modules.

---

## `G:\StoryBoard\frontend\src\storage.js`  (`?v=2`)

**Purpose:** IndexedDB-backed key/value store with a synchronous in-memory cache — a drop-in replacement for `localStorage` (all reads sync, writes cache-then-persist).

Defines the IIFE singleton **`SB.db`** with public methods:

- **`SB.db.init()`** → Promise. Opens IndexedDB (`StoryBoardDB`, version 1, object store `"kv"`). On success, bulk-loads every key into an in-memory `Map` via a cursor, then resolves. If IDB was empty (`count === 0`), runs a one-time migration from `localStorage`. On open/read error, falls back to a localStorage-only mode (`_useFallback`) and still resolves. **Must be awaited once at startup** (main.js does this).
- **`SB.db.get(key)`** → `string | null`. Synchronous read from the cache Map (`undefined` normalized to `null`).
- **`SB.db.keys()`** → `string[]`. Synchronous list of all cached keys (used to scan for key prefixes, e.g. `bw_shots_`).
- **`SB.db.set(key, value)`** → void. Updates cache immediately + fires an async IDB `put` in a `readwrite` transaction (errors warn-and-swallow).
- **`SB.db.remove(key)`** → void. Deletes from cache + async IDB `delete`.

### Internals / constants (magic values)
- `DB_NAME = "StoryBoardDB"`, `DB_VERSION = 1`, `STORE_NAME = "kv"`.
- `_db` (IDBDatabase handle), `_cache` (Map), `_ready` (bool guard).
- **`_migrateFromLocalStorage()`** — scans `localStorage` for all `bw_*`-prefixed keys, loads them into the cache, batch-writes to IDB, and on transaction complete **removes them from localStorage** to free space.
- **`_useFallback()`** — no-IndexedDB path: populates cache from `bw_*` localStorage keys and rebinds `set`/`remove` to also write localStorage.

**Key convention:** All app storage keys are prefixed `bw_`. (The `bw_` prefix is a legacy from the app's earlier name; it is the migration filter.)

---

## `G:\StoryBoard\frontend\src\config.js`  (no version)

**Purpose:** Application constants only — no functions that depend on other modules. Loaded right after storage.js.

Defines:
- **`SB.ENTITY_TYPES`** = `["styles", "characters", "locations", "actions"]` — the four entity kinds.
- **`SB.FEATURES`** = array of `{ id, label, icon }`: `storyboard`/Storyboard/film, `styles`/Styles/palette, `characters`/Chars/user, `locations`/Locations/map-pin, `actions`/Actions/zap. (Note: this is distinct from `SB.NAV` in main.js — FEATURES uses different labels/icons than the dock NAV.)

Comment notes where related helpers live: URL getters → api.js; key helpers → state.js; title helpers → panels.js.

---

## `G:\StoryBoard\frontend\src\state.js`  (`?v=9`)

**Purpose:** Global application state + all persistence CRUD helpers (entities, projects, shots, composition drafts, scene rosters, galleries, settings), plus the per-arch render-profile schema and the one-time data migrations. This is the largest core file (~1165 lines) and the backbone of the data model.

### localStorage/db wrappers
- **`SB._safeSave(key, value)`** — thin wrapper over `SB.db.set`; returns `true`.
- **`SB._pruneStorage()`** — quota-relief: trims each per-entity gallery to `MAX_PER_ENTITY = 50` items, and the active project's asset registry (`bw_assets_<pid>`) to 200 items. Logs count pruned. (Largely vestigial now that storage is IndexedDB, not the 5 MB localStorage cap.)

### Entity CRUD (localStorage-style, project-independent)
Entities are stored per-type under key **`bw_entities_<type>`** (`storageKey(type)`).
- **`SB.loadEntities(type)`** → array (parses JSON, guards non-array).
- **`SB.saveEntities(type, list)`** → void.
- **`SB.addEntity(type, entity)`** → entity (push + save).
- **`SB.deleteEntity(type, id)`** → void (filter by id + save).

### Projects
Stored under **`bw_projects`** (array). Active project id under **`bw_active_project`**.
- **`SB.loadProjects()`** / **`SB.saveProjects(list)`**.
- **`SB.getActiveProjectId()`** → id | null. **`SB.setActiveProjectId(id)`** (removes key when falsy).
- **`SB.createProject(name)`** → project `{ id: "proj_<b36ts>_<rand>", name, createdAt }`; pushes, saves, sets active.
- **`SB.deleteProject(id)`** — removes project, deletes its `bw_shots_<id>`, reassigns active to first remaining (or null).
- **`SB.renameProject(id, name)`**.

### Storyboard shots (per-project)
Stored under **`bw_shots_<projectId>`**.
- **`SB.loadStoryboardShots()`** → array for the active project (empty if no project).
- **`SB.saveStoryboardShots(shots)`**.

### Composition drafts (per-project, in-progress shot)
The visual composition builder keeps an in-progress shot as a durable draft so an accidental close OR a refresh doesn't lose it. Stored under **`bw_compdraft_<projectId>`** (same IDB path as shots, no size cap).
- **`SB.loadCompositionDraft()`** → object | null.
- **`SB.saveCompositionDraft(draft)`** — passing `null` removes the key.
- **`SB.clearCompositionDraft()`**.

### Scene entity rosters (per-project)
Each scene has a roster of imported entity IDs per type. Stored under **`bw_scene_rosters_<projectId>`** as `{ "<sceneLabel>": { styles:[], characters:[], locations:[], actions:[], styleId? }, ... }`.
- **`SB.loadSceneRosters()`** / **`SB.saveSceneRosters(rosters)`**.
- **`SB.getSceneRoster(label)`** / **`SB.setSceneRoster(label, roster)`**.
- **`SB.importEntityToScene(label, type, entityId)`** / **`SB.removeEntityFromScene(label, type, entityId)`**.
- **`SB.getSceneStyle(label)`** — every shot in a scene inherits ONE style; reads `roster.styleId`, falling back to first imported style. **`SB.setSceneStyle(label, styleId)`** — stores `styleId` and keeps the imported list consistent.
- **`SB.getSceneLabels()`** — union of roster keys + `sceneLabel`s found on existing shots, sorted.

### Gallery persistence (LEGACY — migration read-through only)
Stored under **`bw_gallery_<type>`** as `{ entityId: [items] }`.
- **`SB.galleryStorageKey(type)`**, **`SB.loadGallery(type, entityId)`**, **`SB.saveGallery(type, entityId, list)`**.
- Comment: *"Legacy gallery write functions removed — all writes go through SB.assets now. Gallery reads now go through SB.assets.queryAsBooks() in gallery.js."* These are kept only for backward-compat migration reads in `assets.js _ensureMigrated()`.
- **`SB.findScenesForGalleryItem(item)`** → `[{ shotIdx, shotLabel, sceneLabel, matchUrl, matchType }]` — finds all shots whose `media` map references any URL from a gallery item's "book" (base/steps/edits).

### State bootstrap
- **`SB._initState()`** — called after `SB.db.init()`. Ensures at least one project exists (creates "My Storyboard", migrates any legacy flat `bw_storyboard_shots` into `bw_shots_<pid>`); ensures an active project; seeds test data into empty entity types (`SB._seedTestData`); runs `SB._migrateToMediaMap()` and `SB._migrateEntitiesToArchProfiles()`; then `SB._initRuntimeState()`.
  - **Quoted comment (a fixed bug):** *"Runtime-state bootstrap — split into its own function (2026-07-04) so the settings API below is defined at LOAD time. It used to sit accidentally inside this function's body (the missing `};` here), which made SETTINGS_DEFAULTS/loadSettings exist only after boot."*

### Settings persistence
Stored under **`bw_settings`** (single JSON blob).
- **`SB.SETTINGS_DEFAULTS`** — the full defaults object (see table below).
- **`SB.loadSettings()`** — merges saved over defaults (so new keys appear); returns a fresh copy of defaults if none/parse-fail.
- **`SB.saveSettings(settings)`**.
- **`SB.getSetting(key)`** — single-key read with default fallback.

**`SB.SETTINGS_DEFAULTS` — full contents (magic numbers live here):**

| Group | Keys / defaults |
|---|---|
| Connection | `comfyUrl: "http://127.0.0.1:8188"`, `apiBaseUrl: "http://127.0.0.1:9000"` |
| Image gen | `imgSeed: -1`, `imgWidth: 768`, `imgHeight: 1360`, `imgCheckpoint: ""` |
| Image upscale (step 3) | `imgUpscaleFactor: 2`, `imgUpscaleSteps: 3` |
| Ollama | `ollamaUrl: "http://127.0.0.1:11434"`, `ollamaModel: "huihui_ai/qwen3-vl-abliterated:8b"`, `ollamaSeed: 0`, `ollamaTemperature: 0.8` |
| Video (LTX 2.3) | `vidSeed: -1`, `vidWidth: 1080`, `vidHeight: 1920`, `vidLength: 300`, `vidCfg: 1.0`, `vidFrameRate: 30`, `vidLtxModel: "DasiwaLTX23Lightspeed_treasurechestV1.safetensors"`, `ltxSystemPrompt: ""` |
| Edit (inpaint/instruct) | `editSeed: -1`, `editSteps: 30`, `editCfg: 7.0`, `editDenoise: 0.85`, `editInpaintCheckpoint: ""`, `editFluxModel: "flux1-dev-fp8.safetensors"`, `editQwenModel: "Qwen2.5-VL-7B-Instruct"`, `editNegativePrompt: "worst quality, blurry, distorted, watermark"` |
| Edit output node IDs | `nodeEditInpaintOutput: "9"`, `nodeEditInstructOutput: "11"` |
| A-Pose | `aPosePrompt: "Convert this character into a neutral A-pose ... character reference sheet style"` |
| Preview | `previewMethod: "latent2rgb"` (options: latent2rgb, taesd, auto, none) |
| WAN SVI | `wanSeed: -1`, `wanMegapixels: 0.5`, `wanLength: 81`, `wanHighSteps: 4`, `wanLowSteps: 4`, `wanCfg: 1`, `wanMotionLatentCount: 1`, `wanSlotsToCut: 1`, `wanFrameRate: 16`, `wanCrf: 19`, `wanHighNoiseUnet: "DasiwaWAN22I2V14BTruevision_boundbiteHighV10.safetensors"`, `wanLowNoiseUnet: "DasiwaWAN22I2V14BTruevision_boundbiteLowV10.safetensors"`, `wanSystemPrompt: ""` |
| Path picks | `compositions: "Full,portrait,negative,iso,diorama"`, `angles: "side,high,dutch,below,pov"` |
| Showcase | `showcaseNegativePrompt: "deformed, contortion, cripple, ..."`, `showcaseSystemPrompt: <multi-line JSON-emitting vision-LLM prompt>` |

> **Quoted comment (retirement note):** *"Legacy image-workflow node-ID settings retired 2026-07-04 (BW retirement): bundled node IDs live in backend/app/param_maps.py. Only the edit OUTPUT node IDs below survive (shot-edit.js reads them to pick outputs from ComfyUI history)."*

The `showcaseSystemPrompt` default tells the vision model to output ONLY a compact JSON object `{ attire, leadAction, actions[], environment }` and to use `{poss}`/`{obj}` gender tokens (never literal he/she/his/her).

### Runtime state
- **`SB._initRuntimeState()`** — builds **`SB.state`**:
  - `activeFeature` — from `bw_active_feature`, default `"storyboard"`.
  - `activeEntity` — from `bw_active_entities`, shape `{ styles, characters, locations, actions }` (each an entity id or null). **Wrapped in a `Proxy`** whose `set` trap auto-persists via `SB._saveActiveEntities()` (writes `bw_active_entities`).
  - `storyboardShots` — `SB.loadStoryboardShots()`.
  - Also logs a startup diagnostic of the first 3 shots' media shape.
- **`SB._saveActiveEntities()`** — persists `SB.state.activeEntity` to `bw_active_entities`.
- In-memory only: **`SB.lastStepOutputs = {}`**, **`SB.lastStepSelected = {}`** (per-entity step results, not persisted).
- **`SB.entityKey(type, id)`** → `` `${type}:${id}` ``.

### Media map helpers (shots)
Shots carry a `media` map keyed by step `"1"/"2"/"3"`, each `{ imageUrl, videoUrl, edits:[] }`.
- **`SB._ensureMedia(shot)`** → media object (creates `{}` if missing).
- **`SB._mediaStep(shot, step)`** → the step entry (creates `{ imageUrl:null, videoUrl:null, edits:[] }`).
- **`SB._currentStepImage(shot)`** / **`SB._currentStepVideo(shot)`** — resolve by `shot._viewStep` (default 1), falling back to step 1's image.

### Media helpers (entities — A-Poses + reference sheets)
Character entities carry `media = { aposes:[], refViews:{}, refSheetUrl, activeAPoseIdx, refSheets:[], activeRefSheetIdx, charViewsSheets:[], activeCharViewsIdx }`.
- **`SB._ensureEntityMedia(entity)`** → media; also runs `_migrateSheets`.
- **`SB._migrateSheets(media)`** — wraps legacy single-sheet fields into the new per-kind sheet collections (`refSheets` / `charViewsSheets`), non-destructively. Sheet shape: `{ id, source, sheetUrl, views:{key:{...}}, createdAt }`.
- **`SB._sheetCollKey(kind)`** — Ref Sheet and Multiview are two VIEWS of the SAME sheet, so this **always** returns `{ list: "charViewsSheets", idx: "activeCharViewsIdx" }` regardless of kind.
- **`SB._activeSheet(entity, kind)`** → active sheet or null.
- **`SB._ensureActiveSheet(entity, kind, source)`** / **`SB._addSheet(entity, kind, source)`** — create-and-activate helpers. IDs prefixed `cv_` (charviews) or `rs_` (refsheet).
- **`SB._activeAPoseUrl(entity)`** → active A-Pose url or null (via `activeAPoseIdx`).

### One-time migrations
- **`SB._migrateToMediaMap()`** — per-project (guarded by `bw_media_migrated_<pid>`). Converts old flat shot fields (`imageUrl`, `steps`, `videoUrl`, `_pendingEdits`, `_baseImageUrl`) into the `media` step map, then deletes the old fields. Also migrates **characters** (`_aPoseUrl`, `_aPoseSourceUrl`, `_refSheetDataUrl`) into `entity.media`. Heavily console-logged for diagnostics.
- **`SB._migrateEntitiesToArchProfiles()`** — driver: migrates every stored entity of all four types to per-arch profiles (calls `migrateEntityToArchProfiles`, saves if changed).

### Per-arch render profiles (the base-model overhaul)
Image LoRAs and prompt phrasing (desc1/desc2) are arch-specific (an SDXL LoRA can't load on Flux; tag prompts are wrong for natural-language models). Each entity carries one render **profile per arch**, plus an arch-neutral `canonical` string. Profile shape: `{ id, arch, label, desc1, desc2, imageLoras:[{path,strength,trigger}], negativeAdd, default }`.

- **`SB.DEFAULT_ARCH`** = `"illustrious"`.
- **`SB.ARCH_LABELS`** = `{ illustrious:"Illustrious / SDXL", flux:"Flux", anima:"Anima", "z-image":"Z-Image", krea2:"Krea 2" }` — the five supported archs.
- **`SB.ARCH_SETTING_FIELDS`** = `["checkpoint","width","height","steps","cfg","sampler","negative"]`.
- **`SB.ARCH_SETTING_DEFAULTS`** — per-arch generation defaults (all ~1MP portrait, sides divisible by 16):
  - illustrious: `832×1216, steps 30, cfg 7, dpmpp_2m`, long booru negative.
  - flux: `896×1152, steps 20, cfg 3.5` (cfg → FluxGuidance), euler, no negative.
  - anima: `896×1152, steps 30, cfg 4.5`, euler.
  - z-image: `896×1152, steps 8, cfg 1` (BasicGuider, cfg unused), euler.
  - krea2: `896×1152, steps 12, cfg 1` (12-step distilled Turbo), euler.
- **`SB.ARCH_DRAFT_PROMPTS`** — per-arch LLM system prompts for the "Draft from canonical" button (booru tags for illustrious, natural language for flux/z-image/krea2, hybrid for anima).
- **`SB._archSettingKey(arch, field)`** → `"arch_<arch>_<field>"` (per-arch settings stored as flat keys in `bw_settings`).
- **`SB.archSetting(settings, arch, field)`** — read a per-arch setting, falling back to `ARCH_SETTING_DEFAULTS`.
- **`SB._profileUid()`** → `"prof_<b36ts>_<rand>"`.
- **`SB._normalizeImageLora(l)`** → `{ path, strength, trigger }` (trigger words travel with the LoRA).
- **`SB.makeArchProfile(arch, bundle, isDefault)`** → a full profile object.
- **`SB.migrateEntityToArchProfiles(entity)`** → bool. Idempotent: ensures `canonical` string; **deletes the retired legacy `variants` array**; wraps legacy flat `desc1/desc2/imageLoras` into one default `illustrious` profile if none exist. (Comment: *"Retire the legacy `variants` array — children (parentId/childTags) is the mechanism now."*)
- **`SB._syncDefaultProfileFromFlat(entity, type)`** — legacy-editor bridge: keeps the DEFAULT profile in sync with flat fields on form edits; for styles, the default profile's arch tracks `entity.modelArch`.
- **`SB.normalizeProfiles(input)`** — normalizes per-arch-editor input into stored profiles; guarantees exactly one default and at least one profile.
- **`SB._syncFlatFromDefaultProfile(entity)`** — inverse: mirrors the default profile back into flat fields.
- **`SB.entityProfileArchs(entity)`** → distinct archs. **`SB.entityReadyForArch(entity, arch)`** → bool. **`SB.entityPrimaryArch(entity)`** → default profile's arch (else first, else `DEFAULT_ARCH`).

---

## `G:\StoryBoard\frontend\src\seed-data.js`  (no version)

**Purpose:** Test/demo data for all four entity types, injected only into empty types on first launch / after DB reset. Never overwrites user data.

- **`SB._uid()`** → `"<b36ts>_<rand>"` (generic id helper used app-wide).
- **`mkProfiles(tags, natural, desc2, loras)`** *(module-local function)* — builds a 4-arch profile set from two dialects: `tags` (booru) → illustrious (default) + anima; `natural` (sentence) → flux + z-image. Shared `desc2`.
- **`SB.SEED_DATA`** = `{ styles, characters, locations, actions }`:
  - **styles** (5): each is single-model (carries `modelArch`) — Anime Cel (illustrious), Watercolor (illustrious), Flux Cinematic (flux), Anima Soft (anima), Z Turbo (z-image). Styles use flat `desc1/desc2` + `modelArch`, not `profiles`.
  - **characters** (5): Kael (`kael`, with `childTags:["kael_battle","kael_casual"]`), Kael Battle + Kael Casual (both `parentId:"seed_char_hero"`), Lyra (`lyra`), Drath (`drath`). Each has `canonical` + `profiles` (via mkProfiles). Demonstrates the parent/child mechanism (parentId + childTags).
  - **locations** (5): Crystal Keep (parent of Throne Room + Courtyard), Elderwood, The Rusty Helm. Each has canonical + profiles.
  - **actions** (16): idle, sword strike, cast, walk, sit, run, jump, kneel, crouch, aim bow, combat stance, fallen, cheer, point, arms crossed. All `canonical:""` (actions have no arch-neutral canonical).
- **`SB._seedTestData()`** → bool. Iterates `SB.ENTITY_TYPES`; for each empty type, saves `SB.SEED_DATA[type]`. Called from `_initState`.

Entity object shape (from seed data): `{ id, name, tag, desc1, desc2, notes, canonical?, profiles?, checkpoint, imageLoras, wanLoras, childTags, parentId, modelArch? }`.

---

## `G:\StoryBoard\frontend\src\showcase-data.js`  (`?v=2`)

**Purpose:** Character "showcase" video-prompt library. The Multiscene-Photoshoot WAN LoRA responds to prompt STRUCTURE more than seed, so prompts are assembled from a fixed template + a library of single-action clauses.

Defines IIFE **`SB.showcase`**:
- **`SB.showcase.presets`** — job archetypes (currently `mage`, `warrior`), each `{ label, gender, attire, leadAction, actions:[], environment }`. Action clauses use gender tokens `{poss}` `{obj}`.
- **`SB.showcase.actionLibrary`** — reusable clauses grouped `generic`/`mage`/`warrior`.
- **`SB.showcase.GENDER`** — `{ female:{noun,pronoun,possessive,object}, male:{...} }`.
- **`SB.showcase.buildPrompt(presetId, opts)`** → full prompt string. `opts` may override `{ gender, attire, environment, leadAction, actions }`. Substitutes gender tokens (`{poss}`/`{pron}`/`{obj}`/`{subj}`) and assembles a fixed 6-sentence multiscene template.
- **`SB.showcase.listPresets()`** → `[{ id, label }]`.

---

## `G:\StoryBoard\frontend\src\api.js`  (no version)

**Purpose:** Backend API URL config + header conventions + a few connection/interrupt calls. URLs come from persisted settings.

- **`SB.getComfyUrl()`** → trimmed `comfyUrl` setting (default `http://127.0.0.1:8188`).
- **`SB.getApiBaseUrl()`** → trimmed `apiBaseUrl` setting (default `http://127.0.0.1:9000`). **This is the FastAPI backend base** — nearly all fetches go here, and the backend proxies ComfyUI.
- **`SB.getApiRunUrl()`** → `getApiBaseUrl() + "/api/run"` (legacy helper, still used at some call sites).
- **`SB.comfyHeaders()`** → standard headers for ComfyUI-proxied calls:
  - `Content-Type: application/json`
  - `x-comfyui-url: <getComfyUrl()>` — tells the backend which ComfyUI to proxy.
  - `x-comfyui-client-id: SB.comfyClientId` — the shared session client id.
  - `x-comfyui-preview-method: <previewMethod>` — added unless method is `"none"`.
  - **Header convention:** the backend is stateless about which ComfyUI to use; every proxied request carries `x-comfyui-url` + `x-comfyui-client-id` headers.
- **`SB.interruptGeneration()`** → async bool. `POST /api/interrupt` (interrupts the currently RUNNING generation).
- **`SB.cancelQueuedPrompt(promptId)`** → async bool. `POST /api/queue/cancel` with `{ prompt_id }` (removes a not-yet-running prompt).
- **`SB.testConnection()`** → async bool. `GET /api/health` (backend up), then `GET /api/system-ping` with comfy headers (ComfyUI reachable). Returns true only if both pass.

**Backend endpoints referenced across core files:** `/api/health`, `/api/system-ping`, `/api/interrupt`, `/api/queue/cancel`, `/api/history/<promptId>` (+ `?by_node=true`), `/api/media/probe`, `/api/comfyui/view`, and the WebSocket proxy `/ws/comfyui`.

---

## `G:\StoryBoard\frontend\src\comfy-ws.js`  (`?v=3`)

**Purpose:** Multi-job WebSocket client for ComfyUI. Multiple concurrent generations share ONE WebSocket (via a session client id), each tracked by `prompt_id` with its own callbacks. Auto-reconnect + per-job polling fallback + binary preview routing.

### Module-level
- **`SB.activeJobs`** = `{}` — global active-job status registry keyed by context string (e.g. `"shot:3:video"`), value `{ percent, previewUrl, status, promptId, shotIdx, type }`. Survives DOM re-renders; jobs.js writes a legacy alias here.
- **`SB.comfyClientId`** — session-scoped id, `"sb-<b36ts>-<rand>"`, persisted to **`sessionStorage["bw_comfy_client_id"]`** so it survives soft reloads within the tab. Shared across ALL prompts so they route to the same WS connection.

### `SB.comfyWs` (IIFE) public API
- **`track(comfyUrl, clientId, promptId, callbacks)`** — registers a job; opens or REUSES the shared WS (only reconnects if no WS / closed / URL changed — **never** just because clientId differs, since each queued prompt gets a unique clientId but they share one WS). Flushes any buffered preview frames that arrived before the job registered. Starts a per-job history poll. Callbacks: `onProgress`, `onPreview`, `onNode`, `onComplete`, `onNodeOutput`, `onExecutionError`.
- **`untrack(promptId)`** — stops one job's poll + clears it; promotes another job to active for preview routing; closes the WS only if no jobs remain AND `SB.jobs.getActive()` is empty.
- **`stop()`** — kills everything (all jobs, buffers, WS).
- **`start(comfyUrl, clientId, promptId, callbacks)`** — backward-compat: `stop()` then `track()`.

### WebSocket management
- Shared state: `_ws`, `_comfyUrl`, `_clientId`, `_jobs` (map promptId→job), `_activePromptId`, `_executingPromptId`, `_previewBuffer` (max `_MAX_BUFFER = 4`).
- `MAX_RECONNECT = 30`. Reconnect delay: exponential `min(500 * 2^(n-1), 10000)` ms.
- **Connection URL:** routes through the backend WS proxy `wsBase + "/ws/comfyui?clientId=...&comfyUrl=..."` (avoids CORS/Origin 403 when frontend is on a different port than ComfyUI). Falls back to a direct `<comfyUrl>/ws?clientId=...` if no apiBase.
- `binaryType = "arraybuffer"`. Keepalive: sends `"{}"` every **30000 ms** to prevent idle timeout. Reconnects on unexpected close only if jobs remain.

### Per-job poll fallback
- `_startJobPoll` — polls `/api/history/<promptId>` every **2500 ms** (via backend proxy with comfy headers); if outputs appear, fires completion. `_fireJobComplete` marks completed, clears poll, calls `onComplete`, and auto-untracks after **500 ms**.

### JSON message handling (`handleJson`)
Routes by `msg.type`:
- **`progress`** → `onProgress({ step, totalSteps, percent })` (percent = round(value/max*100)).
- **`executing`** → sets `_executingPromptId` (even before track registers, fixing a race where ComfyUI starts before the queue POST returns); if `data.node` is null → job complete; else `onNode({ node })`.
- **`execution_error`** → logs; stashes `job._executionError = { message, node, data }`; calls `onExecutionError`.
- **`executed`** → VHS animated previews: fetches the gif/image/video via the backend proxy `/api/comfyui/view`, patches gif loop count to infinite, emits `onPreview({ url, mime, fromNode:true })`; also calls `onNodeOutput(data)`.

### Binary preview handling
Binary frames carry no prompt_id, so they route to `_executingPromptId` → `_activePromptId` → any active job with an `onPreview`; if none yet, they're buffered (up to 4) and flushed on next `track()`.
- **`_patchGifLoop(bytes)`** — scans for the NETSCAPE 2.0 extension and sets loop count = 0 (infinite); VHS previews often ship loop=1.
- **`handleBinary(buffer)`** — the wire format varies by ComfyUI version + VHS; strategy is to **scan for image magic bytes** (`findImageStart`, first 1024 bytes: JPEG `FF D8 FF`, PNG `89 50 4E 47`, GIF `47 49 46 38`, RIFF/WebP `52 49 46 46`) and slice from there.
- **`detectMime(buf)`** — magic-byte MIME sniff (png/jpeg/gif/webp/bmp).

---

## `G:\StoryBoard\frontend\src\jobs.js`  (`?v=10`)

**Purpose:** Centralized event-driven job manager for ALL ComfyUI generation tasks. Replaces scattered `SB.activeJobs` + closure callbacks with one system that survives DOM re-renders, navigation, AND page refresh (persistence + restore).

### `SB.jobs` (IIFE) public API
- **`SB.jobs.start(opts)`** → jobId string. Wraps `SB.comfyWs.track()`. `opts`: `{ type, shotIdx?, entityId?, entityType?, comfyUrl, clientId, promptId, meta?, onNode?, onProgress?, onPreview?, onComplete?, onError? }`. Creates a job record, stamps the active-gen label/source/`_returnTo` navigation descriptor from `SB._activeEntityGen`, writes a legacy alias into `SB.activeJobs`, emits `"start"`, persists, wires WS callbacks, and sets a safety timeout.
- **`SB.jobs.cancel(jobId)`** → async bool. Fires `interruptGeneration()` + `cancelQueuedPrompt()` in parallel, untracks, marks Cancelled, emits `"cancel"`, cleans up.
- **`SB.jobs.on(event, cb)`** → unsubscribe fn. Events emitted: `start`, `node`, `progress`, `preview`, `fetching`, `complete` (with result), `error`, `cancel`.
- **Query:** `getAll()`, `getActive()` (in-progress only), `isInProgress(job)`, `getById(jobId)`, `getForShot(shotIdx, type?)`, `getForEntity(entityId, type?)`.
- **`SB.jobs.restore()`** — re-attaches WS tracking for jobs that were in flight before a refresh (see below).
- **`SB.jobs.rebuildGenFromJob(job)`** — reconstructs the `SB._activeEntityGen` tracking object from a persisted job (used on restore + by `gen-progress.syncMini`).
- Exposed constants: **`RETAIN_MS = 5 * 60 * 1000`**, **`MAX_JOB_AGE_MS = 3 * 60 * 60 * 1000`** (3 h).
- Exposed for tests / unified save: **`_applyRestoredResult`** (aliased **`_applyResult`** — the unified save path for both live and restored jobs).

### Job schema (from source comment)
`{ id:"job_xxx", type, shotIdx, entityId, entityType, promptId, comfyUrl, percent(0-100), status, previewUrl, result, error, createdAt, completedAt, meta }`.
**Job types:** `image`, `video`, `edit_instruct`, `edit_inpaint`, `edit_camera`, `apose`, `video_prompt`, `transition`, `wan_svi`, `ltx_chain`, `custom`, `sam_segment`, `bg_remove`.

### Lifecycle
1. **start** — job created, `_jobs[id]` set, WS tracking wired, `"start"` emitted, `_save()`.
2. **progress/node/preview** — WS callbacks update the job + emit events + persist.
3. **onComplete** (from WS) — sets `completedAt`, emits `"fetching"`, calls `_fetchResults(job)`.
4. **`_fetchResults(job)`** — `GET /api/history/<promptId>?by_node=true`; extracts the actual seed from the graph (seed nodes `82` image / `115`,`114` video / `106` edit, plus any `meta.seedNodes`); builds a type-specific `result` (`videoUrl` via `SB._extractVideoUrl` for video/transition/wan_svi/ltx_chain; `text` for video_prompt; `custom` outputs for custom; `editUrl` via `SB._extractEditUrl` for edit*/sam_segment/bg_remove; else `imageUrl`). If no outputs + an execution error was stashed, emits `"error"`. Otherwise sets `result`, `status:"Done"`, `percent:100`, emits `"complete"`.
5. **safety timeout** — after `MAX_JOB_AGE_MS` (3 h), if still not completed, untracks + marks "Timed out" + emits `"error"`. Comment notes heavy video passes legitimately run for hours (≈450 s/step with model swaps + RIFE), so this is deliberately generous.
6. **`_cleanup(job)`** — drops the `SB.activeJobs` legacy alias after **1000 ms**, then deletes the job record after `RETAIN_MS` (5 min) so late-rendering views can still show its final state.

### Persistence + restore (universal job resume)
- **`_save()`** — serializes all jobs (minus callbacks) to **`bw_active_jobs`** in IDB.
- **`_restore()`** — reads `bw_active_jobs`; re-tracks jobs that are not `completedAt` and newer than `MAX_JOB_AGE_MS`. Rebuilds `SB._activeEntityGen` for the most-recent in-flight job (so the mini-preview reappears and can navigate back), flags each `job._restored`, re-wires minimal WS callbacks (restored jobs carry no per-job callbacks — gen-progress.js paints them from emitted events), and registers a `"complete"` listener that calls `_applyRestoredResult`.
  - **CRITICAL note (quoted):** *"Do NOT call `_restore()` here. This IIFE runs at script-load time, before `SB.db.init()` has populated the cache from IndexedDB, so the read would always return null and in-flight jobs would be lost on refresh. main.js calls `SB.jobs.restore()` after `SB.db.init()` resolves instead."*
- **`_applyRestoredResult(job, result)`** — the unified save path. Routes by job type:
  - **custom** → `SB.assets.add` for each image/video output.
  - **shot-level** (`shotIdx != null`): video/transition/wan_svi/ltx_chain → writes `videoUrl` onto the viewed step + `SB.assets.addVideo` (SVI extend chains resume via `SB._resumeSviExtendChain` and skip generic save); image → sets step image (refine step vs step 1); edit*/sam_segment/bg_remove → `SB._autoSaveEditResult`. Then `SB.renderStoryboardPreview()`.
  - **entity-level** (`entityId + entityType`): image → `SB.assets.add` with sourceEntity + `_step`; apose (`meta._apose`) → pushes to `media.aposes` + `SB.assets.add` type "apose"; edit → `SB.assets.addEdit`. Re-renders the entity gallery/preview.

---

## `G:\StoryBoard\frontend\src\assets.js`  (`?v=5`)

**Purpose:** Unified, project-scoped asset registry for all generated media. Replaces fragmented per-entity gallery storage — one flat store per project; both shots and entity generations write here, and the gallery reads from here (single source of truth).

Stored under **`bw_assets_<projectId>`** as a flat array (newest first).

**Asset shape:** `{ id:"asset_<b36ts>_<rand>", createdAt, url, type, shotIdx?, shotId?, renderMode?, sourceEntity?, params?, prompt?, expression?, sceneLabel?, parentUrl?, meta?, media? }`.
- `type`: `"image" | "video" | "edit" | "apose" | "sprite" | "bg"`.
- `renderMode`: `"scene" | "sprite" | "bg" | null`.
- `sourceEntity`: `{ style?, character?, location?, action? }` each `{ id, name, tag }` or null.

### `SB.assets` (IIFE) public API
- **`SB.assets.add(asset)`** → saved asset. **Dedups by URL** (merges new metadata onto an existing entry). New entries `unshift` to the front. For videos, kicks off `probeVideo` in the background.
- **`SB.assets.addEdit(parentUrl, editUrl, editType, prompt)`** — inherits parent's `sourceEntity`; type "edit"; `meta.editType`.
- **`SB.assets.addVideo(shotImageUrl, videoUrl, prompt)`** — type "video", `parentUrl` = source image.
- **`SB.assets.probeVideo(videoUrl)`** → async info. `POST /api/media/probe` with `{ video_url }`; stores `{ fps, frames, duration, width, height }` onto `asset.media` (clip metadata for the timeline editor). Idempotent, fire-and-forget.
- **`SB.assets.query(filters)`** → array. Filters: `type`, `renderMode`, `sceneLabel`, `shotIdx`, `entityId` (matches any of style/character/location/action id in sourceEntity).
- **`SB.assets.getByUrl(url)`** / **`SB.assets.getById(id)`**.
- **`SB.assets.getEditsFor(parentUrl)`** / **`SB.assets.getVideosFor(parentUrl)`**.
- **`SB.assets.queryAsBooks(entityId)`** → gallery "book" objects. Bridges the flat registry to the nested format gallery.js + image-detail.js expect. Filters to assets referencing the entity; groups base images (step 1) with their step 2/3 refinements (by `params._step1_prompt_id`), edits, and videos nested inside. Aposes with a `parentUrl` nest as edits; orphan refinements and derivatives whose parent isn't in the registry surface as their own standalone books. Book shape: `{ id, url, createdAt, meta, params, steps:{ "2":url, "3":url }, edits:[], videos:[] }`.
- **`SB.assets.persistSteps(item)`** — writes step 2/3 URLs back into the registry after refinement; stores `_step2_prompt_id` on the base asset.
- **`SB.assets.renpyManifest()`** → `{ sprites, backgrounds, scenes, edits, videos }` — Ren'Py-ready export manifest with clean filenames derived from character/location tags + expression.

### Migration
- **`_ensureMigrated(projectId)`** — one-time per project. If no `bw_assets_<pid>` exists, imports from the legacy `bw_gallery_<type>` maps (base images + nested edits/videos), dedups by URL, saves. Guarded by an in-memory `_migrated` map.

---

## `G:\StoryBoard\frontend\src\main.js`  (`?v=9`)

**Purpose:** Application entry point — dock navigation, feature routing, theme toggle wiring, the toast helper, and the DOMContentLoaded boot sequence.

- **`SB.NAV`** — dock items: Board(film), Editor(frame), sep, Styles(palette), Characters(person), Locations(pin), Poses(pose), sep, Settings(gear). (Distinct from `SB.FEATURES` in config.js — different labels: "Board" vs "Storyboard", "Poses" vs "Actions", and extra Editor item.)
- **`SB.renderNav()`** — renders `#bottomDock` from `SB.NAV` (using `SB.craftIcon`), highlights `SB.state.activeFeature`, wires click → `SB.setActiveFeature`.
- **`SB.updateActiveSideTabs()`** — toggles the `.active` class on dock buttons.
- **`SB.setActiveFeature(featureId)`** — sets `SB.state.activeFeature`, persists to **`bw_active_feature`**, re-highlights, re-renders nav, calls `SB.renderFeaturePanels`.
- **`SB.renderFeaturePanels(featureId)`** — the router. Hides the A-Pose char-ref panel when leaving characters; syncs the gen mini-preview (`SB.genProgress.syncMini` — rebuilds tracking from active jobs if the single-slot tracker was clobbered) and the showcase mini-preview; then switches:
  - `styles`/`characters`/`locations`/`actions` → `renderEntityEditor(...)` + `renderEntityPreview(...)`.
  - `storyboard` → `renderStoryboardEditor()` + `renderStoryboardPreview()`.
  - `editor` → `renderEditorPanel()`.
  - `settings` → `renderSettingsPanel()`.
- **`SB._initTheme()`** — wires `#themeToggle` (theme itself is already applied by the inline head script). Toggles `data-theme` light/dark, persists **`localStorage["sb_theme"]`** (note: theme uses raw localStorage, NOT SB.db), updates the sun/moon icon, and listens for system `prefers-color-scheme` changes.
- **`SB.toast(msg, duration=2200)`** — appends a `.toast` to `#toastContainer`, fades + removes after the duration.

### Boot sequence (`DOMContentLoaded`)
```
SB.db.init().then(() => {
  SB._initState();               // bootstrap state, migrations, seed
  SB.jobs.restore();             // re-attach in-flight jobs after refresh
  SB.showcaseUI.resumeActive();  // resume mid-pass showcase preview
  SB._resumeRefSheets();         // resume interrupted ref-sheet sessions
  SB._resumeViewJobs();          // resume per-cell Ref/Views jobs
  SB.renderNav();
  SB.setActiveFeature(SB.state.activeFeature);
  SB._initTheme();
  SB.wireConnectionButton();
  // gear button (#settingsBtn) toggles settings <-> storyboard
  SB.testConnection().then(ok => SB.setStatus(ok));  // auto-test on startup
})
```
Ordering is load-bearing: `SB.jobs.restore()` must run after `db.init()` (cache warm) and `_initState()` (state ready); `showcaseUI.resumeActive()` after `jobs.restore()`.

---

## `G:\StoryBoard\frontend\styles.css`  (`?v=32`)

**Purpose:** The entire stylesheet — **7398 lines, ~1683 selector rules**, no preprocessor. Structured into clearly commented sections (`/* ══ */` for major, `/* ── */` for sub). Documenting STRUCTURE, not every rule.

### Theming model
- **Design tokens** as CSS custom properties on `:root` — a "warm-paper craft" light theme: `--bg`, `--surf`/`--surf2`/`--surf3`, `--border`, `--text`, `--muted`; accent hues in **oklch** (`--yellow --red --green --blue --purple --orange`) with `-hex` fallbacks; radii (`--r:18px`, `--r-sm:12px`), `--shadow`; fonts `--font-h` (Fredoka One) / `--font-b` (Nunito); easings `--ease-bounce` / `--ease-soft`; `--scroll-thumb`; and legacy-compat aliases (`--accent`, `--bg-primary`, `--panel`, etc.).
- **Dark theme** — `[data-theme="dark"]` overrides the surface/text/border tokens; `@media (prefers-color-scheme: dark)` mirrors them for `:root:not([data-theme="light"])` (system-preference auto-detect). Because everything references tokens, components re-theme automatically.

### Section map (in file order)
| Lines (approx) | Section | Styles |
|---|---|---|
| 1–93 | **Design Tokens & Theme System** | `:root` light tokens, `[data-theme="dark"]`, prefers-color-scheme media query |
| 95–165 | **Base Reset & Globals** | `*` box-sizing reset, html/body, `button`, global themed scrollbars (Firefox + webkit), `#app` flex column shell |
| 167–608 | **CRAFT UI — new component styles** | The modern redesign components (all token-based). Sub-sections: Topbar, Main layout, Project bar, Select-mode toggle, Board + scene-header, **Polaroid card** (`.card-pol*` — the shot cards, with select/active/drag states), Add card, **Chain bar** (floating video-transition bar), **Radial menu** (SVG slice menu), **Drawers** (`.drawer*` bottom sheets: gen-entities, edit-tabs, angles, video sliders, detail, dialogue, delete), Shared **action buttons** (`.action-btn--primary/ghost/danger/blue/orange/purple`), **Bottom dock** (`.dock*`), New-Shot form (`.ns-*`), drag-to-reorder cues, **Shot Detail Overlay** (`.shot-overlay*`, `.sov-*`), inline tool panels, **WAN SVI drawer** (`.wan-*`), **Entity detail overlay**, Library, Settings, Toast, Tweaks FAB, dark-mode card tweaks, **Keyframes** (cardIn, slicePop, drawerUp, overlayIn, fadeIn, toastIn, tweaksIn, sb-pulse) |
| 610–757 | **THEME BRIDGE** | Overrides hardcoded legacy colors with tokens so old components inherit the craft theme: panels, panel headers, entity forms, buttons (`.btn*`), entity list, LoRA editor, generation panel, gallery, prompt preview, fields, project bar, pick cards (`.pick-*` incl. child/variant chips), variant editor, A-Pose (`.apose-*`), SVI groups, node-based **Settings** layout (`.settings-node*`, `.settings-nav*`), pill badge, video-transition `.sb-arrow` |
| 759–2592 | **LEGACY UI** (largest region) | Old component styles kept for backward compat, migrated piecemeal. Hidden legacy `.top-bar`; the big three-panel layout (`.control-panel`, `.generation-panel`, `.char-ref-panel`), entity editor forms, entity lists, LoRA rows, generation body, galleries/thumb grids, prompt preview, pick cards, A-Pose UI, ref-sheet/char-views UI, plus the shot-detail image panel internals |
| 2593–2848 | **Shot-detail image overlays** | Meta overlay (top-left), tab icons (top-right), media toggle (image/video swap), **steps pill** (bottom-center step 1/2/3 selector) |
| 2849–5229 | **Slide-up tool drawer + tools** (large region) | `.shot-drawer` (dark glass panel floating over the shot image) and all the in-drawer tool controls: edit modes, camera controls (`.cam-btn`, `.camera-sub-tab`), sliders, expression grids, etc. — overrides themed form controls for the dark drawer context |
| 5230–5503 | **Paint / outpaint / quick-convert** | Color-paint panel, outpaint presets + direction inputs + placement buttons + preview overlay, quick-convert floating UI on the shot-detail image |
| 5504–6057 | **SAM tools + reference picker** | SAM tools/actions, the reference-image picker |
| 6058–6491 | **WAN SVI extend editor** | The SVI extend UI (Increment 4c): in-drawer editor, **filmstrip editor** (the sole WAN video view), image-area filmstrip takeover, edit-segment panel controls |
| 6492–6560 | **Feature workflow slots + visual binder** | Per-feature custom-workflow slot cards + node-binder UI |
| 6561–6625 | **Timeline editor (phase 3 v1)** | The clip timeline editor |
| 6626–6646 | **Multi-character picker (phase 5)** | |
| 6647–7094 | **Composition builder** (v1) | Card pickers + the **POSE STAGE** (draggable/resizable skeletons on a shot canvas) |
| 6928–7094 | **Reference Workshop** | A→B reference workshop UI |
| 7095–7363 | **Composition builder v2** | The shelf + single-stage + token-shelf builder (replaced the v1 card pickers); Shot-detail composition-snapshot tab |
| 7364–7398 | **Workshop Split (SAM3)** | `.ws-pin` (point pins: `--pos` green / `--neg` red), `.ws-cut*` (per-instance cutout strip) |

**Notable structural facts:**
- Two generations of UI coexist: the modern **CRAFT UI** (token-based, ~167–608) and the older **LEGACY UI** (759–2592), bridged by the **THEME BRIDGE** section so legacy classes still pick up the theme tokens. Migration is component-by-component.
- The **shot-detail image** carries a stack of floating overlays (meta, tab icons, media toggle, steps pill, quick-convert, SVI filmstrip) all absolutely positioned over one `<img>`.
- The **composition builder** appears twice (v1 card-pickers/pose-stage at 6647, v2 shelf/stage at 7095) — v2 is current; v1 CSS lingers.

---

## Cross-cutting notes for the handover

- **Global namespace only.** No imports/exports. Every file does `window.SB = window.SB || {}` and attaches to `SB`. Load order in index.html IS the dependency graph.
- **Storage:** everything persists through `SB.db` (IndexedDB + sync cache), key prefix `bw_`. The ONLY exceptions using raw browser storage: `sb_theme` (localStorage, theme) and `bw_comfy_client_id` (sessionStorage, WS client id).
- **Storage key inventory:** `bw_entities_<type>`, `bw_projects`, `bw_active_project`, `bw_shots_<pid>`, `bw_compdraft_<pid>`, `bw_scene_rosters_<pid>`, `bw_gallery_<type>` (legacy), `bw_assets_<pid>`, `bw_settings`, `bw_active_feature`, `bw_active_entities`, `bw_active_jobs`, `bw_media_migrated_<pid>` (migration flag), `bw_storyboard_shots` (legacy, migrated away). Plus per-arch settings as flat `arch_<arch>_<field>` keys inside `bw_settings`.
- **Backend contract:** the FastAPI backend at `apiBaseUrl` proxies ComfyUI at `comfyUrl`; requests carry `x-comfyui-url` + `x-comfyui-client-id` (+ optional `x-comfyui-preview-method`) headers. The WebSocket also proxies through `/ws/comfyui` to dodge CORS.
- **Job resume is universal:** any in-flight generation (image/video/edit/apose/showcase/ref-sheet/per-cell/custom/SVI-chain) survives a page refresh via `bw_active_jobs` + `SB.jobs.restore()` + `_applyRestoredResult`, with the mini-preview and back-navigation reconstructed from `meta._returnTo`.

### TODO / FIXME / HACK / retirement notes found (verbatim)
No literal `TODO`/`FIXME`/`HACK` tokens appear in these core files, but several load-bearing comments document retirements and past bugs:
- state.js (SETTINGS_DEFAULTS): *"Legacy image-workflow node-ID settings retired 2026-07-04 (BW retirement): bundled node IDs live in backend/app/param_maps.py. Only the edit OUTPUT node IDs below survive (shot-edit.js reads them to pick outputs from ComfyUI history)."*
- state.js (`_initState`): *"It used to sit accidentally inside this function's body (the missing `};` here), which made SETTINGS_DEFAULTS/loadSettings exist only after boot."*
- state.js (`migrateEntityToArchProfiles`): *"Retire the legacy `variants` array — children (parentId/childTags) is the mechanism now. Dropped here so stored entities shed it on load."*
- state.js (gallery): *"Legacy gallery write functions removed — all writes go through SB.assets now."*
- jobs.js (init): *"Do NOT call `_restore()` here. This IIFE runs at script-load time, before `SB.db.init()` has populated the cache from IndexedDB, so the read would always return null and in-flight jobs would be lost on refresh."*
- comfy-ws.js (`track`): *"Do NOT reconnect just because clientId changed — each queued prompt gets a unique clientId, but we share a single WS connection. Reconnecting kills the WS that earlier jobs are listening on."*
- styles.css (759): *"LEGACY UI — Old component styles (kept for backward compat). Will be migrated component-by-component to craft classes."*
