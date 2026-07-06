# Frontend UI — Video, Editing, Workshop, Workflow-Binding, Settings

Detailed handover doc for the vanilla-JS SPA modules under `G:\StoryBoard\frontend\src\ui\`.
All modules attach to the global `window.SB`. They drive a FastAPI backend (`/api/*`)
which in turn talks to ComfyUI. Jobs are tracked through the shared `SB.jobs` system
(`SB.jobs.start(...)`, WS-driven `onProgress`/`onPreview`/`onComplete`/`onError`), gen
tracking through `SB._startGenTracking` / `SB._endGenTracking`, and a floating
mini-preview (`SB._updateMiniPreviewProgress` / `SB._updateMiniPreviewImage` /
`SB._showMiniPreview` / `SB._hideMiniPreview`). Settings are read via `SB.loadSettings()` /
`SB.getSetting(k)`; URLs via `SB.getComfyUrl()` / `SB.getApiBaseUrl()`; auth headers via
`SB.comfyHeaders()`.

One section per assigned file, in the requested order.

---

## 1. `G:\StoryBoard\frontend\src\ui\shot-wan-svi.js`

**Path:** `G:\StoryBoard\frontend\src\ui\shot-wan-svi.js`
**Purpose:** Storyboard-level drag-select Wan-SVI / LTX-chain video generation — select
consecutive shot cards on the storyboard board, each adjacent pair becomes a video segment
with its own prompt.

**Maturity:** COMPLETE but LEGACY / superseded. This is the OLD SVI model (board-level
drag-select + inline chain editor). The current SVI architecture (post-2026-06-30 refactor)
is the **filmstrip / segment-take-tree** living in `shot-video.js` (see §2). This file is
still wired (`SB._toggleWanSviMode` header button `#wanSviModeBtn`) and functional, but the
memory notes flag `variants`-style board selection as the older path. Treat as
maintenance-only.

### State
`SB._wanSvi` = `{ active, selectedIndices[], dragStart, dragging, engine }` — `engine` is
`"wan_svi"` or `"ltx_chain"`.

### Public `SB.*` functions
- **`SB._toggleWanSviMode()`** — toggles SVI selection mode. Clears selection, toggles
  `.board--svi-mode` + button `.active`, removes any `.wan-chain-editor`, disables normal
  card dragging (`draggable=false`, marks `data-was-draggable`) while active and binds/unbinds
  selection handlers via internal `_bindSviSelection` / `_unbindSviSelection`.

### Internal (module-scope, not on SB)
- `_bindSviSelection(board)` / `_unbindSviSelection(board)` — mousedown/mouseover/mouseup
  handlers on `.card-pol[data-shot-idx]`. Click starts drag-select; shift-click extends the
  range from the last selected index; only shots with `SB._bestImage(shot)` qualify.
- `_refreshSelectionUI(board)` — toggles `.card-pol--selected`.
- `_showChainEditor(board)` — re-renders storyboard, re-binds handlers, injects a
  `.wan-chain-editor` panel into `.svi-group-editor-slot` (or after board). Engine toggle
  `[WAN SVI | LTX Chain]`. Single-shot mode: first/last-frame toggle + one prompt textarea.
  Multi-shot: per-segment thumbs, frame sliders, per-segment prompt textareas (WAN) or one
  global prompt (LTX). Progress area + preview `<img>` + Generate button.
- `_getStoredSegmentPrompt(fromIdx,toIdx)` / `_saveSegmentPrompts(indices,panel)` — persist
  prompts on shot objects (`shot._wanSviPrompt`, `shot._wanSegmentPrompts[toIdx]`,
  `shot._ltxChainPrompt`) via `SB.saveStoryboardShots`.
- `_startWanSviGeneration(panel,board)` — POSTs each segment sequentially to
  `/api/video/wan-svi-chain` (segment N waits for N-1 so SaveLatent/LoadLatent chaining works),
  reuses `uploaded_filenames` after segment 0, uses `SB.PreviewAnimator`, tracks via
  `SB.jobs.start({type:"wan_svi"})`, saves `shot.wanSviVideoUrl` + `wanSviSegmentVideos`,
  registers with `SB.assets.addVideo`.
- `_startLtxChainGeneration(panel,board)` — POSTs once to `/api/video/ltx-chain` with a
  global prompt + per-segment `segment_lengths`; saves `shot.ltxChainVideoUrl`.
- `_restoreWanSviChainJob(panel)` — restores progress UI from an active `wan_svi` job on
  page refresh.

### Magic numbers
Default frames: WAN 33, LTX 73; single-shot fallback 33 / 81. Slider bounds: WAN
min 9 / max 81 / step 8; LTX min 25 / max 300 / step 1. LTX defaults width 1280 / height 720
/ frame_rate 24. Preview animator fps 12. Seeds default `-1`.

### Settings consumed
`wanSeed, wanMegapixels, wanLength, wanHighSteps, wanLowSteps, wanCfg, wanMotionLatentCount,
wanSlotsToCut, wanFrameRate, wanCrf, wanHighNoiseUnet, wanLowNoiseUnet`;
`ltxSeed, ltxWidth, ltxHeight, ltxFrameRate, ltxCfg, ltxUnetName, ltxSigmas, ltxLora1Name/
Strength, ltxLora2Name/Strength`.

No TODO/FIXME/HACK comments.

---

## 2. `G:\StoryBoard\frontend\src\ui\shot-video.js`  (2217 lines)

**Path:** `G:\StoryBoard\frontend\src\ui\shot-video.js`
**Purpose:** The workhorse of video: preview animation, Ollama LTX/WAN prompt generation,
single-shot LTX video, transition video, and the CURRENT **SVI extend filmstrip /
segment-take-tree** model with page-refresh resume.

**Maturity:** COMPLETE and actively maintained. This file embodies the 2026-06-30 SVI refactor
plus the end-frame/anchor/system-prompt work (per memory notes `storyboard-svi-extend-ui`,
`storyboard-svi-endframe`). The filmstrip is the sole WAN video view.

### 2.1 PreviewAnimator (shared class)
**`SB.PreviewAnimator(imgEl, {fps, burstGapMs})`** — collects streamed preview frames (blob
URLs) and loops them client-side. No frame cap; memory bounded per-burst: a gap > `burstGapMs`
(default 250 ms) marks a new sampler step and clears the previous burst. **Intentionally does
NOT revoke blob URLs** (shared by inline panel + mini-preview; leaked until reload — commented
verbatim). Methods: `addFrame(url)`, `_startLoop()`, `stop()`, `destroy()`, `frameCount()`,
`_clearFrames()`. Default fps 12.

### 2.2 Prompt / video helpers
- **`SB.resolveVideoUrl(url)`** — proxies `/view*` URLs through `<api>/api/comfyui/view...`
  to dodge CORS. Fallback api base `http://127.0.0.1:9000`.
- **`SB._buildVideoKeywords(shot)`** — newline-joined `Style/Character/Action/Location` lines
  using entity `desc2` (motion) then `desc1` fallback; input to Ollama.
- **`SB._buildVideoPrompt(shot)`** — flat comma-joined version for transition video (no LLM).
- **`SB._generateVideoPrompt(shotIdx, overlay, opts)`** — async. POSTs `/api/video/prompt`
  (image + keywords + system_prompt + Ollama params + resize dims), tracks a `video_prompt`
  job, extracts text and writes to `shot[storePromptKey]` / `shot[keywordsStoreKey]`.
  `opts` heavily parameterized so WAN/segment enhance reuse it; `opts.systemPrompt`,
  `opts.imageUrl` (vision ref), `opts.onResult`, and null store-keys let per-segment enhance
  opt out of persisting shot-level fields. Default resize 1080×1920, temperature 0.8.
- **`SB._extractPromptText(histData, promptId, outputNode)`** — reads ShowText|pysssss `text`
  array (default node "9").
- **`SB._videoDimsFromImage(imgUrl, targetW, targetH)`** — loads image, fits its aspect ratio
  inside the configured box (respecting hardware resolution cap regardless of orientation),
  snaps to multiples of 32 (video VAE requirement). Defaults 1080×1920.

### 2.3 Single-shot + transition
- **`SB._generateShotVideo(shotIdx, overlay, promptText)`** — async. LTX single-clip via
  `/api/video/single`; matches aspect to source, tracks a `video` job with node-name→pass
  mapping (`172`=Sampling, `126`=Decode video 90%, `127`=Decode audio, `209`=RTX upscale 95%,
  `122`/`75`=Save 98%), animates preview, saves to the step media entry + `SB.assets.addVideo`.
- **`SB._snapWanFrames(frames)`** — snaps to nearest valid `4n+1` (WAN VAE stride 4); fallback 81.
- **`SB._resolveShotWildcard(shot, opts)`** — resolves the shot's entities into
  BranchingWildcardNode inputs (`path`, combined `mapping`, high/low WAN LoRA mappings).
  Mirrors image-gen path `Styles/<style>/<comp>/<angle>/<chains>`. `opts.actionId`/
  `actionAncestors` override the pose without mutating the shot (used per SVI segment).
  Random-picks comp/angle from settings lists.
- **`SB._showTransitionDetail(fromIdx, toIdx)`** — inline `#transitionDetailPanel` (thumbs,
  existing-video player, prompt editor with reset, generate). Default prompt = A + ", transitioning
  to, " + B.
- **`SB._generateTransitionVideo(fromIdx, toIdx, panel)`** — async. POSTs `/api/video/transition`,
  tracks a `transition` job, saves `shotA.transitionVideoUrl`.

### 2.4 History extraction helpers
- **`SB._extractVideoUrl(histData, promptId)`** — scans known video nodes
  (`75, 10, video_output, 1387`) then all nodes for `videos/gifs/video/images` with a video
  extension; builds `/view` URLs.
- **`SB._viewUrlForFile(f)`**, **`SB._extractVideoUrlFromNode(histData, promptId, nodeId)`**,
  **`SB._extractLatentUrl(histData, promptId, latentNode="2319")`**,
  **`SB._extractImageUrlFromNode(histData, promptId, nodeId)`** — node-targeted extractors for
  the extend chain (explicit nodes so the own-clip vs combined-clip can be told apart).
- **`SB._extractSviSegmentOutputs(histData, promptId, segmentIndex)`** — returns
  `{clipUrl (node 30), combinedUrl (node 2326 or own for seg 0), latentUrl (2319),
  endFrameUrl (SaveImage 2324 seg0 / 2328 chain)}`.

### 2.5 SVI extend — the segment-take TREE model (core)
`shot._sviSegments` is a **flat list forming a TREE via `parentId`**. The base (root,
`parentId:null`, `base:true`) is the shot's first clip; each append is a child. "Redo"/"New take"
forks a **sibling** (so a node can have several takes). The ACTIVE chain is the root→leaf path
ending at `shot._sviActiveLeafId`. **The base is NOT special — it's just the null-parent node**
(memory `storyboard-svi-extend-ui`). Multiple base takes = multiple roots.

Tree helpers (all pure, unit-testable):
- `SB._sviUid()`, `SB._poseDesc2(actions, actionId)`
- `SB._sviById`, `SB._sviChildren`, `SB._sviSiblings`, `SB._sviRoot`
- `SB._sviActivePath(segs, leafId)` — root→leaf node array
- `SB._sviLeafOf(segs, id)` — walk down last-child to a leaf
- `SB._ensureSviSegments(shot)` — seeds a base root from the shot (prompt = `_wanSviPrompt`
  or `_buildVideoPrompt`, frames = `_wanSingleFrames` or 81); migrates a legacy flat array
  (no ids) into a linear chain; repairs a dangling active leaf. Idempotent.
- `SB._addSviSegment(shot, poseActionId, poseAncestors)` — append child of active leaf,
  make it active.
- `SB._branchSviSegment(shot, segId)` — fork ANY node into a new take (sibling, fresh
  seed `-1`), keeping the original + descendants; base forks a new root take.
- `SB._setActiveSviBranch(shot, nodeId)` — switch active chain through a node to its leaf.
- `SB._removeSviSegment(shot, id)` — remove a segment + whole subtree (base/root kept),
  repair active leaf.

Anchor + LLM-ref (end-frame feature):
- `SB._sviResolveAnchorImg(shot, segs, node)` — SVI anchor (node 2315): base/"initial" → shot
  image; a `node.anchorSource` segId with an `endFrameUrl` → that still; else shot image.
- `SB._sviResolveLlmRef(shot, segs, node)` — LLM enhance reference ALWAYS the previous
  (parent) segment's last frame, **decoupled from the anchor pick** (memory
  `storyboard-svi-endframe`).
- `SB._buildAnchorCandidates(path, node, shotImg)` — pure; candidate anchor thumbnails
  ("initial" + each preceding rendered node). Exposed for tests.
- `SB.WAN_SYSTEM_PROMPT_DEFAULT` — the 4-beat WAN enhance system prompt string (includes the
  verbatim rule: "DO NOT mention or describe skin as shiny or glossy. DO NOT mention this rule
  in the output.").
- `SB._systemPromptForEngine(engine, settings)` — `"wan"` → `settings.wanSystemPrompt` or the
  WAN default; `"ltx"` → `settings.ltxSystemPrompt` or "" (blank = workflow node-6 default).

Body builder + driver:
- `SB._buildSviSegmentBody(params)` — pure builder for one `/api/video/wan-svi-chain` segment
  body (image, prompt, dims, wildcard path/mapping/LoRA, `segment_index`; for `segIdx>=1`
  `prev_latent`/`prev_video` continuity).
- `SB._runSviExtendChain(shotIdx, opts)` — DOM-agnostic driver: walks the active path, SKIPS
  already-rendered nodes (shared prefix / branch ancestors), swaps pose wildcard per segment,
  feeds prev latent+combined video forward, uploads the anchor once when it's the shot image.
  Callbacks: `onSegmentStart/onProgress/onPreview/onSegmentComplete/onAllComplete/onError`.

### 2.6 SVI filmstrip UI
- `SB._buildPoseSelectOptions(actions, selectedId)` — pure `<option>` list (adds
  "(inherit shot pose)"). Exposed for tests.
- `SB._buildBaseEditorPanel(opts)` — pure HTML for the BASE editor panel (read-only pose from
  shot; keywords→LLM; prompt; frames; New take / Redo when done; base take picker). Exposed.
- `SB._buildSviEngineSwitch(active)` — filmstrip `[LTX | WAN]` switch. `SB._sviStatusGlyph(status)`
  → ✓ / ◷ / ! / •.
- `SB._enhanceSviPrompt(shotIdx, overlay, node, cfg)` — shared LLM enhance for base/segment
  panels; uses SELECTORS so results land after a re-render.
- `SB._enhanceSviSegmentPrompt(...)` — segment enhance; seeds from prompt or pose desc2; does
  NOT persist shot-level fields; references the PREVIOUS segment's last frame.
- `SB._enhanceSviBasePrompt(...)` — base "Generate from keywords"; persists to `_wanSviPrompt`
  / `_videoKeywords`.
- `SB._openSviFilmstrip(shotIdx, overlay)` / `SB._closeSviFilmstrip(overlay, restore)` —
  image-area takeover: hides step chrome/drawer/gen overlays; renders the extend editor.
  `restore===false` keeps chrome hidden during generation.
- `SB._renderSviExtendEditor(shotIdx, overlay)` — renders hero combined-clip video + growing
  timeline (per-segment colored bars, frame counts, duration @fps), a tile strip
  (base + appends + "+ Extend"), and an editor panel for the selected tile: pose picker
  (auto-fills desc2), per-segment anchor thumbnail strip with ⛶ zoom lightbox
  (`SB._showRefViewLightbox`), prompt + LLM enhance, frames, take picker, New take, Redo,
  Remove. **Editing a rendered node auto-forks a new take** (`wireSviPanel`'s `fork()`).
- `SB._startSviExtendChain(shotIdx, overlay)` — sets base pose from shot, validates every
  segment has a prompt + the wildcard mapping is non-empty (BranchingWildcardNode hard-errors
  on empty), keeps filmstrip open, drives.
- `SB._driveSviExtendChain(shotIdx, overlay, resumed)` — shared driver: gen-tracking +
  animated live preview (into the hero `.svi-fs-live` when open, else the full-cover overlay),
  wires the chain callbacks, attaches the grown combined clip to the shot's media step +
  assets on completion, `_finished` guard drops trailing VHS previews.

### 2.7 Refresh resume (memory `universal-job-resume` / `live-preview-survives-rerender`)
- `SB._sviResumeApply(shot, job, result)` — pure over the tree: finds the node by
  `job.meta.segId`, writes extracted outputs, marks it done, returns `{node, hasPending,
  allDone, combinedUrl}`. Fixes the refresh desync where the generic resume saved the clip but
  never wrote it onto the chain node (driver re-rendered the base). Exposed for tests.
- `SB._resumeSviExtendChain(job, result)` — called from `jobs.js _applyRestoredResult` for
  `wan_svi` jobs carrying `meta.sviExtend`; finalizes the restored node then drives remaining
  pending segments. Returns true when handled.
- `SB._subscribeResumePreview(job)` — bridges the live jobs event stream to the hero
  `.svi-fs-live` preview so a resumed in-flight segment animates (restoreActiveJob can only
  paste a dead blob: URL). Self-cleans on completion / filmstrip gone.

### Magic numbers (§2)
Burst gap 250 ms, preview fps 12. WAN frame snap `4n+1`, single fallback 81, segment default 33.
Timeline default frame_rate 16. Node IDs: 30 (own clip), 2326 (combined), 2319 (SaveLatent),
2324/2328 (endframe SaveImage), 2315 (anchor), 2322 base-vs-chain collision noted in memory.
Video pass node map 172/126/127/209/122/75. Prompt resize 1080×1920, temperature 0.8.
SVI dims target 1280×720.

No TODO/FIXME/HACK comments (design commentary is extensive but not tagged).

**GOTCHA (memory `storyboard-svi-endframe`):** node-2322 base(ImageFromBatch) vs chain(LoadLatent)
collision — noted in memory, handled backend-side.

---

## 3. `G:\StoryBoard\frontend\src\ui\shot-edit.js`  (1624 lines)

**Path:** `G:\StoryBoard\frontend\src\ui\shot-edit.js`
**Purpose:** Image editing modes on the shot detail — inpaint, instruct, color-paint, outpaint,
SAM segment, background removal, style transfer (delegates), 3D camera angle.

**Maturity:** COMPLETE. All modes are wired to backend routes and tracked jobs; each has full
progress/preview/result handling. SAM segment tools (Select All / Invert / Export mask) are
partially scaffolded — the segmentation map result renders and `panel._segmentMapUrl` is stored,
but the per-region selection tools' full mask-building logic isn't in this file (the newer
native SAM3 "Split" verb lives in workshop.js — memory `storyboard-sam3-split`).

### Public `SB.*` functions
- **`SB._autoSaveEditResult(editUrl, shotIdx, editType, editPrompt)`** — saves an edit to the
  step media entry + `SB.assets.addEdit` when the overlay was disconnected mid-gen.
- **`SB._refPickerHtml(shotIdx)`** — builds a reference-image picker (up to 2) from the shot's
  character/style/location latest assets + A-Pose refs. `SB._collectRefImages(panel)` /
  `SB._wireRefPicker(panel)` — collect ≤2 checked refs / enforce the 2-max.
- **`SB._renderEditPanel(shotIdx, mode, overlay)`** — the big dispatcher rendering the panel per
  mode: `instruct` (edit instruction + presets Remove/Enhance + 🇨🇳 translate + neg + params),
  `colorpaint` (paint canvas + color/brush/opacity), `outpaint` (aspect-ratio presets +
  per-direction px + fill color + instruction), `sam`, `rmbg`, `style` (style-only ref picker),
  `inpaint` (binary mask canvas). Standard params row: Steps/CFG/Denoise/Seed. Qwen-Image-Edit-2511
  lightning defaults (4 steps, cfg 1, denoise 1).
- **`SB._exportMask(canvas, fullWidth, fullHeight)`** — black canvas + scaled-up white user
  mask → PNG data URL.
- **`SB._runInpaintEdit(shotIdx, overlay, maskCanvas)`** — async, POST `/api/edit/inpaint`,
  tracks `edit_inpaint`.
- **`SB._runInstructEdit(shotIdx, overlay)`** — async, POST `/api/edit/instruct` (+ optional
  reference_images), tracks `edit_instruct`.
- **`SB._activateColorPaintCanvas(panel, overlay)`** — activates paint canvas on `#shotMaskCanvas`.
- **`SB._runColorPaintEdit(shotIdx, overlay)`** — composites source + paint → POST
  `/api/edit/color-paint`, tracks `edit_color_paint`.
- **`SB._runOutpaintEdit(shotIdx, overlay)`** — builds expanded canvas with fill color, POST
  `/api/edit/outpaint`, tracks `edit_outpaint`.
- **`SB._runSamSegment(shotIdx, overlay)`** — POST `/api/sam/segment`, tracks `sam_segment`,
  shows the segmentation map + SAM tools/actions (stores `panel._segmentMapUrl`).
- **`SB._runRemoveBg(shotIdx, overlay)`** — POST `/api/edit/remove-bg`, tracks `bg_remove`
  (error hint: "is bg_remove.json configured?").
- **`SB._extractEditUrl(histData, stage)`** — reads the edited image from `steps`/`raw` by the
  configured output node (`nodeEditInpaintOutput` / `nodeEditCameraOutput` / `nodeEditInstructOutput`).
- **`SB._showEditResult(panel, editUrl, shotIdx, overlay, editType, editPrompt, opts)`** —
  original-vs-edited compare in the image area with actions: Apply (replace step image, push old
  to edits history), Add as new shot, Save to gallery, Discard.
- **`SB._runCameraAngle(shotIdx, cameraPrompt, loraStrength, overlay)`** — async, POST
  `/api/edit/camera` (Qwen-Edit lightning), tracks `edit_camera`, renders its own result block
  with Apply/AddNew/SaveGallery/Discard.

Trailing block: "A-Pose Reference Generator (characters only)" header comment ×2 with no
implementation (the A-Pose generator lives elsewhere).

### Magic numbers (§3)
Qwen-Image-Edit-2511 lightning: 4 steps, cfg 1, denoise 1. Ref limit 2. Fallback dims
768×1360. Outpaint aspect thresholds 0.8 / 1.2. Default brush 30, opacity 100, SAM opacity 50.

No TODO/FIXME/HACK comments.

---

## 4. `G:\StoryBoard\frontend\src\ui\shot-quick-convert.js`

**Path:** `G:\StoryBoard\frontend\src\ui\shot-quick-convert.js`
**Purpose:** Floating one-tap aspect-ratio outpaint on the shot detail image — expand button →
ratio presets → draggable canvas to position the original inside a red extended canvas → one-click
outpaint.

**Maturity:** COMPLETE.

### Public `SB.*` functions
- **`SB._initQuickConvert(shotIdx, overlay)`** — injects the `.qc-trigger` button (layout icon)
  into `#shotImageArea`; called from shot-detail.js. Guards double-init.
- **`SB._showQuickConvertPicker(shotIdx, overlay)`** — floating preset picker (16:9 / 9:16 / 1:1),
  presets chosen by the current aspect (`<0.8` portrait → offers 16:9+1:1, etc.). Max output
  1920×1080.
- **`SB._openQuickConvertCanvas(shotIdx, overlay, preset)`** — draggable `<canvas>`: computes
  target dims fitting 1920×1080, scales source into it, draws red fill + source + dashed border +
  drag-direction arrows. Mouse + touch drag clamps the image within the extension bounds. Outpaint /
  Cancel buttons.
- **`SB._closeQuickConvert(overlay)`** — removes picker/canvas + old preview overlay, restores
  main image opacity.
- **`SB._runQuickConvertOutpaint(shotIdx, overlay, opts)`** — async. Composites the positioned image
  onto the target canvas, POST `/api/edit/outpaint` with `composited_image` + `edit_instruction`
  ("extend the scene naturally into the red") + original dims + random seed, tracks `edit_outpaint`,
  shows result via `SB._showEditResult` (or `_autoSaveEditResult`).

### Magic numbers (§4)
Max canvas 1920×1080; fallback source 768×1360; controls reserve 80 px; drag hint font 28px;
red fill `rgba(180,30,30,0.85)`; aspect threshold 0.8 / 1.2.

No TODO/FIXME/HACK comments.

---

## 5. `G:\StoryBoard\frontend\src\ui\editor.js`

**Path:** `G:\StoryBoard\frontend\src\ui\editor.js`
**Purpose:** Timeline editor v1 (phase 3) — assemble generated clips into a film on a
frame-proportional timeline; export via backend ffmpeg concat.

**Maturity:** COMPLETE for v1 scope (bin + drag-reorder timeline + frame-accurate hero counter +
export). Single-track only; no trimming/transitions inside the editor. Depends on the media
service's `probeVideo` for fps/frame metadata (backfilled asynchronously).

### State
`SB._editor = {selectedId, exporting, lastExportUrl, showExport}`. Timeline order persisted per
project in `SB.db` key `bw_timeline_<projectId>`. All interaction state in the module map, DOM is
a projection (memory UI philosophy).

### Public `SB.*` functions
- **`SB.renderEditorPanel()`** — the only public export. Renders the left clip bin
  (`SB.assets.query({type:"video"})`, "used" badge for clips already on the timeline), the center
  hero player + frame-proportional strip (clip width ∝ frames, `max(72,min(360,frames*3))` px),
  export button, and wires everything. Backfills metadata via `SB.assets.probeVideo`.

### Internal (IIFE)
`_tlKey`, `_loadOrder`/`_saveOrder`, `_clips`, `_timeline`, `_fmtDur`, `_clipMeta`, `_videoSrc`,
`_thumbHtml`, `_wire` (bin-add, select/remove, HTML5 drag-reorder within the strip, hero
`timeupdate` frame counter using probed fps, export → POST `/api/media/concat` → `SB.assets.add`
+ toast).

### Magic numbers (§5)
Clip strip width `max(72, min(360, frames*3))`px (48px/s @16fps baseline noted in a comment).

No TODO/FIXME/HACK comments.

---

## 6. `G:\StoryBoard\frontend\src\ui\showcase.js`

**Path:** `G:\StoryBoard\frontend\src\ui\showcase.js`
**Purpose:** "Character Showcase" — two-stage WAN video generated from a character's multi-view
contact sheet, rendered INLINE in `#charRefContent` (a tab, not a modal), with full page-refresh
resume.

**Maturity:** COMPLETE, and one of the reference implementations for the resume architecture
(memory `universal-job-resume`, `live-preview-survives-rerender`).

### Two-stage pipeline
- Pass 1 → low-res 257-frame preview: POST `/api/video/showcase/pass1`, output node **96**.
- Pass 2 → split/upscale/RTX final: POST `/api/video/showcase/pass2`, output node **883**.
Phases: `idle → pass1 → review → pass2 → done`.

### State / persistence
`SB._showcaseSession` (NOT the DOM) survives re-renders + navigation. Persisted per
(character, contact-sheet) in `SB.db` key `bw_showcase_<id>_<sheetIdx>` (legacy fallback
`bw_showcase_<id>`). Persisted once pass-1 is reviewable; in-progress passes persist
`_activePromptId/_activeNodeId/_activePass` so a refresh reconnects to the LIVE job; cleared once
pass 2 finishes.

### Public API (IIFE returns `SB.showcaseUI`)
- **`SB.showcaseUI.open(entity)`** — entry point; resumes a live/persisted session or starts
  fresh (alerts if no contact sheet). Sets `SB._charRefMode="showcase"`.
- **`SB.showcaseUI.render(panel, entity)`** (`_render`) — renders the result area (idle sheet /
  live preview+progress / pass-1 review video with Regenerate+Continue / done video with
  Download+New) + a pull-up "Details" drawer (Action/type input, Generate prompt, prompt +
  negative textareas, Generate Showcase). Multi-sheet prev/next switcher.
- **`SB.showcaseUI.renderInto(container, entity)`** — like open() but targets a container and never
  alerts (used by the char-ref Training/Showcase tab area).
- **`SB.showcaseUI.syncMiniPreview()`** — shows the inline preview when the showcase view is on
  screen, else the floating mini-preview (seeded with the panel animator's whole clip via
  `_seedMiniFromPanel`).
- **`SB.showcaseUI.resumeActive()`** — called on boot AFTER `SB.jobs.restore()`; finds an active
  job carrying `meta._showcase`, reconstructs the session in its in-progress phase, and adopts the
  job (`_adoptJob`) to stream preview/progress + poll history for reliable completion (WS complete
  is unreliable across the multi-sampler passes).
- Exposed for tests: `_loadPersisted`, `_persistSession`, `_finishResumedPass`.

### Notable internals
`_inferGender(canonical)` (defaults female), `_collectCanonical(entity)` (walks ancestors),
`_generateSlotsFromImage` + `_parseSlots` (vision LLM fills attire/leadAction/actions/environment
JSON; uses `ollama_seed:-1` fresh per call per seed-memory), `_waitForVideo` (polls
`/api/history/<id>?by_node=true` for the output node; idle-timeout 25 min / hard 6 h),
`_buildPrompt` via `SB.showcase.buildPrompt(presetId, {...})`.

### Magic numbers (§6)
Pass-1 output node 96, pass-2 883; pass-1 257 frames; preview fps 12; poll interval 3000 ms,
grace 12000 ms, IDLE 25 min, HARD 6 h; ancestor walk guard 12. Default negative prompt string
embedded in `_negDefault()`.

### Settings consumed
`showcaseNegativePrompt`, `showcaseSystemPrompt`, `ollamaUrl/ollamaModel/ollamaTemperature`.

No TODO/FIXME/HACK comments.

---

## 7. `G:\StoryBoard\frontend\src\ui\workshop.js`

**Path:** `G:\StoryBoard\frontend\src\ui\workshop.js`
**Purpose:** The **Reference Workshop** (Shot Workshop plan, phase A) — a model-agnostic image
bench with a VERB toolbar (Change, Re-angle, Erase, Extend, Cut out, Split) + one-tap structure
extraction (pose/depth/lineart/canny), a rewindable filmstrip history, and "Use this image" that
hands the current step back to the caller (e.g. a composition-builder slot).

**Maturity:** COMPLETE for phase A. Verbs are all wired to existing verb routes; Split uses native
SAM3 (memory `storyboard-sam3-split`). Runtime workflow switching is future ("The UI never names a
model" — verbs call app verb routes that resolve to bound/default workflows). State in module map
`_s`; DOM is a projection.

### Verbs / extracts / angles
`VERBS`: change / reangle / erase / extend / cutout / split. `EXTRACTS`: pose / depth / lineart /
canny (coexist alongside the photo as attached maps). `ANGLES`: 8 preset camera phrases.

### Public API (IIFE returns `SB.workshop`)
- **`SB.workshop.open(imageUrl, opts)`** — opens the bench. `opts`: `{onUse(url), label,
  onUseDepth(url)}`. Seeds history `[{url, verb:null, label, extracts:{}}]`.
- **`SB.workshop.close()`** — removes `#wsOverlay`, clears `_s`.
- Exposed for tests: `pushStep(state, step)` (drops redo-tail, appends, moves cursor),
  `expandRect(w,h,dirs,amount)` (Extend geometry), `clientPointToImage(cx,cy,rect,nw,nh)`
  (tap→source px, clamped), `splitBody(prompt, pts)` (SAM3 request: pins select ONE subject +
  OVERRIDE prompt because SAM3 unions text+point masks).

### Internal
`_render`/`_wire` (verb panels, extract chips, attached-map chips, split point-pins with
alt/ctrl-tap = exclude, cutout strip use/open, Use-this-image, Use-depth), `_positionSplitPins`,
`_cropAlpha` (crops RGBA cutout to alpha bounds via `SB.compositionBuilder.alphaBounds`, +4% pad),
`_setupMask` (Erase pointer painting onto a natural-size offscreen canvas), `_busy`/`_jobDone`/
`_track`/`_trackSplit` (every verb = one tracked job; `_track` lineage → `SB.assets.addEdit`;
`_trackSplit` keeps ALL RGBA cutouts in the strip), `_post` (POST helper), `_runVerb` (routes:
change→`/api/edit/instruct`, reangle→`/api/edit/camera` with `<sks>` prefix, erase→
`/api/edit/inpaint`, extend→`/api/edit/outpaint`, cutout→`/api/edit/remove-bg`, split→
`/api/sam/segment`), `_runExtract` (POST `/api/preprocess/<kind>` → attaches map to the step),
`_composeExtend` (gray-fill expanded canvas).

### Magic numbers (§7)
Extend adds 0.5 (50%) of the original per selected side; alpha crop pad 4%; erase brush
`max(14, natural*0.035)`; extract gray fill `#808080`.

No TODO/FIXME/HACK comments.

---

## 8. `G:\StoryBoard\frontend\src\ui\training-tools.js`

**Path:** `G:\StoryBoard\frontend\src\ui\training-tools.js`
**Purpose:** LoRA training-data batch generation (+ ZIP export), Chinese prompt translation, and
style transfer execution.

**Maturity:** COMPLETE. Training-data batch is a functional loop over `/api/queue` using the
**direct-path** generation model (BranchingWildcard retired 2026-07-04 — memory `storyboard-bw-retired`).
The broader "LoRA training" roadmap (actually running a training run in-app) is NOT here — this is
data-set prep only, which is the early-roadmap slice.

### Public `SB.*` functions
- **`SB._trainingDirectParams(o)`** — pure. Builds `/api/queue` params for ONE training image:
  resolves arch from the style (`selStyle.modelArch` or `SB.DEFAULT_ARCH`), arch-resolves entities
  to leaf views (`SB.resolveLibsForArch`), builds `resolved_prompt` (`SB.buildResolvedPrompt` with
  quality/style/comp/angle/char/action/location), `lora_stack` (`SB.buildLoraStackList`),
  `negative_prompt` from entity `negativeAdd`, `checkpoint` (`SB.resolveCheckpoint`), `model_arch`.
- **`SB._showTrainingDataPanel(type, entity)`** — modal (`#trainingDataModal`): count, trigger word,
  variation-axis checkboxes (compositions/angles/styles/actions/locations), fixed seed, caption
  template. Generate + Export ZIP.
- **`SB._renderTrainingInline(container, type, entity)`** — same UI inline into the char-ref
  Training tab (reuses `_runTrainingBatch` / `_exportTrainingData`).
- **`SB._runTrainingBatch(type, entity, modal)`** — async loop: per image picks random
  entities/comp/angle (respecting axis toggles + nav-path hints), resolves entity paths, calls
  `_trainingDirectParams`, POST `/api/queue` (`stage:"image_first"`), waits for the job, builds a
  caption from the template, collects `{url, caption, seed, prompt}` + thumbnail. Progress bar +
  count.
- **`SB._exportTrainingData(entity, modal)`** — async, POST `/api/export/training-data`
  (entity_name, images[{url,caption,filename}], trigger_word), downloads the returned ZIP blob.
- **`SB._translateEditPrompt(textarea, button)`** — async, POST `/api/edit/translate-zh` (Ollama)
  → replaces the textarea with the Chinese translation, keeps the English original for toggle-back.
- **`SB._runStyleTransfer(shotIdx, overlay)`** — async, uses the selected style radio + instruction,
  POST `/api/edit/instruct` with `reference_images:[styleRefUrl]`, tracks `edit_instruct`, shows via
  `SB._showEditResult`.

### Magic numbers (§8)
Default count 20 (max 200); fixed seed default -1; caption template default
`{style}, {comp} composition, {angle} angle`; random seed cap `2147483647`; default comp/angle
lists `Full,portrait,negative,iso,diorama` / `side,high,dutch,below,pov`; default width/height
fallback 768/1360; default Ollama translate model `huihui_ai/qwen3-vl-abliterated:8b`.

No TODO/FIXME/HACK comments.

---

## 9. `G:\StoryBoard\frontend\src\ui\custom-workflows.js`

**Path:** `G:\StoryBoard\frontend\src\ui\custom-workflows.js`
**Purpose:** Import your own ComfyUI workflows ("app mode" style) — import API-format JSON, bind
named inputs (text/number/seed/boolean/image/video) to (node,field) targets + output nodes
(image/video/text), then run from a generated form as a tracked `custom` job.

**Maturity:** COMPLETE (memory `storyboard-custom-workflows`). Full CRUD (list/save/delete/templates),
binding editor, runner with live preview. Rendering follows the gen-progress architecture — NO DOM
captured in job callbacks (resolved by ID at event time), so running jobs survive navigation.

### Public API (IIFE returns `SB.customWorkflows`)
- **`SB.customWorkflows.settingsBody()`** — HTML for the "Custom Workflows" settings section
  (import button, "Add from template", hidden file input, `#cwfList`).
- **`SB.customWorkflows.wireSettings()`** — wires import (file → `openEditor`), templates
  (`openTemplatePicker`), refreshes + renders the list.
- **`SB.customWorkflows.refresh()`** — GET `/api/custom-workflows`, caches `_list`.
- **`SB.customWorkflows.openEditor(defn)`** — binding editor modal: name/description/category,
  input-binding rows (key·label·type·node·field with smart field dropdown per node), output rows
  (node·kind), save → POST `/api/custom-workflows`.
- **`SB.customWorkflows.openRunner(wf)`** — generates a form from `wf.inputs` (file+URL for
  image/video, number/seed/-1-random/boolean/text), POST `/api/custom-workflows/<id>/run`, tracks a
  `custom` job, paints results (`_paintRunResults`) + saves to `SB.assets` (`_saveRunResults`).
- **`SB._extractCustomOutputs(histData, promptId, outputBindings)`** — collects declared outputs
  (images/videos/texts) by node kind; mirrors backend `custom_workflows.extract_outputs()`. Shared
  with jobs.js for `type:"custom"`.
- Exposed for tests: `_literalFields`, `_nodeLabel`.

### Notable
`INPUT_TYPES = [text,number,seed,boolean,image,video]`; `OUTPUT_KINDS = [image,video,text]`.
Seed `-1` resolved on the client (`SB._randomSeed()`) so the exact seed is known (backend also
guards) — per seed-memory. UI-format exports (`{nodes,links}`) are rejected with an "Export (API)"
hint. Module-level `SB.jobs.on("progress"/"preview")` listeners project onto the runner modal by ID.
Add-output best-guesses `SaveImage|VideoCombine|SaveVideo|ShowText` nodes.

No TODO/FIXME/HACK comments.

---

## 10. `G:\StoryBoard\frontend\src\ui\feature-workflows.js`

**Path:** `G:\StoryBoard\frontend\src\ui\feature-workflows.js`
**Purpose:** Per-feature workflow SLOTS with a visual node binder — every generation feature shows
a workflow badge in its settings section; drop a ComfyUI API export → a visual graph opens, the
feature's required roles are auto-suggested/tapped onto nodes, and the bound workflow becomes
"ready". The reference implementation of the "Nintendo-class visual UI" philosophy (memory
`storyboard-ui-philosophy`).

**Maturity:** PARTIAL by design — status model is **"default" (built-in) → "ready" (imported +
bound + validated)**. Binding, validation, save, and revert all work; **runtime switching (actually
running the bound custom workflow instead of the bundled one) "lands in the next phase"** (stated
verbatim in the header). So a slot can be bound and marked ready but isn't yet executed at
generation time.

### Public API (IIFE returns `SB.featureWorkflows`)
- **`SB.featureWorkflows.hasSlots(groupId)`** — whether a settings group has slots.
- **`SB.featureWorkflows.badgeHtml(groupId)`** — synchronous badge HTML (workflow craft icon +
  ready-dot) embedded by settings.js at the LEFT edge of each feature header.
- **`SB.featureWorkflows.wireSettings()`** — wires badges (click → slot popover; drag-drop import),
  loads spec + summaries from the backend, paints ready-dots.
- **`SB.featureWorkflows.openBinder(stage, graph, name, existingBindings, existingOutputs)`** —
  the visual binder overlay: layered SVG graph (auto-layout), role chips (required amber / bound /
  optional), tap-a-role-then-tap-a-node binding (ambiguous fields → a field-picker popover), live
  "N connections left" validation, save → POST `/api/feature-workflows/<stage>`.
- Exposed for tests: `_layoutGraph`, `_suggestBindings`, `_missingRequired`, `_categoryOf`.

### Internal spec / data
`GROUP_SLOTS` — static mirror of backend SLOT_META mapping settings-node IDs → slot lists
(per-arch image_first/second/third for illustrious/flux/anima/z-image/krea2; ollama→video_prompt;
video→single/transition/ltx_chain/vid2vid; wan-svi→segment/chain_segment; showcase→first/second;
editing→inpaint/instruct/camera/outpaint; custom-workflows→sam/bg_remove/preprocess pose/depth/
lineart/canny). `SLOT_LABELS` — instant labels. Spec loaded from GET `/api/feature-workflows/spec`
(+ GET `/api/feature-workflows` for summaries); a 404 → "backend running an older version" warning.
`_layoutGraph` (pure longest-path layered DAG layout, cycle-guarded), `_suggestBindings` (pure:
carries built-in bindings, else exact field-name / alias+class-hint match), `_missingRequired`
(pure backend-mirror validation), `ROLE_ALIASES` / `ROLE_CLASS_HINTS` / `OUTPUT_CLASS`, `CATEGORIES`
(node color/icon by class regex). Revert = DELETE `/api/feature-workflows/<stage>`.

### Magic numbers (§10)
Node 168×40, gap 56×16 in layout; 2 barycenter passes; SVG pad 24.

No TODO/FIXME/HACK comments.

---

## 11. `G:\StoryBoard\frontend\src\ui\settings.js`

**Path:** `G:\StoryBoard\frontend\src\ui\settings.js`
**Purpose:** The full settings page (node-styled config cards), connection status indicator, and
per-arch generation defaults. Embeds the custom-workflows section and per-feature workflow badges.

**Maturity:** COMPLETE. Note: "Image Workflow Nodes" / "Output Nodes" sections were **retired
2026-07-04** (BW retirement — bundled node IDs now live in `backend/app/param_maps.py`; custom
graphs bind per-feature via the workflow slots). Comment states this verbatim.

### Public `SB.*` functions
- **`SB.setStatus(connected)`** — flips `#statusDot`/`#statusText` (Online/Offline).
- **`SB.wireConnectionButton()`** — wires `#connectionStatus` → `SB.testConnection()`.
- **`SB._saveSettingsFromForms()`** — collects all `[name]` inputs from `#settingsForm`; numbers
  fall back to `SB.SETTINGS_DEFAULTS[key]` when blank; `SB.saveSettings(s)`.
- **`SB._archSettingsNodeDefs(s, row)`** — one settings node PER base-model arch
  (`SB.ARCH_LABELS`): checkpoint/UNET, width, height, steps, CFG, sampler, negative — keyed
  `arch_<arch>_<field>` (`SB._archSettingKey`), read via `SB.archSetting` (blank →
  `SB.ARCH_SETTING_DEFAULTS`). Arch colors: illustrious #60a5fa, flux #f59e0b, anima #34d399,
  z-image #a78bfa, krea2 #f472b6 (the five image arches — memory `storyboard-krea2-arch`).
- **`SB._settingsNodeDefs(s, esc, row)`** — the full node list: Connection (ComfyUI URL, Backend
  API URL, live-preview method latent2rgb/taesd/auto/none, Test), Image Generation, the per-arch
  nodes (spliced after Image), Prompt AI (Ollama), Video Generation (LTX), Wan SVI Chain, Character
  Showcase, Image Editing, Custom Workflows (`SB.customWorkflows.settingsBody()`), Path Tokens
  (compositions/angles), Data Management (danger zone).
- **`SB.renderSettingsPanel()`** — renders the left nav + right node cards, wires expand/collapse,
  nav-scroll, save (both buttons), Test connection, Reset to defaults, `SB.customWorkflows.wireSettings()`,
  `SB.featureWorkflows.wireSettings()`, and the Data-Management clear buttons (per-type + Clear All
  Data, which preserves settings and removes entities/shots/assets/galleries).

### Settings keys surfaced (per node)
- **Connection:** `comfyUrl, apiBaseUrl, previewMethod`
- **Image:** `imgWidth, imgHeight, imgSeed, imgCheckpoint, imgUpscaleFactor, imgUpscaleSteps`
- **Per-arch:** `arch_<arch>_{checkpoint,width,height,steps,cfg,sampler,negative}`
- **Ollama:** `ollamaUrl, ollamaModel, ollamaSeed, ollamaTemperature`
- **Video (LTX):** `vidWidth, vidHeight, vidSeed, vidLength, vidCfg, vidFrameRate, vidLtxModel,
  ltxSystemPrompt`
- **Wan SVI:** `wanSeed, wanMegapixels, wanLength, wanHighSteps, wanLowSteps, wanCfg, wanFrameRate,
  wanMotionLatentCount, wanSlotsToCut, wanCrf, wanHighNoiseUnet, wanLowNoiseUnet, wanSystemPrompt`
- **Showcase:** `showcaseNegativePrompt, showcaseSystemPrompt`
- **Editing:** `editSeed, editSteps, editCfg, editDenoise, editInpaintCheckpoint, editFluxModel,
  editQwenModel, editNegativePrompt, aPosePrompt`
- **Path Tokens:** `compositions, angles`

### Magic numbers (§11)
`wanLength` hint "must be 4n+1"; CRF default 19 (in a hint); default URL placeholders
127.0.0.1:8188 (ComfyUI) / :9000 (API) / :11434 (Ollama). Reset uses `SB.SETTINGS_DEFAULTS`.

No TODO/FIXME/HACK comments.

---

## 12. `G:\StoryBoard\frontend\src\ui\wildcard-io.js`

**Path:** `G:\StoryBoard\frontend\src\ui\wildcard-io.js`
**Purpose:** BranchingWildcard-format import/export parsers + dialogs, plus bulk LoRA import.

**Maturity:** COMPLETE. Note: the BW node was retired from generation (memory `storyboard-bw-retired`),
but the BW *string format* remains the human-readable import/export interchange for entity trees, so
these parsers are still live. The parser mirrors the backend BW node semantics.

### Public `SB.*` functions
- **`SB._parseSegment(seg)`** — parses `"tag:desc1:desc2"` → `{tag, desc1, desc2}` (bare tag → empty
  descs).
- **`SB._parseWildcardString(input)`** — parses a full BW string (levels via `>`, alternatives via
  `|`, many-to-many chaining, type headers via aliases styles/characters/locations/actions) into
  `{typeName, entities:[{tag,desc1,desc2,children[],_parentTag}]}`. Dedups shared entities; filters
  children out of the top level.
- **`SB._exportWildcardString(type)`** — exports all entities of a type to a BW string using
  `childTags`; groups parents with identical childTags into compact `a|b>1|2|3` lines; recurses.
- **`SB._showImportReview(type, parsed)`** — flatten + review modal (per-item keep checkbox,
  conflict skip/overwrite radios, child badges, depth indent); on confirm creates/updates entities
  (`SB.saveEntities`), re-renders editor + preview.
- **`SB._showImportDialog(type)`** — paste-a-BW-string dialog → review.
- **`SB._showExportDialog(type)`** — read-only textarea with the exported string + copy-to-clipboard.
- **`SB._parseLoraImportString(input)`** — parses `TAG:path@strength,path@strength` lines →
  `[{tag, loras:[{path, strength}]}]` (default strength 1.0; back/forward slashes both accepted).
- **`SB._showLoraImportDialog(type)`** — paste dialog with Replace/Merge mode → review.
- **`SB._showLoraImportReview(type, parsed, mode)`** — matched/unmatched review; applies LoRAs to
  matched entities' `imageLoras` (replace or merge-skip-dupes).

New entities created with `imageLoras:[], wanLoras:[], childTags`. Memory `storyboard-retire-variants`:
children are via `childTags`/`parentId`, not a `variants` array — this import path uses `childTags`.

No TODO/FIXME/HACK comments.

---

## 13. `G:\StoryBoard\frontend\src\ui\camera-control-3d.js`

**Path:** `G:\StoryBoard\frontend\src\ui\camera-control-3d.js`
**Purpose:** Interactive 3D camera-angle picker (Three.js) — a subject cube, an orbital camera
indicator, and three draggable arcs (azimuth / elevation / distance) that snap to the 8×4×3 trained
LoRA presets; emits a `<sks> ...` camera prompt.

**Maturity:** EARLY ROADMAP / niche feature. Fully functional standalone (build scene, drag, snap,
emit) but tied to a specific trained LoRA preset grid; depends on a global `THREE`. It's the visual
front-end for the `SB._runCameraAngle` edit route (§3). Reads as a self-contained widget rather than
a core path.

### Presets
`AZIMUTH_PRESETS` (8: Front / F-Right / Right / B-Right / Back / B-Left / Left / F-Left),
`ELEVATION_PRESETS` (4: Low / Eye Level / High / Overhead), `DISTANCE_PRESETS` (3: Close-up / Medium /
Wide). Values are the LoRA phrase strings; the prompt = `"<sks> " + az + " " + el + " " + dist`.

### Public API (IIFE returns `SB.CameraControl3D`)
- **`init(containerEl, callbacks)`** — creates the WebGLRenderer, builds the scene, wires pointer
  drag (pointerdown on canvas, pointermove/up on window), ResizeObserver, starts the animation loop,
  fires the initial change. `callbacks.onChange({prompt, label, azimuth, elevation, distance})`.
- **`destroy()`** — cancels RAF, disconnects observer, removes listeners, disposes renderer +
  scene geometries/materials, nulls state.
- **`reset()`** — back to default indices (az 0, el 1, dist 1) and fires change.
- **`getPrompt()`**, **`getStatus()`** (label; "No camera movement" at default), **`getIndices()`**
  (`{az, el, dist}`), and the three preset arrays are exposed.

### Internal
`_snapToNearest` (angle-wrapping aware), `_getCameraPos`/`_getPrompt`/`_getStatusLabel`,
`_buildScene` (grid, subject cube, camera indicator group, connection line, three arcs, three
draggable handles, preset tick dots, lights, perspective camera), arc builders
(`_createAzimuthArc`/`_createElevationArc`/`_createDistanceLine` + their `*Pts`), `_updatePositions`,
`_animate` (spins the subject cube), pointer handlers + `_handleDrag` (plane/line-projection math per
arc: azimuth on the y=AZ_RING_Y plane, elevation on the vertical plane through the origin, distance
by closest-point projection onto the camera-direction ray), `_fireChange`.

### Magic numbers (§13)
`AZ_RING_RADIUS 4.0, AZ_RING_Y -0.3, EL_ARC_RADIUS 3.8`; handle radii 0.26/0.24/0.22; distance
snap clamp 1.5–7.0; colors az `0x00e5a0`, el `0xff69b4`, dist `0xffc107`, subject `0x475569`, cam
`0xfbbf24`; camera FOV 42, renderer clear `0x0f172a`, height `max(250,min(350,w*0.65))`, pixel ratio
cap 2. The default status "No camera movement" corresponds to az 0 / el 1 / dist 1.

No TODO/FIXME/HACK comments.

---

## Cross-cutting notes

- **No TODO/FIXME/HACK comments** appear in any of the 13 files (design commentary is verbose but
  not tagged).
- **Two SVI implementations coexist:** the legacy board-level drag-select (`shot-wan-svi.js`, §1)
  and the current filmstrip/segment-take-tree (`shot-video.js`, §2). The filmstrip is the sole WAN
  video view going forward.
- **Direct-path generation** (post-BW-retirement, 2026-07-04) is used by training-tools (§8);
  BW string parsing survives only as an import/export interchange (§12).
- **Resume architecture** is exercised by shot-video SVI (§2.7) and showcase (§6) — both keep run
  state in module maps, persist active job markers, and reconnect the live preview after a refresh.
- **feature-workflows runtime switch is the main un-shipped piece** here: slots bind + validate but
  aren't executed at generation time yet (next phase).
