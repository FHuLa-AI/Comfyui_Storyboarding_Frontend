# StoryBoard — File Inventory (EVERY file)

> **NOTE:** every file below — including all `⚠ TODO` ones — has since been READ IN
> FULL and documented in the `handover/detail/*.md` appendices (backend_routes,
> backend_core, workflows, frontend_core, frontend_ui_generation,
> frontend_ui_video_workflows, frontend_tests, repo_docs_digest). The inline `⚠`
> tags below predate that pass and are superseded by those appendices — consult the
> matching `detail/` file for the authoritative per-file documentation.

Legend for **state**:
- `✅ read` — file content read this pass; purpose is authoritative.
- `📝 known` — purpose known from repo docs/memories/cross-references but the file
  itself wasn't fully re-read this pass; treat as reliable-but-verify.
- `⚠ TODO` — NOT yet read; purpose is INFERRED from name/location only and MUST be
  verified by reading the file. Do not trust the description until then.

Totals: repo has 3134 total paths, but the vast majority are `.git/objects` and
`.venv` (regenerated). Meaningful project files: ~28 backend `.py`, ~70 frontend
files, 40 workflow JSONs, 6 docs, a handful of root/config files. Each is listed
below; nothing is omitted.

---

## Excluded / generated (bucketed, NOT documented per-file — regenerated on setup)

- `.git/` — git internals (objects, refs, hooks samples). ~3000 files. Recreate via `git init`.
- `.venv/` — Python virtualenv (site-packages: fastapi, uvicorn, httpx, pillow, pydantic, websockets, pyyaml, python-dotenv, httptools, watchfiles, anyio, starlette, click, colorama, certifi, h11, httpcore, idna). Recreate from `backend/requirements.txt`.
- `backend/**/__pycache__/`, `backend/.pytest_cache/` — Python/pytest caches. Auto-regenerated.
- `backend/data/media_cache/*.mp4` — ~140 cached generated videos (runtime data, hash-named). NOT source; the cache is rebuilt at runtime (see `backend/app/media.py`).

## External reference material (NOT part of StoryBoard source — Fredrik dropped it in)

- `regionalConditioningWith_v20/` — a downloaded civitai ComfyUI workflow
  ("Regional Conditioning with AttentionCouple (LoRA supported)") used as design
  reference for the regional-LoRA detail pass. Contains `Regional_Conditioning_with_AttentionCouple_v2.json`,
  `Read me.txt`, `How to use.docx`, `screenshot/*.png`. Reference only; not wired into the app.

---

## Root

