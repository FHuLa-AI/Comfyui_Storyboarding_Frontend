# Frontend UI — Image Generation, Entities, Storyboard & Composition Builder

Project: **StoryBoard** (`G:\StoryBoard`) — vanilla-JS SPA, everything hangs off the global `window.SB` namespace, drives a FastAPI backend + ComfyUI. This document covers `G:\StoryBoard\frontend\src\ui\` — the generation pipeline, entity editors, storyboard, and the visual composition builder.

## Pipeline overview (how the pieces connect)

1. **Entity selection** → the user picks/composes entities (styles, characters, locations, actions/poses). The active **Style** picks the **base-model arch** (`illustrious` / `flux` / `anima` / `z-image` / `krea2`); every other entity is gated/resolved against that arch.
2. **`SB._buildGenParams(opts)`** (`gen-helpers.js`) is the single param builder. It resolves entity paths (hierarchy), resolves each entity's prompt + image-LoRAs for the arch (`resolveLibsForArch`), and — since the 2026-07-04 **BW retirement** — builds a **direct path**: a `resolved_prompt` (positive text) + a literal `lora_stack`. It returns `{ params, meta, resolvedChars, resolvedStyle, backgroundPrompt, attentionCouple, acUnsupportedArch }`.
3. **`POST /api/queue`** with `{ stage: "image_first", params }` queues the ComfyUI job; the response carries `prompt_id`, `client_id`, `latent_prefix` (+ `attention_couple_built` for regional shots).
4. **`SB.jobs.start(...)`** tracks the job via WebSocket; progress/preview events flow through `gen-progress.js` (central, DOM-free painter) onto shot cards + the mini-preview overlay.
5. On completion, outputs are written to the shot's **media map** (`shot.media["1"|"2"|"3"]`) or entity `lastStepOutputs`, and registered in the unified **asset registry** (`SB.assets.add`).
6. **Refine step 2 / upscale step 3**: `SB._runRefinement` (`gen-helpers.js`) drives `POST /api/refine/step2` and `/api/refine/step3`, reusing the stored step-1 latent (`_step1_prompt_id` + `_latent_prefix`).
7. **Regional shots** (multiple placed characters): the base prompt drops the placed characters; each becomes a masked region (`params.regions`), optionally with **Attention Couple** (hard separation, illustrious only) and a per-character **detail pass** (`params.detail_regions`, refine step 2). Control maps (pose composite, depth, canny) ride along as `pose_image`/`depth_image`/`canny_image`.

Magic numbers / conventions recurring across files:
- Random seed cap = `1125899906842624` (2^50; rgthree Seed node cap) — `SB._randomSeed()`.
- Base quality token = `"2d"` (`SB.BASE_QUALITY_PROMPT`).
- Default LoRA strength = `1.0` when blank.
- ComfyUI `/view...` URLs are proxied through the backend (`/api/comfyui/...`) to dodge CORS; thumbnails via `/api/comfyui/thumb...`.
- Step keys are strings: media map & `steps` object use `"1"`,`"2"`,`"3"`.

---

## gen-helpers.js
**Path:** `G:\StoryBoard\frontend\src\ui\gen-helpers.js`
**Purpose:** Shared generation-param building, best-image/meta helpers, direct-path prompt+LoRA resolution, and step 2/3 refinement — the load-bearing core of the whole image pipeline. Loaded after mappings/api/jobs/gallery; before image-detail/quick-gen/shot-generate.

Public `SB.*`:

- **`SB._bestImage(item)`** → highest-quality image URL. For shots reads `item.media` map preferring `"3"` (upscale) > `"2"` (refine) > `"1"` (base). For legacy gallery items reads `.steps` (arrays or scalars) then `.imageUrl`/`.url`. Returns `null` if none.
- **`SB.normalizeImageFile(file, maxDim=1536)`** → `Promise<dataURL>`. Reads a dropped/picked image, re-encodes via canvas to a size-capped flattened JPEG (`image/jpeg`, quality 0.92, white alpha flatten). Makes exotic formats (webp/avif/huge phone photos) safe for the ComfyUI upload path. Falls back to raw file on error.
- **`SB.shotCharacterIds(shot)`** → array of character IDs (first = primary). Reads new `characterIds` array with fallback to legacy scalar `characterId`. No migration needed.
- **`SB.buildResolvedPrompt(parts)`** → the full positive prompt string. Order mirrors the old BW path: `quality`, style entity (desc1 + its LoRA trigger words), `composition`, `angle`, characters (all), action entity, location entity, `expression`, `extra`. Each entity contributes `desc1` then `imageLoras[].trigger`/`.triggerWord`. **desc2 (video description) is deliberately excluded** — joining it into the image text was a BW bug, not parity to keep.
- **`SB.buildLoraStackList(entities)`** → `[{path, strength}]`, deduped by path (first strength wins), default strength `1.0`.
- **`SB.buildDetailRegions(opts)`** → `detail_regions` array (the real per-region LoRA isolation). Each placed character becomes a masked `DetailerForEach` pass (backend `build_detailers`, refine step 2) carrying **only** that character's LoRA so two strong character LoRAs stop bleeding. `opts`: `regions` (`[{characterId, mask}]`), `resolvedChars`, `segments` (`{characterId: prompt}`), `expression`, `parts` (`{body,face,hand}` — set false to skip), `denoise` override. Pure, unit tested.
- **`SB.metaRef(ent)`** → `{id, name, tag}` or null.
- **`SB.metaChain(resolved)`** → array of metaRefs from a resolved entity path's chain.
- **`SB._buildGenParams(opts)`** → `{params, meta, resolvedChars, resolvedStyle, backgroundPrompt, attentionCouple, acUnsupportedArch}` or `null`. THE param builder. `opts`: `type`, `entity` (primary), `selections` (explicit `{styles, characters (id or id array), locations, actions}` — shot context; if omitted uses random arch-compatible picks for quick-gen), `renderMode` (`"scene"`|`"sprite"`|`"bg"`), `expression`, `ancestorHints` (`{characters, actions, locations}` CSV IDs for path disambiguation), `orientation`, `skipCompAngle` (skip random comp/angle descriptors — set by shots), `regionalCharIds` (placed chars moved out of base text into masks), `attentionCouple`, `detailPass`, `extraPrompt`. Behavior:
  - Requires ≥1 style and a tagged entity, else `alert` + null.
  - Quick-gen picks a random arch from the target's profile archs (`quickGenArchCandidates`) and random arch-compatible co-selections; shot context looks up by ID.
  - Random composition/angle from settings `compositions`/`angles` (defaults `"Full,portrait,negative,iso,diorama"` / `"side,high,dutch,below,pov"`) unless `skipCompAngle`.
  - Resolves entity paths (`_resolveEntityPath`), the style's `modelArch` (default `"illustrious"`), then `resolveLibsForArch` to get arch-effective prompt+LoRA views.
  - Checkpoint via `resolveCheckpoint`; dims via `archSetting` + `applyOrientation` (portrait default).
  - `renderMode`: `"sprite"` adds "character sprite, simple solid color background…" positive + extra negatives; `"bg"` resolves only style+location; `"sprite"` resolves style+chars+action (no location); `"scene"` everything.
  - **Attention Couple** active only when `attentionCouple && regionalIds.length && modelArch==="illustrious"`; other arches → `acUnsupportedArch` set (ppm node crashes on Anima/Cosmos: `get_mask_aabb: "too many values to unpack"`).
  - **Detail pass** active when `regionalIds.length && detailPass!==false && modelArch==="illustrious"` → drops regional-char LoRAs from the GLOBAL stack (identity comes from detail passes instead).
  - Regional (non-AC): characters go to masks (dropped from base text), location+scene-action → `backgroundPrompt`; expression dropped from base.
  - Per-entity `negativeAdd` (arch-profile) appended to negative.
  - `params` returned: `seed, width, height, positive_prompt, negative_prompt, checkpoint, model_arch, steps, cfg, sampler, output_prefix` (foldered path from entity names), `resolved_prompt`, `lora_stack`.
- **`SB._runRefinement(opts)`** → `Promise<{steps, step2PromptId, finishedStep}>`. Runs step 2 and/or step 3 on a previously-generated image. `opts`: `targetStep` (2|3), `params` (must have `_step1_prompt_id` + `_latent_prefix`), `steps` (mutated in place), `step2PromptId`, `onProgress/onPreview/onStepComplete` callbacks, plus resume-save targeting (`shotIdx`, `entityId`, `entityType`). Strips internal `_step1_prompt_id`/`_latent_prefix`/`_step2_prompt_id` before POSTing to `/api/refine/step2` and `/api/refine/step3`. Waits via `SB.jobs.start` (carries `refineStep`/`_refine` in meta so a refresh mid-refine saves to the correct step). Throws if step-1 latent data missing ("Only images generated after the latest update can be refined.").

Dependencies: `SB.loadEntities`, `SB.loadSettings`, `SB.quickGenArchCandidates`, `SB.styleArch`, `SB.filterEntitiesForArch`, `SB.DEFAULT_ARCH`, `SB._resolveEntityPath`, `SB.resolveLibsForArch`, `SB.resolveCheckpoint`, `SB.archSetting`, `SB.applyOrientation`, `SB.compAnglePrompt`, `SB.COMP_PROMPTS`/`ANGLE_PROMPTS`, `SB.jobs`, `SB.getComfyUrl`/`getApiBaseUrl`/`comfyHeaders`, `SB._activeEntityGen`, `SB._updateMiniPreview*`.

---

## shot-generate.js
**Path:** `G:\StoryBoard\frontend\src\ui\shot-generate.js`
**Purpose:** Storyboard-shot image generation and refinement — assembles regional/control-map/detail-pass params from a shot's composition and drives the queue.

Public `SB.*`:

- **`SB.generateShotImage(shotIdx, thumbEl)`** (async). Reads `SB.state.storyboardShots[shotIdx]`. Finds the style entity (required). Collects placed-character IDs from `shot.composition.placements` as `regionalCharIds`. Calls `SB._buildGenParams` with explicit shot selections + `skipCompAngle:true`, `attentionCouple`, `detailPass`, and `extraPrompt` = `SB.compositionBuilder.segmentPrompt(shot)`. Then augments `params`:
  - `pose_image` ← `shot.composition.poseComposite` (bound via the `pose_image` feature-slot role).
  - `depth_image` ← `shot.depthMap` (krea2 Control-LoRA etc.); `canny_image` ← `shot.cannyMap` (union-ControlNet firstpass).
  - **Regions** (`shot.regions`): builds per-region `{prompt, mask}`. Legacy shots use `rg.prompt`; new shots build from arch-resolved char views. AC path: each region carries style+character (hard separation). CSM path: region = character only (style is the global node 29). Character LoRAs stay GLOBAL (`params.lora_stack`) — the per-region masked-hook LoRA never took effect under AC, so identities were lost; no per-region loras here (would double-apply). Sets `params.regions`, `params.attention_couple`, `params.background_prompt`.
  - **Detail pass** (`shot.detailPass !== false && model_arch === "illustrious"`): `SB.buildDetailRegions(...)` → `params.detail_regions`.
  - Per-control strength (`shot.controlStrength.{depth,canny,pose}` → `params.{depth,canny,pose}_strength`, bound to union nodes 222/232/242) and apply window (`controlStart`/`controlEnd` → `params.{kind}_start`/`_end`).
  - `shot._forceRandomSeed` → fresh `SB._randomSeed()`.
  - Posts `{stage:"image_first", params}` to `/api/queue`. If `params.attention_couple && !data.attention_couple_built` → toast ("Attention Couple didn't engage… Check ComfyUI-ppm is installed…"). If `result.acUnsupportedArch` → toast that masked prompting was used.
  - Starts `SB._startGenTracking("Shot generate", {source:"shot", shotIdx})` + `SB.jobs.start` (**no** onProgress/onPreview here — centralized in `gen-progress.js` so progress survives re-render/navigation). On complete writes `shot.params` (with `_latent_prefix`, `_step1_prompt_id`, actual seed), `shot.media["1"] = {imageUrl, videoUrl:null, edits:[]}`, `_viewStep=1`, adds to `SB.assets`, saves shots, calls `SB.renderStoryboardPreview()`.
- **`SB._randomSeed()`** → `Math.floor(Math.random() * 1125899906842624)` (rgthree Seed node caps at 2^50).
- **`SB._refineShotImage(shotIdx, targetStep, overlay)`** (async). Disables the detail actions, `SB._ensureMedia(shot)`, builds a legacy-format `steps` object from `shot.media`, drives `SB._runRefinement` (passing `shotIdx` for refresh-resume, `step2PromptId` = `shot._step2PromptId`, progress/preview into `#shotPreviewOverlay`). On step complete writes to `SB._mediaStep(shot, stepNum).imageUrl`. Persists `_step2PromptId`, saves shots, syncs refined step(s) to `SB.assets`, sets `shot._viewStep`, removes overlay, re-opens `SB._showShotDetail(shotIdx)`.