- `README.md` — ⚠ TODO (project README; read & summarize).
- `.gitignore` — ⚠ TODO (ignore rules; read to know what's excluded from git).

## backend/ (FastAPI app; Python 3.10/3.14 seen in caches)

- `backend/main.py` — 📝 known: FastAPI app entrypoint; mounts routers from `app/routes/*`, serves the frontend, CORS. (Verify router registration list.)
- `backend/__init__.py` — package marker.
- `backend/requirements.txt` — ✅ read-target: Python deps (fastapi, uvicorn, httpx, pillow, pydantic, websockets, pyyaml, python-dotenv…). ⚠ read for exact pins.
- `backend/run_backend.bat` / `run_backend.sh` — launch scripts (uvicorn). ⚠ TODO exact command/port.

### backend/app/ (core)

- `app/__init__.py` — package marker.
- `app/config.py` — ✅ read: `PROJECT_DIR`, `DATA_DIR`, `WORKFLOW_FILES` dict (stage → workflows/*.json path, incl. per-arch image_first/second, image_third, image_detail, video_*, wan_*, ltx_chain, edit_*, sam_segment, bg_remove, preprocess_*), `CUSTOM_WORKFLOWS_FILE`, bundled importable templates (*.sbwf.json). The stage→file registry.
- `app/workflow.py` — ✅ read: the graph-transform core. `load_workflow(stage)` (bound user workflow OR bundled JSON), `apply_param_map(graph, stage, p)` (injects params via PARAM_MAP or user bindings; `lora_stack` special-cased via `fill_lora_stack_node` into CR LoRA Stack), `fill_lora_stack_node`, `strip_krea2_control`, `strip_controlnet` (union-ControlNet strip-when-absent), `build_regions` (masked/ConditioningSetMask regional prompting, node 900+), `build_attention_couple` (AttentionCouplePPM, node 960+), `build_detailers` (per-character DetailerForEach detail pass, node 700+, THIS SESSION), `_pval` helper.
- `app/param_maps.py` — ✅ read: `PARAM_MAP` = per-stage {param → [(node_id, section, field)]}. `_BASE_PARAMS`, IMAGE_FIRST/SECOND(_arch)/THIRD, image_detail (reuses IMAGE_SECOND), video/wan/edit/preprocess maps, `REQUIRED_ROLES`. The node-id contract per stage.
- `app/models.py` — ✅ read: Pydantic request models — `StageParams` (seed, dims, prompts, checkpoint, model_arch, steps/cfg/sampler, resolved_prompt, lora_stack, regions, background_prompt, attention_couple, detail_regions [this session], depth/pose/canny_image + strengths + windows, latent/input filenames…), `RunPayload`, `EditParams`, etc.
- `app/comfy_client.py` — 📝 known: ComfyUI HTTP client — `queue_prompt(client, url, graph, client_id, preview_method)`, `poll_for_images`, history fetch. ⚠ verify exact functions.
- `app/utils.py` — 📝 known: header helpers (`comfyui_from_header`, `client_id_from_header`, `preview_method_from_header`), `ensure_seed` (resolve -1 → real seed). ⚠ verify.
- `app/storage.py` — 📝 known: server-side persistence into `DATA_DIR` (custom workflows JSON, feature-slot bindings). Memory notes a "DATA_DIR fix". ⚠ read.
- `app/media.py` — ⚠ TODO: media cache (the `data/media_cache/*.mp4` hash-named cache; download/serve ComfyUI outputs). Read.
- `app/custom_workflows.py` — ⚠ TODO: app-mode custom-workflow import model/logic (schema, storage). Pairs with `routes/custom_workflows.py`. Read.
- `app/feature_workflows.py` — ⚠ TODO: feature-slot workflow binding logic (bind a user workflow to a feature/stage; `get_active_binding`). Pairs with `routes/feature_workflows.py`. Read.
- `app/wan_svi_builder.py` — 📝 known: builds WAN SVI (Sequential Video Interpolation) chain graphs (segment/take tree, endframe nodes, node-2322 base/chain collision gotcha per memory). Read for detail.
- `app/ltx_chain_builder.py` — ⚠ TODO: builds LTX video chain graphs (`ltx_chain.json`). Read.

### backend/app/routes/ (FastAPI routers)

- `routes/__init__.py` — package marker (maybe router aggregation).
- `routes/queue.py` — ✅ read: `POST /api/queue` — the main image-gen queue. Uploads pose/depth/canny/region masks (`_upload_image_flexible`, SB_* prefixes), resolves seed, `apply_param_map`, `build_regions`/`build_attention_couple`, `strip_krea2_control`/`strip_controlnet`, queues. Returns prompt_id + resolved seed + `attention_couple_built`.
- `routes/refine.py` — ✅ read: `POST /api/refine`, `/api/refine/step2`, `/api/refine/step3` — re-run step1 to save latent → step2 (secondpass, arch-suffixed; swaps to `image_detail` when detail_regions present + illustrious; uploads detail masks; `build_detailers`) → step3 (thirdpass, upscale). Latent/image copy output→input helpers.
- `routes/preprocess.py` — ✅ read: `POST /api/preprocess/{pose|depth|lineart|canny}` (controlnet_aux via preprocess_*.json), `POST /api/video/vid2vid`. Swappable-workflow pattern.
- `routes/sam.py` — 📝 known (partial read): `_upload_image_flexible(client, url, prefix)` (data:/view/http → ComfyUI input filename), SAM3 segment endpoint (sam_segment.json, per-instance RGBA cutouts). Read fully.
- `routes/run.py` — ⚠ TODO: likely a generic run/queue endpoint or legacy. Read.
- `routes/video.py` — ⚠ TODO: video generation endpoints (single/transition/wan svi chains/showcase). Read.
- `routes/edit.py` — ⚠ TODO: edit endpoints (inpaint/instruct/camera/outpaint via edit_*.json). Read.
- `routes/export.py` — ⚠ TODO: export (Ren'Py? storyboard export?). Read.
- `routes/history.py` — ⚠ TODO: ComfyUI history proxy / job results. Read.
- `routes/interrupt.py` — ⚠ TODO: interrupt/cancel a ComfyUI job. Read.
- `routes/media.py` — ⚠ TODO: media serving/caching endpoints (pairs with app/media.py). Read.
- `routes/proxy.py` — ⚠ TODO: HTTP proxy to ComfyUI (`/view`, uploads). `test_proxy_view.py` exists. Read.
- `routes/ws_proxy.py` — ⚠ TODO: WebSocket proxy to ComfyUI (progress/preview passthrough). Read.
- `routes/thumbnail.py` — ⚠ TODO: thumbnail generation/serving. Read.
- `routes/config.py` — ⚠ TODO: config/settings endpoints (get/set ComfyUI URL, Ollama, per-arch settings?). Read.
- `routes/system.py` — ⚠ TODO: system info/health (object_info passthrough? model lists?). Read.
- `routes/custom_workflows.py` — ⚠ TODO: custom-workflow import/list/bind endpoints. Read.
- `routes/feature_workflows.py` — ⚠ TODO: feature-slot binding endpoints. Read.

### backend/tests/ (pytest; run from G:\StoryBoard)

- `tests/test_regions.py` — ✅ read: build_regions v5 + build_attention_couple contract.
- `tests/test_detailers.py` — ✅ created this session: build_detailers contract.
- `tests/test_controlnet.py` — 📝 known: strip_controlnet per-arch contract.
- `tests/test_direct_path.py` — 📝 known: direct-path (resolved_prompt→29, lora_stack→90) contract.
- `tests/test_krea2.py` — ⚠ TODO: krea2 arch / strip_krea2_control tests. Read.
- `tests/test_sam_params.py` — ⚠ TODO: SAM param tests. Read.
- `tests/test_runtime_switch.py` — ⚠ TODO: bound-workflow runtime switch tests. Read.
- `tests/test_custom_workflows.py` — ⚠ TODO. Read.
- `tests/test_feature_workflows.py` — ⚠ TODO. Read.
- `tests/test_media.py` — ⚠ TODO. Read.
- `tests/test_proxy_view.py` — ⚠ TODO. Read.
- `tests/test_wan_svi_builder.py` — ⚠ TODO. Read.
- `tests/test_wan_svi_preview.py` — ⚠ TODO. Read.
- `tests/test_video_prompt_ctx.py` — ⚠ TODO (video_prompt.json num_ctx/truncation). Read.

---

## frontend/ (vanilla JS, no build step; scripts loaded in order by index.html with ?v= cache-busting)

- `frontend/index.html` — ✅ read (partial): the SPA shell + the ORDERED `<script src=...?v=N>` list (load order matters; bump ?v= on every change). Read fully to capture the exact module load order + current versions.
- `frontend/styles.css` — 📝 known: all styling (~6800+ lines; `.cb-*` composition builder, chips, panels…). ⚠ read structure.

### frontend/src/ (core, non-UI)

- `src/main.js` — ⚠ TODO: app bootstrap / init order. Read.
- `src/config.js` — ⚠ TODO: config (ComfyUI/API/Ollama URLs, defaults). Read.
- `src/state.js` — 📝 known: app state + persistence. `SB.state`, storyboardShots, IndexedDB (SB.db) load/save incl. `loadCompositionDraft/saveCompositionDraft/clearCompositionDraft` (bw_compdraft_<pid>). Read for full state shape.
- `src/storage.js` — ⚠ TODO: IndexedDB / localStorage wrapper (SB.db). Read.
- `src/api.js` — ⚠ TODO: backend fetch wrappers (`SB.getApiBaseUrl`, comfyHeaders, endpoints). Read.
- `src/comfy-ws.js` — ⚠ TODO: ComfyUI WebSocket client (progress/preview). Read.
- `src/jobs.js` — 📝 known: `SB.jobs.start(...)` job system (image/video/preprocess jobs; progress/preview/complete/error; refresh-resume). Read.
- `src/assets.js` — 📝 known: unified asset registry (`SB.assets.add`, gallery source). Read.
- `src/seed-data.js` — ⚠ TODO: seed/example entity data (test fixture `seedData.test.js`). Read.
- `src/showcase-data.js` — ⚠ TODO: showcase example data. Read.

### frontend/src/ui/ (UI modules — the bulk of the app)

- `ui/gen-helpers.js` — ✅ read: shared gen-param builder `SB._buildGenParams` (arch resolution, direct-path resolved_prompt + lora_stack, regions/AC/detail flags), `buildResolvedPrompt`, `buildLoraStackList`, `buildDetailRegions` (this session), `_runRefinement` (step 2/3), `_bestImage`, `normalizeImageFile`, meta helpers.
- `ui/shot-generate.js` — ✅ read: `SB.generateShotImage` (build params from a storyboard shot, regions/AC/detail assembly, queue, persist to shot.params + media), `_refineShotImage`, `_randomSeed`.
- `ui/composition-builder.js` — ✅ read (extensively; reverted this session): the shelf+stage shot builder — placements, per-actor pose/depth/canny/SAM masks, control-map composites (compositePoseMap/compositeRegionMasks/compositeControlMap/_maskPreview), stage chips (masks/attn couple/detail pass/body/face/hand/denoise), draft persistence, createShot. ~1900+ lines.
- `ui/mappings.js` — 📝 known: direct-path prompt vocabulary (BASE_QUALITY_PROMPT, COMP/ANGLE prompts, compAnglePrompt) + arch mappings. Read.
- `ui/shot-detail.js` — 📝 known: shot detail overlay (media steps, refine buttons, Composition tab `_compositionTabHtml`, `_shotHasComposition`). Read.
- `ui/storyboard-panels.js` — ⚠ TODO: storyboard/scene list + shot cards rendering. Read.
- `ui/entity-panels.js` — ⚠ TODO: entity library panels (styles/characters/locations/actions). Read.
- `ui/panels.js` — ⚠ TODO: panel framework/tabs. Read.
- `ui/entity-tools.js` — ⚠ TODO: entity CRUD/tools. Read.
- `ui/character-views.js` — ⚠ TODO: character views/sprites. Read.
- `ui/quick-gen.js` — 📝 known: quick-gen (per-entity image gen, random arch/selection). Read.
- `ui/image-detail.js` — ⚠ TODO: image detail/refine overlay for gallery/entities. Read.
- `ui/gallery.js` — ⚠ TODO: gallery view over the asset registry. Read.
- `ui/gen-progress.js` — 📝 known: centralized gen progress/preview painting (survives re-render/navigation). Read.
- `ui/shot-wan-svi.js` — ⚠ TODO: WAN SVI extend UI (filmstrip, segment/take tree, branch/panel/enhance). Big feature (see memory storyboard-svi-extend-ui). Read.
- `ui/shot-video.js` — ⚠ TODO: shot→video controls. Read.
- `ui/shot-edit.js` — ⚠ TODO: shot edit (inpaint/instruct/camera/outpaint) UI. Read.
- `ui/shot-quick-convert.js` — ⚠ TODO. Read.
- `ui/editor.js` — ⚠ TODO: image editor (mask draw for inpaint/outpaint?). Read.
- `ui/showcase.js` — ⚠ TODO: showcase feature (wan_showcase_*). Resume-poll per memory. Read.
- `ui/workshop.js` — ⚠ TODO: Workshop (composition-system-plan; Reference Workshop A→B, verb slots). CONFIRMED plan; partial impl. Read.
- `ui/training-tools.js` — ⚠ TODO: LoRA training tools (roadmap). Read.
- `ui/custom-workflows.js` — ⚠ TODO: custom-workflow import UI. Read.
- `ui/feature-workflows.js` — ⚠ TODO: feature-slot binder UI (visual binder). Read.
- `ui/settings.js` — ⚠ TODO: settings panel (ComfyUI/Ollama URLs, per-arch settings, checkpoints). Read.
- `ui/wildcard-io.js` — ⚠ TODO: wildcard import/export. Read.
- `ui/icons.js` — 📝 known: `SB.craftIcon(name, size)` inline SVG icons. Read for the icon set.
- `ui/dom.js` — ⚠ TODO: DOM helpers (esc, el builders). Read.
- `ui/forms.js` — ⚠ TODO: form helpers. Read.
- `ui/camera-control-3d.js` — ⚠ TODO: 3D camera control (roadmap 3D). Read.

### frontend/tests/ (node scripts; run `node frontend/tests/X.test.js`)

- `tests/multiChar.test.js` — ✅ read/edited: multi-character `_buildGenParams` + detailPass LoRA drop.
- `tests/detailRegions.test.js` — ✅ created this session: `buildDetailRegions`.
- `tests/directPath.test.js` — 📝 known: direct-path resolution.
- `tests/compositionDraft.test.js`, `tests/compositionTab.test.js` — 📝 known: composition draft persistence + Composition tab.
- `tests/builderStage.test.js` — 📝 known: builder stage geometry.
- `tests/archProfiles.test.js`, `archResolve.test.js`, `archSync.test.js`, `perArchSettings.test.js`, `profileEditor.test.js`, `readiness.test.js`, `sceneStyle.test.js` — ⚠ TODO: arch profile system tests. Read.
- `tests/quickgen.test.js`, `seedData.test.js`, `bookImageList.test.js`, `buildSheetCells.test.js` (pre-existing failure per memory), `jobResume.test.js`, `showcaseResume.test.js`, `wanLoraMapping.test.js`, `extractChainOutputs.test.js`, `customWorkflows.test.js`, `genProgress.test.js`, `featureWorkflows.test.js`, `workshop.test.js`, `sviExtend.test.js`, `shotWanVideo.test.js`, `trainingTools.test.js` — ⚠ TODO. Read.

---

## workflows/ (ComfyUI graphs — API format unless noted; read per-generation, no restart needed on edit)

Image (5 arches: illustrious[default/no-suffix], flux, anima, zimage, krea2):
- `image_firstpass.json` (+ `_flux/_anima/_zimage/_krea2`) — ⚠ TODO per-file: step-1 base gen per arch. illustrious read partially (union ControlNet nodes 210-242, CR LoRA 90, encode 29/27, CFGGuider 19, SaveLatent 200). Read each.
- `image_secondpass.json` (+ `_flux/_anima/_zimage/_krea2`) — ✅ read (illustrious): step-2 refine — LoadLatent 201 → LatentUpscaleBy 1.2 → SamplerCustomAdvanced (denoise 0.6, DetailDaemon) → VAEDecode 69 → FaceDetailer 71(hand)/86(face) → SaveImage 109. Others ⚠ TODO.
- `image_thirdpass.json` — ⚠ TODO: step-3 upscale (LoadImage 202 → upscale → SaveImage 79). Read.
- `image_detail.json` — ✅ created this session: per-character detail pass — LoadLatent 201 → VAEDecode 69 → ImageScaleBy 2× (70) → FaceDetailer templates 71/86 (replaced by build_detailers) → SaveImage 109.
- `image.json` — ⚠ TODO: legacy/single-pass image workflow? Read.

Video / WAN / LTX:
- `video_prompt.json` — 📝 known: Ollama prompt generation (think off, num_ctx configurable; truncation fix node 7/8). Read.
- `video_single.json`, `video_transition.json` — ⚠ TODO: single-clip / A→B transition video. Read.
- `wan_svi_segment.json`, `wan_svi_chain_2shot.json`, `wan_svi_chain_3shot.json`, `wan_svi_chain_segment.json` — ⚠ TODO: WAN SVI segment + multi-shot chains. Read.
- `wan_showcase_1st.json`, `wan_showcase_2nd.json` — ⚠ TODO: showcase 2-stage. Read.
- `WanImageToVideoSVIProFLF_KSampler_(Advanced).json` — ⚠ TODO: WAN SVI Pro FLF base workflow (source for wan_svi_builder). Read.
- `ltx_chain.json` — ⚠ TODO: LTX video chain. Read.

Edit:
- `edit_inpaint.json`, `edit_instruct.json`, `edit_instruct_nolora.json`, `edit_camera.json`, `edit_outpaint.json` — ⚠ TODO: edit ops. Read each.

Preprocess / SAM / bg:
- `preprocess_pose.json` — ✅ read: DWPreprocessor (resolution 1024) → SaveImage.
- `preprocess_depth.json`, `preprocess_lineart.json`, `preprocess_canny.json` — 📝 known: controlnet_aux preprocessors. ⚠ read node specifics.
- `sam_segment.json` — ✅ read: SAM3_Detect (concept prompt + points) → InvertMask → JoinImageWithAlpha → RGBA cutouts.
- `bg_remove.json` — ⚠ TODO: background removal. Read.

Templates (bundled importable *.sbwf.json — definition JSONs for the custom-workflow import system):
- `templates/preprocess_pose.sbwf.json`, `preprocess_depth.sbwf.json`, `preprocess_lineart.sbwf.json`, `preprocess_canny.sbwf.json`, `bg_remove.sbwf.json` — ⚠ TODO: importable template definitions. Read.

---

## docs/ (existing repo docs — summarize each into 02_PROJECT_HANDOVER.md)

- `docs/handover-2026-07-05.md` — ✅ known: latest session handover (composition draft persistence, AC self-report flag, Composition tab, anima AC gated off, chip overlap fix, style-frozen fix, char LoRAs global). Chains to 07-04.
- `docs/handover-2026-07-04.md` — 📝 known: chains to 07-03 (BW retirement / direct-path, per-arch overhaul). Read fully.
- `docs/handover-2026-07-03.md` — ⚠ TODO. Read fully.
- `docs/composition-control-plan.md` — ✅ read: CONFIRMED plan for structural control (union ControlNets illustrious→zimage→flux, depth+pose+canny) + masked prompting; anima LLLite; krea2 depth. Mostly NOT yet implemented.
- `docs/composition-system-plan.md` — 📝 known: CONFIRMED Shot Workshop plan (verb slots, PREP→EXTRACT→STAGE→SHOOT→DIRECT, Reference Workshop A→B). Read fully.
- `docs/architecture-review-2026-07.md` — ⚠ TODO. Read (likely a broad architecture snapshot — high value for the handover).

---

## Agent memory (NOT in the repo — lives in the agent's memory store; transcribe into 02_PROJECT_HANDOVER.md so it survives)

The agent's persistent memories cover: seed convention, file-tools-only rule, git-user-terminal-only, universal job resume, retire-variants, base-model overhaul, live-preview-survives-rerender, public-release + installer direction, SVI extend UI, SVI endframe, headless render recipe, custom workflows system, UI philosophy, Shot Workshop plan, SAM3 split, krea2 arch, per-actor controlnets, composition control plan, attention couple, BW retired, regional-lora-detailer, control-frame-coherence (reverted), fredrik-comm-style. These are indexed in `02_PROJECT_HANDOVER.md` §"Design decisions" and §"Memory/doc index".