Dependencies: `SB._buildGenParams`, `SB.buildResolvedPrompt`, `SB.buildDetailRegions`, `SB.compositionBuilder.segmentPrompt`, `SB.shotCharacterIds`, `SB._startGenTracking`/`_endGenTracking`, `SB.jobs`, `SB.assets`, `SB.saveStoryboardShots`, `SB.renderStoryboardPreview`, `SB._showShotDetail`, `SB._ensureMedia`/`_mediaStep`, `SB._runRefinement`, `SB.toast`.

---

## composition-builder.js
**Path:** `G:\StoryBoard\frontend\src\ui\composition-builder.js`
**Purpose:** The visual shot-composition builder ("shelf + stage" edition) — the primary way to create shots. One canvas IS the shot preview (location backdrop, style chip, placed skeletons, cast bench). Below is the SHELF (one scrolling row of cast/place/pose tokens). Exposes `SB.compositionBuilder` (an IIFE module). **All state lives in a module map (`_state`), never the DOM** — survives re-render and (via draft persistence) refresh.

### Model / state shape (`_blank()` → `_state`)
- `styleId` (inherited from scene, read-only in builder), `characterIds[]`, `locationId`, `actionId` (library pose — used only when nothing is staged), `orientation` (`"portrait"`|`"landscape"`|`"square"`).
- `charPoses` — map `characterId → { refPreview, poseUrl, extracting, pendingSpot, poseCutUrl, cutRect, cutRectN, maskUrl, maskCutUrl, maskRectN, depthUrl, cannyUrl, controls, _ctrlTab, _cutBusy, _maskBusy, _depthBusy, _cannyBusy }`. `pendingSpot` = normalized `{x,y}` remembered from a shelf drag, honoured when the pose extracts.
- `placements[]` — `[{characterId, x, y, scale}]` (x/y normalized center, scale = width fraction of stage).
- `segments` — `{characterId: promptText}` ("what are they doing" lines, drawn as speech bubbles).
- `activeActor` (open bench popover), `searchQ`.
- `depthMap` / `cannyMap` — `{srcPreview, url, extracting}` (drop any image → auto-extract → rides on the shot as `depth_image`/`canny_image`).
- `ctrlStrength` `{pose:1.0, depth:0.35, canny:0.9}`, `ctrlStart` `{pose:0.0, depth:0.0, canny:0.0}`, `ctrlEnd` `{pose:1.0, depth:0.5, canny:0.85}` (per-control ControlNet apply strength + window; sent to union apply nodes 222/232/242).
- `attentionCouple` (default `true` — hard separation, illustrious only, needs ComfyUI-ppm; off = ConditioningSetMask).
- `detailPass` (default `true` — per-character detail pass, refine step 2), `detailParts` (`{body,face,hand}`; absent key = on), `detailDenoise`.
- `showMasks` (mask-overlay toggle), `_maskPreview`/`_maskSig` (cached silhouette overlay).

### Magic numbers / conventions
- `POSE_EXTRACT_RES = 1536` (pose/depth/canny extract resolution).
- `COMPOSITE_SCALE = 1` (composite at output size — ComfyUI resamples control maps to the latent anyway; 2× just bloated storage).
- `stageDims(orientation)` = `applyOrientation(768, 1360, …)` — portrait `768×1360`, landscape `1360×768`, square `1024×1024`.
- Placement default `scale = 0.38`; drag clamp 0.02–0.98; scale clamp 0.08–1.2; wheel step ×1.08/0.92.
- `CONTROL_KINDS = ["pose","depth","canny"]`; `_ctrlOf(cp,kind)` lazily defaults `{on: kind==="pose", strength:1}`.
- Draft persist debounce = `400ms`.

### Internal pipeline functions (pure helpers exposed for tests)
- `stageDims`, `resolveShotIntent(st)` (staged composition beats library pose: if anything placed or any segment line, `mode:"stage"` and drops `actionId`; else `mode:"library"`), `placementRect(p,W,H,imgW,imgH)` (pixel rect preserving map aspect), `alphaBounds(px,w,h,min=16)` (bbox of opaque pixels), `poseCutCanvas(img,doc,pad=6)` (keys the black OpenPose bg to transparency via `alpha=max(r,g,b)`, crops to skeleton bbox + pad; returns `{canvas, rect}`), `partitionByReady(list,isReady)` (arch-ready first, dimmed rest after), `_sanitizeDraft`, `_resolveSceneStyle`.
- **Control-map frame reconciliation** (`_toRefN`/`_fromRefN`/`_imgAR`/`_logFrame`): a preprocessor may emit its map at a different aspect than the SAM cutout (DWPose resizes/pads); these map a normalized rect between a source-map frame and the canonical reference frame (assuming centered/letterboxed). Identity when aspects match. One-shot per-kind diagnostic prints `[comp frame]` mismatch to console.
- **Vector silhouette** (`_maskToPolygon`/`_drawPolyN`): traces the flat SAM mask into a normalized `[0,1]` polygon (scanline min/max edges, ~96 vertical samples) so it rasterizes crisp at any size — "the whole class of frame bugs disappears".
- `_cropN(cp)` = UNION of SAM silhouette bounds (`maskRectN`) and pose skeleton bounds (`cutRectN`) so hair (mask) + limbs (skeleton) don't clip and pose/depth/canny/mask all crop to the SAME box → aligned.
- **`compositePoseMap(st,W,H)`** → PNG data URL. Composites every placed skeleton onto one black pose map at output size, cropped to `_cropN`, using `globalCompositeOperation="lighter"` (merges overlapping skeletons).
- **`compositeControlMap(st,kind)`** (`"depth"`|`"canny"`) → PNG data URL or null. Each actor's ref-derived map cut to `cutRectN`, clipped to its SAM silhouette (`destination-in`), over the dropped image as an optional full-frame backdrop; canny uses `"lighter"`, depth `"source-over"`. Apply-node strength does the weighting (map drawn clean at alpha 1).
- **`compositeRegionMasks(st)`** → `Promise<[{characterId, mask}]>`. Per-actor region masks for masked/regional prompting (native `ConditioningSetMask`, model-agnostic). Uses the SAM mask cut to the placement box, else a soft white ellipse.
- `_maskPreview(st)` — translucent purple `rgba(167,139,250,.6)` silhouette overlay for the stage.
- Shelf ordering: `_sortForPalette` (scene-roster → recency → alphabetical), `_recencyMap` (entityId → newest asset createdAt), `_matches`, `_thumbFor`, `_byId`, `_summary`.

### Draft persistence (survives refresh)
`_persist` (debounced 400ms) / `_persistNow` / `_sanitizeDraft` (strips transient flags — `activeActor`, `searchQ`, all `extracting` — so a snapshot mid-extraction doesn't come back a stuck spinner) → `SB.saveCompositionDraft` / `SB.loadCompositionDraft` / `SB.clearCompositionDraft` (project-scoped IndexedDB, e.g. `SB.db bw_compdraft_<pid>`). `_render` calls `_persist()` on every state change.

### Open/close & render
- **`open()`** — resumes the durable draft when `_state` is null; re-resolves the scene style on every open (scene wins; the draft's styleId is only a fallback so the picker can't freeze a stale style); calls `_render`.
- **`close()`** — flushes the draft durably and removes the overlay (keeps `_state` as an in-memory draft so an accidental close/refresh resumes; "New" clears it).
- **`newDraft()`** — confirms, clears `_state` + draft, re-opens fresh.
- **`_render()`** — idempotent; rebuilds `#cbOverlay`. Style drives arch gating (entities without a profile for the scene-style arch are dimmed/inert and sort to the back via `partitionByReady`). Renders: stage (placed skeletons `.cb-placed` with speech bubbles + who-label + remove/scale handles; cast bench `.cb2-actor` tokens with popovers), stage chips (style, library-pose, location, depth, canny, masks-toggle, **attn couple**, **detail pass** + body/face/hand sub-toggles + denoise input — all in one flex column `.cb2-stage-controls` so chips never overlap), shelf (`.cb2-tray`: cast|places|poses with a search row), header (aspect toggle 9:16/16:9/1:1, "new", close), footer (summary + "Add to storyboard" gated on `styleId`). `_fitStage` object-fit:contains the stage to true output aspect.
- **`_popoverHtml`/`_ctrlTabsHtml`/`_tokenHtml`** — per-actor popover (reference drop/pick, workshop "fix", retry, uncast, "what is X doing?" line + 3-tab pose/depth/canny ControlNet panel with on/off + strength slider `0–1.5` + start/end numbers) and shelf token markup.

### Wiring (`_wire`)
Aspect toggle, live search (focus preserved), shelf token tap (`_tapToken`: cast toggles cast membership + opens popover, loc/pose toggle selection) + cast drag-to-stage, bench actor tap (popover) + photo-drop, popover controls (ref drop via file input `image/*`, retry `_extractPoseFor`, workshop round-trip `SB.workshop.open`, uncast `_uncast`, segment line input/change, ControlNet tab/on/strength/start/end), depth/canny slot drop+pick+clear (`_readDepthRef`/`_readCannyRef`), attn-couple/detail/detail-part/denoise toggles, mask-preview toggle (recomputes silhouette overlay keyed by a signature), clear-loc/clear-pose chips, **stage drops** (skeleton from bench `text/cb-char`, character from shelf `text/cb-shelf-char` — reserves `pendingSpot` if no pose yet), placed-skeleton drag/wheel/handle resize + unplace.

### Reference/control extraction (through the shared job system)
- `_flattenForPose(url)` — flattens RGBA transparency onto black before pose extraction (ComfyUI LoadImage drops alpha; RGBA cutouts keep the FULL original RGB underneath, so DWPose would skeletonize the whole crowd).
- `_readCharRef(charId,file)` → normalizes → sets `charPoses[charId]` → `_extractPoseFor`.
- `_extractPoseFor(charId)` — POSTs to `/api/preprocess/pose` (also pre-warms `_extractMaskFor` + depth + canny). On complete stores `poseUrl`, honours `pendingSpot` (pushes a placement).
- `_extractControlFor(charId,kind)` — depth/canny from the ref via `/api/preprocess/{kind}`.
- `_extractMaskFor(charId)` — subject silhouette via SAM 3.1 (`/api/sam/segment`, `prompt:"person"`, `individual_masks:false`); keeps RGBA cutout (`maskCutUrl`) + derives white-on-black mask (`maskUrl` via `_alphaToMask`) + `maskRectN`.
- `_extractDepth`/`_extractCanny` — scene-level depth/canny via `/api/preprocess/depth`/`/canny`.
- `_ensurePoseCut(charId)` — computes/caches the transparent cropped display skeleton (`poseCutUrl`, `cutRect`, `cutRectN`).

### Create the shot
- **`_addShot()`** (async, wired to `#cbAddBtn`). If `intent.mode==="stage"`: bakes `compositePoseMap`, `compositeRegionMasks`, `compositeControlMap("depth")`, `compositeControlMap("canny")`; builds `composition = {mode:"stage", poseComposite, placements, poses (per-char skeleton URLs), segments}`. Pushes a new `shot` object with: `id`, `label`, `styleId`, `characterId` (primary), `characterIds`, `locationId`, `actionId` (intent), `composition`, `depthMap`/`cannyMap` (composite or dropped url), `regions`, `controlStrength`/`controlStart`/`controlEnd`, `attentionCouple`, `detailPass`, `detailParts`, `detailDenoise`, `sceneLabel`, `orientation`, empty renpy fields, `renderMode:"scene"`, empty ancestor strings. First character voices the shot (`speaker`). Saves shots, closes, `SB.renderStoryboardPreview()`, toast.
- **`segmentPrompt(shot)`** → the segment lines as one extra-prompt string ("kael dancing, lyra casting…"), each prefixed with the character's tag.

**Exported:** `{ open, close, segmentPrompt, placementRect, compositePoseMap, compositeRegionMasks, stageDims, resolveShotIntent, poseCutCanvas, alphaBounds, partitionByReady, _sanitizeDraft, _resolveSceneStyle }`.

Dependencies: `SB.loadEntities`, `SB.assets.query`, `SB.applyOrientation`, `SB.styleArch`, `SB.entityReadyForArch`, `SB.ARCH_LABELS`, `SB.getSceneStyle`/`getSceneRoster`, `SB.normalizeImageFile`, `SB.resolveImageUrl`/`resolveThumbUrl`, `SB.jobs`, `SB.getApiBaseUrl`/`getComfyUrl`/`comfyHeaders`, `SB.workshop`, `SB.saveStoryboardShots`, `SB.renderStoryboardPreview`, `SB.toast`, `SB.craftIcon`/`icon`, `SB.escapeHtml`, `SB.saveCompositionDraft`/`loadCompositionDraft`/`clearCompositionDraft`, `SB.db`.

---

## shot-detail.js
**Path:** `G:\StoryBoard\frontend\src\ui\shot-detail.js`
**Purpose:** The full-bleed shot detail overlay — preview + step tabs + tool drawers (Video/Edit/3D Camera/Composition/Workshop), plus the read-only composition snapshot and the Workshop round-trip.

Public `SB.*`:

- **`SB._openShotWorkshop(shotIdx)`** — opens `SB.workshop` on the shot's current step image. `onUse(url)` → `SB._autoSaveEditResult(url, shotIdx, "workshop", …)` (saves into the shot's edit history) + refresh. `onUseDepth(url)` → locks `shot.depthMap` to an extracted depth map (depth-conditioned archs pick it up on next generate).
- **`SB._shotHasComposition(shot)`** → bool. True if the shot carries a pose composite / placements / segments / depthMap / cannyMap / regions.
- **`SB._compositionTabHtml(shot, characters)`** → HTML for the read-only Composition tab: control-map thumbnails (Pose/Depth/Edges), regional mode (Attention Couple vs Masked prompt), per-actor rows (char tag + segment line), and per-control apply strengths + windows.
- **`SB._showShotDetail(shotIdx)`** — builds `#shotDetailOverlay` inside `#generationPanel`. Reads `shot.media` (step URLs/videos). Renders: full-bleed image area (`#shotMainImage`, mask canvas, preview overlay, mask tools, video player overlay, sampler preview + progress bars, **SVI extend filmstrip takeover** `#shotSviFilmstrip`), meta overlay (label, seed, entity chips incl. `depth` chip), tool-tab icons (video/edit/camera/composition/workshop), media toggle (image↔video), **steps row** (regenerate + Base/Refine/Upscale — step 3 gated on step 2), and a slide-up drawer with tab panes:
  - **Video** — engine toggle LTX/WAN. LTX: keywords textarea + "Generate with LLM" (`SB._generateVideoPrompt`) + editable LTX prompt + "Video" (`SB._generateShotVideo`). WAN: the image-area filmstrip takeover (auto-opens on WAN select via `SB._openSviFilmstrip`); this pane is just a hint.
  - **Edit** — 7 edit-mode sub-tabs (instruct/colorpaint/outpaint/inpaint/sam/rmbg/style) → `SB._renderEditPanel`.
  - **Composition** — read-only `_compositionTabHtml` (only if `hasComp`).
  - **3D Camera** — sub-tabs 3D (`SB.CameraControl3D.init`) / Sliders (azimuth/elevation/distance button rows), LoRA-strength slider (0.1–1.5), reset, generate → `SB._runCameraAngle`. Prompt preview like `<sks> front view eye-level shot medium shot`.
  - Wires: step tabs (switch or trigger `SB._refineShotImage`), regenerate (clears media/params, sets `_forceRandomSeed`, re-clicks the create button), video-engine toggle, LTX buttons, media toggle, tab switching (drawer open/close, WAN filmstrip open/close via `SB._openSviFilmstrip`/`_closeSviFilmstrip`), edit-mode sub-tabs, **active-job restore** (restores LTX progress/preview or SVI filmstrip on mount so generation survives navigation — bridges a resumed SVI job's frame stream via `SB._subscribeResumePreview`), 3D camera, Escape-to-close.

Dependencies: `SB.state.storyboardShots`, `SB.loadEntities`, `SB.workshop`, `SB._autoSaveEditResult`, `SB.saveStoryboardShots`, `SB.resolveImageUrl`/`resolveVideoUrl`, `SB.escapeHtml`, `SB.icon`/`craftIcon`, `SB._buildVideoPrompt`/`_buildVideoKeywords`/`_generateVideoPrompt`/`_generateShotVideo`, `SB._refineShotImage`, `SB._renderEditPanel`, `SB._openSviFilmstrip`/`_closeSviFilmstrip`/`_subscribeResumePreview`, `SB.CameraControl3D`, `SB._runCameraAngle`, `SB.jobs`, `SB.activeJobs`, `SB._currentStepImage`/`_initQuickConvert`.

---

## storyboard-panels.js
**Path:** `G:\StoryBoard\frontend\src\ui\storyboard-panels.js`
**Purpose:** The storyboard editor (left panel, side-form power path) and the polaroid-card preview (right panel), plus the scene-import dialog.

Public `SB.*`:

- **`SB.renderStoryboardEditor()`** — builds `#controlPanel`: project bar (select/new/rename/delete), the storyboard form (scene label + datalist, shot label, four scene-filtered entity pickers Style/Character/Location/Pose, Ren'Py dialogue speaker/expression/dialogue, render mode + orientation + transition selects, notes, submit/export-rpy/clear). Key internal helpers:
  - `_currentStyleArch()` — the selected Style's arch (authority for gating).
  - `_buildPickCardHtml(e, name, entityType, isChild)` — a pick card with thumbnail, child badge, arch-incompatibility gating (`entityReadyForArch`; incompatible cards dimmed/inert), and a `+` corner control on character cards for adding an EXTRA (multi-character phase 5).
  - **Multi-character extras**: `_charExtras`, `_syncCharIds` (maintains a hidden `characterIds` CSV = `[primary, ...extras]`), `_paintCharExtras`, `_toggleExtraChar`.
  - `_onPickCardClick`/`_handlePickCard` — selection + child-drill (inline `data-children-depth` levels), ancestor-ID tracking into `{name}Ancestors` hidden inputs; a user style pick becomes the scene's style (`SB.setSceneStyle`); changing the style re-renders the other pickers to re-gate.
  - `_renderPickerFor(name, type, prevSelectedId)` — scene-roster-filtered picker (empty state when a scene has no roster), root-entity detection, search + show-more, auto-select (scene style → previous → first, never arch-incompatible).
  - Scene label change (300ms debounce) refreshes all pickers; import buttons open `SB._showSceneImportDialog`; project CRUD wired.
- **`SB._polRotations`** — array of polaroid tilt angles for the card fan.
- **`SB.renderStoryboardPreview()`** — builds `#generationPanel`: a "+ New shot" card (opens `SB.compositionBuilder.open()`), then polaroid cards per shot with entity chips, render-mode badge, thumbnail (best image, active-job pulse + `%` overlay + cancel, or preview/placeholder, or a `+` create button), dialogue preview, scene headers. Interleaves **arrows** between cards (transition-video buttons `SB._showTransitionDetail`) and **SVI group wrappers** (frame-count connectors, group-video playback modals). Wires: new-shot card, create buttons (`SB.generateShotImage`), thumbnail click (`SB._showShotDetail`), arrow video buttons, cancel buttons (`SB.jobs.cancel`), delete buttons, Wan SVI mode button (`SB._toggleWanSviMode`), completed-group video modal, and **drag-and-drop reordering** of shot cards.
- **`SB._showSceneImportDialog(sceneLabel, type, callback)`** — modal to pick which library entities belong to a scene roster (checkboxes with thumbnails, search, select-all). On confirm writes `SB.saveSceneRosters` (roster shape `{styles:[], characters:[], locations:[], actions:[]}` per scene label) and calls back to refresh pickers.

Dependencies: `SB.loadProjects`/`getActiveProjectId`/`setActiveProjectId`/`createProject`/`renameProject`/`deleteProject`, `SB.getSceneLabels`/`getSceneRoster`/`getSceneStyle`/`setSceneStyle`/`loadSceneRosters`/`saveSceneRosters`, `SB.loadEntities`, `SB.assets.query`, `SB.entityReadyForArch`/`styleArch`/`ARCH_LABELS`, `SB.shotCharacterIds`, `SB._bestImage`, `SB.jobs.getForShot`/`cancel`, `SB.generateShotImage`, `SB._showShotDetail`, `SB._showTransitionDetail`, `SB._toggleWanSviMode`, `SB._wanSvi`, `SB.compositionBuilder`, `SB.saveStoryboardShots`, `SB.handleStoryboardSubmit`, `SB.exportRenpy`, `SB.resolveImageUrl`/`resolveThumbUrl`/`resolveVideoUrl`, `SB.icon`/`craftIcon`, `SB.escapeHtml`.

---

## entity-panels.js
**Path:** `G:\StoryBoard\frontend\src\ui\entity-panels.js`
**Purpose:** The entity editor (left) and entity preview (right) panels, including the **per-arch tabbed render-profile editor** (the entity/arch-profile model's editing UI) and the character-ref 3-tab shell.

### Entity / arch-profile model
- **Styles** keep a flat single-model form: `desc1`/`desc2`/`imageLoras` + `modelArch` (illustrious/flux/anima/z-image/krea2) + `checkpoint`.
- **Non-style entities** (characters/locations/actions) use **arch-neutral `canonical` traits** (drives drafting) + a **per-arch `profiles[]`** array. Each profile: `{arch, label, desc1 (image prompt in that dialect), desc2 (video/motion), imageLoras:[{path,strength,trigger}], negativeAdd, default}`.
- Both entity kinds keep WAN LoRAs (`wanLoras[]` — high/low-noise pairs).

Public `SB.*`:

- **`SB._profileArchOptions(existingArchs)`** → archs from `ARCH_LABELS` not yet covered.
- **`SB._profileLoraRowHtml(l)`** / **`SB._profilePanelHtml(p, idx, active)`** — markup for a profile's LoRA row and its panel (desc1 + "Draft from canonical" button, desc2, image LoRAs, negativeAdd, set-default/remove).
- **`SB._mountProfileEditor(form, entity)`** — mounts the tabbed editor into `#profileEditorMount`. Renders all panels (only active visible so edits to inactive tabs survive a switch); wires tab switching, add-arch, add/remove LoRA, draft-desc1, set-default, remove-profile. Migrates a legacy flat entity into a single default profile if none exist.
- **`SB._collectProfilesFromForm(form)`** → normalized profiles (`SB.normalizeProfiles`) from the DOM panels.
- **`SB._draftDescFromCanonical(form, panel, btn)`** (async) — drafts a profile's `desc1` from the entity's Canonical traits, in the active tab's arch dialect, via `POST /api/draft_prompt` (uses `ARCH_DRAFT_PROMPTS[arch]` system prompt + ollama settings).
- **`SB.renderEntityEditor(type, title, subtitle)`** — builds `#controlPanel`: entity card strip, import/export/LoRA-import buttons, the form (identity name/tag, style-only modelArch + checkpoint rows, childTags, notes, prompt groups — flat for styles / canonical+profile editor for others, collapsible WAN LoRA group, save/clone/delete). Wires: submit (`handleEntityFormSubmit`), collapse toggles, clone (deep-copies with fresh id + fresh profile uids, drops media), image/WAN LoRA add/wire, delete, import/export/LoRA-import dialogs, entity pick-card clicks (`_handleEntityPickCard` — inline child drill with nav-path tracking + preview refresh via `_updateEntityForm`/`renderEntityPreview`, NO full editor re-render to avoid listener leaks), nav-path restore, card search, show-more.
- **`SB.renderEntityPreview(type, title)`** — builds `#generationPanel`: mini-preview visibility management (shows floating overlay when a DIFFERENT entity/type is generating), the **step section** (quick-generate button, orientation cycle button, regenerate, live inline preview when generating, or step-1 image grid), the **char-ref 3-tab shell** (characters only: Showcase/Ref Sheet/Training into `#charRefContent`), name/tag/notes, the BW mapping preview snippet, and the gallery. Wires: quick-gen (`SB.generateQuickImageForEntity`), orientation cycle (`SB._quickGenOrientation`), step chain buttons (`SB.generateEntityStepChain`), regenerate, gallery (`SB.renderEntityGallery`), char-ref tab switching + content render (`SB._renderCharRefSheetView` / `SB._renderTrainingInline` / `SB.showcaseUI.renderInto`), training-data button for non-characters.

Dependencies: `SB.ARCH_LABELS`/`ARCH_DRAFT_PROMPTS`/`DEFAULT_ARCH`, `SB.makeArchProfile`/`normalizeProfiles`/`_profileUid`, `SB.loadEntities`/`saveEntities`/`addEntity`/`deleteEntity`, `SB.state.activeEntity`, `SB.buildEntityCardStrip`, `SB.assets.query`, `SB.resolveImageUrl`/`resolveThumbUrl`, `SB.entityKey`/`lastStepOutputs`/`lastStepSelected`, `SB._activeEntityGen`/`_charRefMode`/`_charRefLastEntityId`/`_quickGenOrientation`/`_orientGlyph`, `SB.generateQuickImageForEntity`/`generateEntityStepChain`, `SB.showcaseUI`, `SB._renderCharRefSheetView`/`_renderTrainingInline`/`_showTrainingDataPanel`, `SB.buildWildcardPreviewSnippet`, `SB.addImageLoraRow`/`addWanLoraRow`/`wireLoraRow`/`_wanLoraStrengthVal`, `SB._showImportDialog`/`_showExportDialog`/`_showLoraImportDialog`, `SB._entityNavPath`/`_entityParentId`/`_countChildren`/`_updateEntityForm`/`_refreshEntityCardThumbs`, `SB.db`, `SB.renderNav`.

---

## panels.js
**Path:** `G:\StoryBoard\frontend\src\ui\panels.js`
**Purpose:** Shared entity-panel helpers — titles/subtitles, the entity card strip, the hierarchy-navigation state, and the lightweight (no full re-render) form update.

Public `SB.*`:

- **`SB.getEditorTitleForType(type)`** / **`SB.getEditorSubtitleForType(type)`** / **`SB.getPreviewTitleForType(type)`** — display strings per entity type.
- **`SB.buildEntityCardStrip(type, entities, activeEntity)`** → HTML for the root-level entity card strip: "Add new" card first, then alphabetically-sorted root entities (those not referenced as a child by any other), each with thumbnail + child-count badge, active-highlighting (direct match or root ancestor of the drilled-into child), plus search/show-more when > thresholds, and a `pick-children-container`.
- **`SB._entityNavPath`** — per-type array of parent IDs the user drilled through. **`SB._entityParentId`** — a defined-property compat proxy: getter returns the deepest parent (last in the nav path); setter resets the path to a single value.
- **`SB._getChildEntities(type, parentId)`** — root = entities not referenced as children by anyone; else the parent's `childTags` entities.
- **`SB._countChildren(type, entityId)`** — number of `childTags`.
- **`SB._getEntityBreadcrumb(type)`** — breadcrumb (from the nav path) of `{id, name, tag}`.
- **`SB._updateEntityForm(type, entityId)`** — lightweight form field/LoRA-row/profile-editor update (NO full re-render). Handles flat style fields vs profile-based non-styles; rebuilds image + WAN LoRA rows; re-mounts the profile editor.
- **`SB._refreshEntityCardThumbs(type)`** — updates pick-card thumbnails after a generation without rebuilding the panel DOM.

Dependencies: `SB.icon`, `SB.assets.query`, `SB.resolveThumbUrl`, `SB.loadEntities`, `SB.escapeHtml`, `SB._mountProfileEditor`, `SB._wanLoraStrengthVal`, `SB.$`.

---

## entity-tools.js
**Path:** `G:\StoryBoard\frontend\src\ui\entity-tools.js`
**Purpose:** Character A-Pose generation, reference sheets, and the merged inline "Ref Sheet / Character Views" per-cell sheet system (generate/redo/assign/bg-remove per view), with resumable sessions.

Public `SB.*` (all character-workflow tools; use `/api/edit/instruct`, `/api/edit/camera`, `/api/edit/remove-bg`):

- **`SB._generateAPose(entity, buttonEl)`** (async) — gathers image+edit assets newest-first; single source runs directly, else shows `SB._showAPoseSourcePicker`.
- **`SB._showAPoseSourcePicker(entity, assetList, buttonEl)`** — grid picker of source images.
- **`SB._runAPoseGeneration(entity, sourceImageUrl, buttonEl)`** (async) — POSTs `/api/edit/instruct` with the A-Pose prompt (entity override → settings default → `"<sks> front view eye-level shot full body shot"`). On complete saves onto `entity.media.aposes` (+ `activeAPoseIdx`), registers a `type:"apose"` asset (`parentUrl` = source, `renderMode:"sprite"`), refreshes the inline ref view.
- **`SB._refSheetViews`** — the 6 ref-sheet view defs (front/left/back/right/three_qtr/above) with prompts. Front = the A-Pose, never re-generated.
- **`SB._generateRefSheet(entity, buttonEl)`** — pose-picker dialog (front locked to A-Pose).
- **`SB._runRefSheetGeneration(entity, selectedKeys, buttonEl)`** (async) — sequentially generates the selected views via `/api/edit/camera` (each conditioned on the A-Pose + the original reference for likeness), persists views on `entity.media.refViews` (keyed by view-def key), composites via `SB._compositeRefSheet`, saves `media.refSheetUrl`. Uses a **resumable session record** (`SB._saveRefSheetRecord`) so a refresh mid-generation isn't lost.
- **`SB._compositeRefSheet(viewUrls, characterName)`** (async) — dynamic-grid PNG composite (cols by count, title bar, per-view labels).
- **`SB._sheetSpec(kind)`** — descriptor unifying the two sheet workflows (`"refsheet"` vs `"charviews"`): `defs`, `source`, `redoable`, `recomposite`. Ref Sheet + Multiview are two views of ONE merged sheet.
- **`SB._sheetUrlField`/`_keyCompositeKind`** — which composite field a key feeds.
- **`SB._buildSheetCells(entity, kind)`** — pure ordered cell list for the inline sheet view (each cell: `key, label, url, urlNoBg, generatable, isFront, isSource, isApose, prompt`). Unit tested (note: memory records a "pre-existing buildSheetCells test failure").
- **`SB._charRefMode`** — panel display mode (`null` = default A-Pose view; `"refsheet"`|`"charviews"` = inline sheet view).
- **`SB._cellGenState` / `SB._cellGenKey` / `SB._cellBgVariant`** — in-flight per-cell generation state (kept OUT of the DOM so a panel re-render restores live progress/preview) and which bg-variant a cell shows.
- **`SB._setSheetSource` / `_recompositeActiveSheet` / `_pickSheetSource` / `_switchSheet` / `_openCharRefSheet`** — source management + sheet switching + open.
- **`SB._bookImageList(book)`** — flattens a gallery book (base → step2/3 → edits) into a pickable list.
- **`SB._assignViewImage(entityId, kind, key, url)`** (async) — drops an existing image URL directly into a sheet cell (no new gallery entry) and recomposites.
- **`SB._openCellImagePicker(images, titleLabel, onPick, onClose)`** — small image-picker modal.
- **`SB._renderCharRefSheetView(panel, entity, kind)`** — the inline per-cell grid: each cell is an image (+ Redo/BG-toggle/set-image), a "+ Generate" button, or read-only; header with source thumb, sheet nav (multiple sheets), Showcase/Source/New buttons, "Generate all missing", Download. `generateCell`/`genCellNoBg` drive per-cell generation with live overlays; drag-a-gallery-book or set-image assigns frames; cell images open a lightbox.
- **`SB._refSheetSourceRefs` / `_regenerateSingleView` / `_recompositeRefSheet` / `_recompositeCharViews` / `_storeViewResult` / `_redoSheetView`** — the single-view redo path (POST `/api/edit/camera`, store, recomposite). `_redoSheetView` persists a resume record (`bw_viewjob_<promptId>`).
- **`SB._viewJobKey` / `_resumeViewJobs`** — post-refresh re-attach to in-flight per-cell view jobs.
- **`SB._refreshSheetStrips`** — update inline sheet thumbnails after a redo.
- **Resumable ref-sheet sessions**: `SB._refSheetRecordKey`/`_saveRefSheetRecord`/`_clearRefSheetRecord`/`_resumeRefSheets`/`_resumeOneRefSheet`/`_resolveRefSheetView`/`_finishResumedRefSheet` — persist (`bw_refsheet_<entityId>`), poll ComfyUI history or re-track the WS, composite + save. 30-minute cutoff.
- **`SB._refSheetStripHtml` / `_charViewsStripHtml`** — inline saved-sheet strips (click to expand).
- **`SB._showRefSheetModal(entity, kind)`** — modal showing the composite sheet + each individual view with Redo controls + download.
- **`SB._showRefViewLightbox(url, label, baseName)`** — full-size single-view lightbox.
- **`SB._setActiveApose(entityId, idx)`** — persist the active A-Pose index.

Dependencies: `SB.assets` (query/add/getByUrl/queryAsBooks), `SB.loadEntities`/`saveEntities`, `SB._ensureEntityMedia`/`_ensureActiveSheet`/`_activeSheet`/`_addSheet`/`_sheetCollKey`, `SB._activeAPoseUrl`, `SB._charViewDefs`/`_compositeCharacterViews`, `SB.jobs`, `SB.comfyWs`/`comfyClientId`, `SB._extractEditUrl`, `SB.db`, `SB.getApiBaseUrl`/`getComfyUrl`/`comfyHeaders`, `SB._randomSeed`, `SB._startGenTracking`/`_endGenTracking`, `SB._updateMiniPreview*`, `SB.showcaseUI`, `SB.icon`/`craftIcon`, `SB.resolveImageUrl`/`resolveThumbUrl`, `SB.escapeHtml`, `SB.toast`, `SB.renderEntityGallery`/`renderEntityPreview`.

---

## character-views.js
**Path:** `G:\StoryBoard\frontend\src\ui\character-views.js`
**Purpose:** Generate a 3-view set (face front, face side, full-body 3/4) from a selected reference image and composite it (+ the reference) into a fixed 1024×1536 four-quadrant sheet. Uses the same `/api/edit/camera` Qwen camera-edit endpoint as the ref-sheet flow.

Public `SB.*` / constants:

- **`SB._charViewDefs`** — the 3 view defs (`face_front`, `face_side`, `full_body`) with camera prompts and target width/height (faces `880×1056`=5:6, full body `640×1536`=5:12; ~1MP, /16-clean).
- **Composite geometry constants**: `SB._CV_W=1024`, `SB._CV_H=1536`, `SB._CV_TOP_H=614`, `SB._CV_BOT_H=922`, `SB._CV_TOP_SPLIT=512`, `SB._CV_BOT_SPLIT=640` (the two rows use different vertical dividers; reference cell wider than full-body cell).
- **`SB._generateCharacterViews(entity, buttonEl)`** — gathers image+edit+apose sources newest-first; single runs directly, else `SB._showCharViewsSourcePicker`.
- **`SB._showCharViewsSourcePicker(entity, assetList, buttonEl, onConfirm)`** — reference-image grid picker. With `onConfirm` it's a pure "select reference" (new per-cell sheet flow); without it kicks off the legacy one-shot "generate all views".
- **`SB._runCharacterViewsGeneration(entity, sourceUrl, buttonEl)`** (async) — sequentially generates the three views (POST `/api/edit/camera` with per-view width/height + seed), persists each on `entity.media.refViews` (`kind:"charviews"`), registers each as a `type:"edit"` derivative asset (`parentUrl` = source), then composites via `SB._compositeCharacterViews` and saves `media.charViewsSheetUrl` + `charViewsSourceUrl`.
- **`SB._compositeCharacterViews(sourceUrl, results, characterName)`** (async) → the 1024×1536 four-quadrant PNG data URL (cover-fit `drawCover`; TL face front, TR face side, BL reference, BR full body).

Dependencies: `SB.assets.query`/`getByUrl`/`add`, `SB.loadEntities`/`saveEntities`, `SB._ensureEntityMedia`, `SB.jobs`, `SB.getApiBaseUrl`/`getComfyUrl`/`comfyHeaders`, `SB._randomSeed`, `SB._startGenTracking`/`_endGenTracking`, `SB._activeEntityGen`, `SB._updateMiniPreview*`, `SB.resolveImageUrl`/`resolveThumbUrl`, `SB.icon`, `SB.escapeHtml`, `SB.toast`, `SB.renderEntityGallery`.

---

## quick-gen.js
**Path:** `G:\StoryBoard\frontend\src\ui\quick-gen.js`
**Purpose:** Quick-image entity generation with inline live preview, the sequential step-chain generator (1→2→3), and the floating mini-preview overlay (drag/resize/click-to-navigate) that keeps generation visible across navigation.

Public `SB.*`:

- **`SB._activeEntityGen`** — the single-slot tracking object `{type, entityId, jobId, percent, previewUrl, label?, source?, shotIdx?}` for the currently-generating entity/shot.
- **`SB._quickGenOrientation`** (default `"portrait"`) / **`SB._orientGlyph(o)`** — quick-gen orientation state + glyph (▭/▢/▯).
- **`SB._buildQuickParams(type, entity)`** — thin wrapper over `SB._buildGenParams` with the current orientation.
- **`SB.generateQuickImageForEntity(type, entityId, buttonEl)`** (async) — builds params, POSTs `/api/queue` (`image_first`), tracks via `SB.jobs.start` painting the inline preview + mini-preview (progress/preview callbacks), on complete stores outputs in `SB.lastStepOutputs[entityKey]["1"]`, `SB._lastEntityGenParams`/`_lastEntityGenMeta` (for step chaining), adds to `SB.assets`, refreshes the entity panel (clears `_activeEntityGen` BEFORE refresh so the result draws instead of the frozen preview).
- **Inline live preview** (renders inside `.step-result`): `SB._showInlinePreview(show)` (builds header + progress bar + preview img + cancel; revokes blob URLs on hide), `SB._updateInlineProgress(pct)`, `SB._updateInlinePreviewImage(objectUrl)`, `SB._updateInlineLabel(text)`.
- **`SB.generateEntityStepChain(type, entityId, targetStep, buttonEl, rerun)`** (async) — runs steps up to `targetStep` sequentially. Generates step 1 if missing (fresh seed on `rerun`), then delegates steps 2/3 to `SB._runRefinement`. Persists outputs + params + step2 prompt id per entity key; saves each output to `SB.assets`.
- **Floating mini-preview overlay**: `SB._showMiniPreview()` (builds `#miniPreviewOverlay` — draggable/resizable, width persisted to `bw_mini_preview_w`; skipped if the shot-detail overlay is open), `SB._hideMiniPreview()`, `SB._miniPreviewNavigate()` (click → return to the right context: shot detail, or the entity panel restoring the char-ref view — uses a persisted `returnTo` descriptor that survives refresh), `SB._completeMiniPreview()` (done badge + dismiss), `SB._updateMiniPreviewProgress(pct, labelText)`, `SB._miniPreviewAnimator` + `SB._updateMiniPreviewImage(objectUrl, useAnimator)` (image replace vs looping video-frame animator via `SB.PreviewAnimator`, fps 12).
- **Gen tracking**: `SB._startGenTracking(label, opts)` (destroys the previous animator, sets `_activeEntityGen`), `SB._endGenTracking()` (preserves `_lastGenNav` for the done-overlay click, clears state, completes mini-preview), `SB._cancelActiveGeneration()` (cancels the tracked job or all active jobs, falls back to `SB.interruptGeneration`).

Dependencies: `SB._buildGenParams`, `SB.jobs`, `SB.assets`, `SB.loadEntities`, `SB.entityKey`, `SB.lastStepOutputs`/`lastStepSelected`/`_lastEntityGenParams`/`_lastEntityGenMeta`, `SB._runRefinement`, `SB._randomSeed`, `SB.getComfyUrl`/`getApiBaseUrl`/`comfyHeaders`, `SB.setActiveFeature`, `SB._showShotDetail`, `SB.showcaseUI`, `SB._showcaseSession`, `SB._refreshEntityCardThumbs`/`renderEntityPreview`, `SB.PreviewAnimator`, `SB.db`, `SB.icon`, `SB.escapeHtml`, `SB.interruptGeneration`.

---

## gallery.js
**Path:** `G:\StoryBoard\frontend\src\ui\gallery.js`
**Purpose:** ComfyUI URL/thumb proxy helpers + the per-entity gallery (books, filters, step badges).

Public `SB.*`:

- **`SB.resolveImageUrl(url)`** — proxies `/view...` ComfyUI URLs through `{apiBase}/api/comfyui/view...` (CORS). Passes other URLs through.
- **`SB.resolveThumbUrl(url)`** — low-res thumbnail via `{apiBase}/api/comfyui/thumb?filename=...` (~200px, cached).
- **`SB._galleryFilter`** (`"all"|"styles"|"characters"|"locations"|"actions"`) / **`SB._galleryStepFilter`** (`"all"|"1"|"2"|"3"`) — gallery filter state.
- **`SB.renderEntityGallery(type, entityId)`** — reads `SB.assets.queryAsBooks(entityId)` (grouped books), applies an ancestor-context filter (nav path via `meta._resolvedChains`), entity-type filter, and step filter; renders a filter bar (type buttons + step buttons with counts), a thumb grid (step badge = highest available step, book badge = edit+video count). Clicking a thumb opens `SB._showImageDetail`; thumbs are draggable (carry `application/x-sb-book`) onto ref-sheet/character-views cells.

Dependencies: `SB.getApiBaseUrl`, `SB.assets.queryAsBooks`, `SB._entityNavPath`, `SB.state.activeEntity`, `SB._showImageDetail`.

---

## gen-progress.js
**Path:** `G:\StoryBoard\frontend\src\ui\gen-progress.js`
**Purpose:** The central, DOM-free projection of job progress onto the UI (`SB.genProgress` IIFE). Fixes the "job tracker loses track of progress" bug: instead of closure-captured DOM elements (destroyed by innerHTML rebuilds on navigation), it subscribes ONCE to global job events and resolves target elements AT EVENT TIME. Loaded after jobs.js.

Design: all job state (percent/status/previewUrl) lives on the job object in `SB.jobs`. Flows that still pass their own `onProgress`/`onPreview` are "self-managed" and skipped here (via `_selfManaged`, checks `job._cbs`) to avoid double-painting — enables incremental migration.

Internal painters (resolve live elements each event):
- `_liveThumb(idx)` / `_isTrackedGen(job)` / `_isVideoType(type)`.
- `_paintShotProgress`/`_paintShotPreview`/`_paintShotDone` — paint the shot card thumbnail (`.card-pol-img`) percentage overlay / preview `<img>` / pulse animation, without destroying the `<img>`.
- `_paintMiniProgress`/`_paintMiniPreview` — update `SB._activeEntityGen` + the mini-preview (skips showcase-owned jobs `meta._showcase`).

Public (returned):
- **`SB.genProgress.syncMini(featureId)`** — called on every feature switch; drops stale tracking, rebuilds `SB._activeEntityGen` from the newest active job (`SB.jobs.rebuildGenFromJob`) when tracking was lost but jobs still run, and shows the floating overlay outside entity panels.
- Exposed for tests: `_paintShotProgress`, `_paintShotPreview`, `_paintShotDone`, `_isVideoType`.

`_wire()` subscribes to `SB.jobs.on("progress"|"preview"|"complete"|"error"|"cancel")` once at load (wrapped in try/catch so paint errors never break the job pipeline).

Dependencies: `SB.jobs` (on/getById/isInProgress/getActive/rebuildGenFromJob), `SB._activeEntityGen`, `SB._updateMiniPreviewProgress`/`_updateMiniPreviewImage`/`_completeMiniPreview`/`_showMiniPreview`.

---

## image-detail.js
**Path:** `G:\StoryBoard\frontend\src\ui\image-detail.js`
**Purpose:** The gallery image detail viewer modal (step-card fan, prev/next carousel, refine/upscale/Workshop, "Add to Storyboard", edits/videos/scene-usage strips) + the gallery-item refine path + a generic media lightbox.

Public `SB.*`:

- **`SB._showImageDetail(item, galleryItems, currentIdx)`** — builds `#imageDetailOverlay`: left/right looping gallery previews, a center step-card fan (Base/Refine/Upscale — active in front, neighbours peeking), a refine bar (Refine→Step 2 / Upscale→Step 3 / Re-run, gated + Workshop), inline preview area, compact metadata line (entity tags + seed), an "Add to Storyboard" bar (project select → builds a `shot` with a `media` map from `item.steps`, writes `bw_shots_<pid>`, opens the shot detail if the active project), edits/videos bundle strips (→ `SB._showMediaLightbox`), and a scene-usage section (`SB.findScenesForGalleryItem`). Keyboard: Escape / Left / Right (looping).
- **`SB._refineImage(item, galleryItems, currentIdx, overlay, targetStep, rerun)`** (async) — tracks the gen (`SB._activeEntityGen` from the item's meta), drives `SB._runRefinement` (auto-advances to the next needed step; on `rerun` rolls a fresh seed and drops the cached step + higher), persists `item.steps` + `SB.assets.persistSteps(item)`, re-opens the viewer at the finished step.
- **`SB._showMediaLightbox(opts)`** — full-screen image/video lightbox with prev/next (arrows + keyboard), auto-detects video by extension, caption + counter. `opts`: `type, url, label, items, currentIdx, resolveUrl(item), getLabel(item)`.

Dependencies: `SB.resolveImageUrl`/`resolveThumbUrl`/`resolveVideoUrl`, `SB.escapeHtml`, `SB._activeEntityGen`/`_showMiniPreview`/`_completeMiniPreview`, `SB._runRefinement`, `SB.assets.persistSteps`, `SB.loadProjects`/`getActiveProjectId`, `SB.db`, `SB.state.storyboardShots`, `SB.renderStoryboardPreview`/`setActiveFeature`/`_showShotDetail`, `SB.findScenesForGalleryItem`, `SB.workshop`, `SB.craftIcon`.

---

## mappings.js
**Path:** `G:\StoryBoard\frontend\src\ui\mappings.js`
**Purpose:** The wildcard-mapping builders for the (now-retired) BranchingWildcard nodes, the direct-path prompt vocabulary, entity-path resolution (hierarchy), the mapping preview snippet, and the **arch-aware resolution** used everywhere (`resolveLibsForArch`, gating, checkpoint/orientation resolution).

Public `SB.*`:

- **`SB.BASE_QUALITY_PROMPT`** = `"2d"`. **`SB.COMP_PROMPTS`** / **`SB.ANGLE_PROMPTS`** — descriptor tables for composition/angle tags. **`SB.compAnglePrompt(tag, table)`** — descriptor text (falls back to the raw tag, so user-defined comp/angle tags still contribute — the BW mapping silently dropped those).
- **`SB.buildBranchingWildcardMapping(libs)`** / **`SB.buildActionsMapping(libs)`** / **`SB.buildImageLoraMapping(libs)`** / **`SB.buildWanLoraMapping(libs, noise)`** / **`SB.buildCombinedMapping(libs)`** — legacy BW mapping-string builders (Styles→Comp→Angles→Chars→Actions→Locations tree; entities with `childTags` create sub-trees). WAN LoRAs are high/low pairs; `noise` selects the side (default `"high"`). Node references in the preview: high = node 2313, low = node 2314. (BW retired 2026-07-04, but these builders remain for the preview snippet + any legacy path.)
- **`SB._getEntityAncestorChain(type, entityTag, ancestorIds)`** — walks up the parent chain; uses explicit ancestor IDs from the picker when provided, else an ambiguous first-parent scan.
- **`SB._resolveEntityPath(type, entity, ancestorIds)`** → `{chain:[entity...], tags:[...]}`. Prepends ancestors (root first) and random-walks DOWN through `childTags` to a leaf. THE path resolver used by `_buildGenParams`.
- **`SB.getFullDesc(type, entity, descField)`** — inherited description walking up the parent chain (accumulates root→leaf).
- **`SB.buildWildcardPreviewSnippet(entity, type)`** — the read-only mapping/LoRA preview shown in the entity panel (branching path, per-entity mapping lines, combined prompt, image + high/low WAN LoRA lines, resulting runtime stacks).
- **Arch-aware resolution**:
  - **`SB.resolveEntityForArch(entity, arch)`** → `{arch, profile, ready, promptSource, desc1, desc2, imageLoras, negativeAdd, lorasDropped}`. **Image LoRAs are HARD** (only the matching-arch profile's LoRAs are used; mismatched-arch LoRAs excluded — they can't load). **Prompt is SOFT** (profile → canonical → default profile → legacy flat fields; records `promptSource`).
  - **`SB.resolveLibsForArch(libs, arch)`** → `{libs, arch, warnings}` — resolves every entity in a bundle to its arch-effective view (shallow clones with resolved desc1/desc2/imageLoras/negativeAdd; ids/tags/childTags preserved). Warnings list entities with no matching-arch profile.
  - **`SB.formatArchWarnings(warnings, arch)`** — human-readable readiness summary.
  - **`SB.styleArch(style)`** → `style.modelArch` or `SB.DEFAULT_ARCH`. **`SB.entityCompatibleWithStyle`** / **`SB.filterEntitiesForArch(list, arch)`**.
  - **`SB.resolveCheckpoint(style, arch, settings)`** — order: style's own checkpoint → arch's per-arch settings checkpoint → (illustrious only) legacy global `imgCheckpoint` → `null` (let the per-arch workflow's loader default stand; sending an SDXL name would break e.g. the Z-Image UNETLoader).
  - **`SB.applyOrientation(width, height, orientation)`** — computes output dims preserving the pixel budget (≈MP), snapping sides to the /64 grid; square derives a true 1:1 at the same area.
  - **`SB.quickGenArchCandidates(targetEntity, targetType)`** — arch candidates for a random quick-gen pick (a non-style target offers every arch it has a profile for; a style offers only its own arch).

Dependencies: `SB.loadEntities`, `SB.escapeHtml`, `SB._entityNavPath`, `SB.DEFAULT_ARCH`, `SB.ARCH_LABELS`, `SB.archSetting`, `SB.entityReadyForArch`, `SB.entityProfileArchs`.

---

## icons.js
**Path:** `G:\StoryBoard\frontend\src\ui\icons.js`
**Purpose:** Inline SVG icon library — two coexisting systems.

Public `SB.*`:

- **`SB.craftIcon(name, size=18)`** — the new authoritative 20×20 craft-style icons (stroke-width 1.4, hand-drawn feel). Keys in `SB._craftPaths` (film, person, palette, pin, bolt, gear, sparkle, search, trash, bubble, pencil, wand, brush, camera, video, link, export, select, check, wifi, noWifi, plus, close, back, prev, next, image, rocket, speaker, frame, layers, book, pose, mortar, copy, workflow). Unknown name → `?`.
- **`SB.icon(name, size=16)`** — the legacy 24×24 Lucide-style icons (stroke-width 2). Large `paths` table (film, palette, user, map-pin, zap, settings, plus, trash, x, check, save, download, database, upload, refresh-cw, edit, copy, eraser, play, video, image, camera, sparkles, wand, layers, grid, layout, move, message-square, smile, tag, bookmark, type, body, clapperboard, git-branch, shuffle, monitor, sliders, paintbrush, file-text, wifi, chevrons, arrows). Unknown name → `?`.
- **`SB.iconLabel(iconName, text, iconSize=14)`** — icon + text combo (`.icon-label` span).

No external dependencies.

---

## dom.js
**Path:** `G:\StoryBoard\frontend\src\ui\dom.js`
**Purpose:** Tiny shared DOM/utility helpers.

Public `SB.*`:

- **`SB.$(selector)`** = `document.querySelector`. **`SB.$$(selector)`** = `Array.from(document.querySelectorAll(...))`.
- **`SB.escapeHtml(str)`** — HTML-escapes `& < > " '` (returns `""` for null/undefined).

No dependencies.

---

## forms.js
**Path:** `G:\StoryBoard\frontend\src\ui\forms.js`
**Purpose:** LoRA-row management and the entity/storyboard form submit handlers.

Public `SB.*`:

- **`SB.addImageLoraRow(container, initial)`** — appends an image-LoRA row (path + strength) and wires it.
- **`SB.addWanLoraRow(container, initial)`** — appends a WAN LoRA row (high-noise path + strength, low-noise path + strength, lowmem checkbox). Legacy single path/strength entries migrate into the high side.
- **`SB._wanLoraStrengthVal(entry, side)`** — resolves a WAN LoRA's per-side strength for display (falls back to legacy shared `strength`, then `""` so the 1.0-default placeholder shows).
- **`SB.wireLoraRow(row, container)`** — wires the remove button (clears the last remaining row's inputs instead of removing it).
- **`SB.collectLorasFromForm(form)`** → `{imageLoras, wanLoras}`. Only styles use the flat top-level lists (non-style types keep LoRAs inside per-arch profiles, so the containers may be absent — guarded). Assigns generated ids; defaults blank strength to `1.0`.
- **`SB.handleEntityFormSubmit(event)`** — reads the entity form (identity, flat prompt/LoRAs for styles or `canonical` + collected `profiles` for others, WAN LoRAs, parentId, childTags CSV), requires name+tag, creates or updates the entity (preserving id/createdAt/gallery on update). Syncs flat↔default-profile (`SB._syncDefaultProfileFromFlat` for styles / `SB._syncFlatFromDefaultProfile` for others), saves, re-renders the editor (+ preview unless a generation is active for that entity, to avoid destroying the inline live preview), and `SB.renderNav`.
- **`SB.handleStoryboardSubmit(event)`** — reads the side-form storyboard fields (multi-character via the hidden `characterIds` CSV, primary = first; Ren'Py fields, render mode, orientation, ancestor CSVs), pushes a `shot`, saves, and resets the form while **preserving** the scene label + all entity selections + ancestor paths for the next shot.

Dependencies: `SB.escapeHtml`, `SB.wireLoraRow`, `SB._wanLoraStrengthVal`, `SB.loadEntities`/`saveEntities`, `SB._collectProfilesFromForm`, `SB._syncDefaultProfileFromFlat`/`_syncFlatFromDefaultProfile`, `SB.state.activeEntity`/`storyboardShots`, `SB.saveStoryboardShots`, `SB.renderEntityEditor`/`renderEntityPreview`/`renderStoryboardPreview`/`renderNav`, `SB.getEditorTitleForType`/`getEditorSubtitleForType`/`getPreviewTitleForType`, `SB._activeEntityGen`.

---

## Cross-cutting notes (state conventions, TODO/HACK)

- **Shot object shape** (created by `composition-builder._addShot`, `forms.handleStoryboardSubmit`, and `image-detail`): `id, label, styleId, characterId (primary), characterIds[], locationId, actionId, composition, depthMap, cannyMap, regions, controlStrength/Start/End, attentionCouple, detailPass/Parts/Denoise, notes, sceneLabel, speaker, dialogue, expression, renpyTransition, renderMode, orientation, characterAncestors/locationAncestors/actionAncestors`, plus runtime `media` (step map), `params` (with `_step1_prompt_id`, `_latent_prefix`), `_viewStep`, `_step2PromptId`, `_meta`, `_forceRandomSeed`, `_videoEngine`, `_videoKeywords`, `_generatedVideoPrompt`.
- **Media map** vs **legacy steps**: shots use `shot.media["1"|"2"|"3"] = {imageUrl, videoUrl, edits}`; gallery items use `.steps` + `.url`. `_bestImage` handles both.
- **Persistence keys** (IndexedDB via `SB.db`): `bw_shots_<pid>` (shots), `bw_mini_preview_w` (mini-preview width), `bw_refsheet_<entityId>` (resumable ref-sheet session), `bw_viewjob_<promptId>` (resumable per-cell view job), `bw_gallery_<type>` (legacy gallery). Composition draft via `SB.saveCompositionDraft` (`bw_compdraft_<pid>`).
- **Verbatim in-code notes worth flagging (no explicit TODO/FIXME/HACK tags found in these files, but load-bearing design comments):**
  - gen-helpers.js: *"desc2 is the VIDEO description and is deliberately excluded — the BW mapping joining it into the image text was a bug, not parity to keep."*
  - gen-helpers.js: AC on non-illustrious arches *"crashes inside ComfyUI's cond-mask resolution (get_mask_aabb: 'too many values to unpack'), so other arches fall back to masked prompting."*
  - shot-generate.js: *"Character LoRAs are applied GLOBALLY … the per-region masked-hook LoRA never took effect under Attention Couple, so identities were lost. No per-region loras here (they'd double-apply on top of the global stack)."*
  - composition-builder.js: node-collision awareness — control maps rendered at output size because *"ComfyUI resamples control maps to the latent anyway; 2× just bloated storage/upload."*
  - composition-builder.js draft: `_sanitizeDraft` strips `extracting` flags *"so a snapshot taken mid-extraction doesn't come back as a stuck spinner."*
  - entity-tools.js: `_buildSheetCells` is unit tested — memory records a **pre-existing buildSheetCells test failure** (from the custom-workflows work), unrelated to these UI files.
