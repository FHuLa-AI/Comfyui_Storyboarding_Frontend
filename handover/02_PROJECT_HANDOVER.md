# StoryBoard — Master Handover

Read this top-to-bottom for the mental model. Per-file exhaustive detail lives in
`handover/detail/*.md` (referenced throughout). The complete file list is
`01_FILE_INVENTORY.md`. The critical backlog is §8.

---

## 1. Fresh-setup checklist (quick)

1. Install ComfyUI (this project uses `G:\ComfyUI-Easy-Install\ComfyUI-Easy-Install\ComfyUI`, ComfyUI v3 node API) + all custom node packs in §4 + the model files in §4.
2. Install Ollama (for prompt writing) with a local model; note its URL.
3. Backend: `python -m venv .venv`; `pip install -r backend/requirements.txt` (note: reqs are UNPINNED — see §4 for the real dep set); run `backend/run_backend.bat` (or `.sh`) → uvicorn on **port 9000**, ComfyUI expected at `http://127.0.0.1:8188` (env `COMFYUI_URL`).
4. Frontend: no build step. The backend serves it at `http://127.0.0.1:9000/`. Scripts load in the exact order in `index.html` (40 tags, `?v=` cache-bust).
5. Copy `workflows/*.json` (ComfyUI graphs) — these drive generation.
6. In the app Settings, set ComfyUI URL, Ollama URL/model, and per-arch settings/checkpoints.
7. Work §8 (unfinished) as the backlog.

---

## 2. What StoryBoard is

A **local, single-user desktop-web tool for making illustrated storyboards / visual
novels** by driving a local ComfyUI install. The user builds a library of reusable
**entities** (styles, characters, locations, actions — "wildcards" with tags and
parent/child inheritance), composes **shots** on a stage, and generates images
(5 model architectures) and videos (WAN / LTX) from them, plus edits (inpaint /
instruct / camera / outpaint).

**Design philosophy (memory `storyboard-ui-philosophy`):** "Nintendo-class" direct
manipulation — verbs not tools, canvases not forms; the bar is "an 11–13-year-old
can draw out the shot." **Public release (memory `storyboard-public-release`):** it
is being prepared for GitHub release for others to run on their own models/hardware,
so prefer portable defaults + configurable settings; the plan is an **installer**
that fetches the required custom nodes + models (so features may assume deps exist —
don't gate features behind "node might be missing").

---

## 3. Tech stack & runtime

- **Frontend:** vanilla JS, no framework, no build. Global namespace `window.SB`.
  ~70 files (`frontend/src/*.js` core, `frontend/src/ui/*.js` UI, `frontend/tests/*.js`
  standalone Node tests). Styling in one `styles.css` (~7400 lines). Three.js r128
  (CDN) for the 3D camera widget. IndexedDB (`StoryBoardDB` / `kv` / v1) for
  persistence, with localStorage migration/fallback. Detail: `detail/frontend_core.md`.
- **Backend:** FastAPI + uvicorn (port **9000**), Python. Thin ComfyUI orchestrator:
  loads workflow JSONs, injects params, queues to ComfyUI, proxies `/view` + progress
  WebSocket, caches media. ~28 `.py` files. Detail: `detail/backend_core.md`,
  `detail/backend_routes.md`.
- **Generation engine:** a local **ComfyUI** install (v3 node API). All actual
  diffusion runs there; StoryBoard builds/patches the graphs. Detail: `detail/workflows.md`.
- **Prompt writing:** **Ollama** (LLM) via `video_prompt.json` (think off, `num_ctx`
  configurable; a truncation fix lives in that workflow's nodes 7/8).
- **Persistence:** browser IndexedDB (project-scoped keys, `bw_` prefix). No server DB;
  the backend `data/` holds only a media cache + custom-workflow/binding JSON.

Data flow (image): entity selection → `SB._buildGenParams` (gen-helpers.js) builds a
**direct-path** payload (`resolved_prompt` text + literal `lora_stack`) → `POST /api/queue`
(stage `image_first_<arch>`) → backend uploads control maps/masks, resolves seed,
`apply_param_map`, `build_regions`/`build_attention_couple`, strips optional branches,
queues to ComfyUI → the `SB.jobs` system tracks progress over the WS proxy → outputs
land in `SB.assets` + the shot's media map. Refine = step 2 (secondpass) + step 3
(thirdpass upscale). Full pipeline: `detail/frontend_ui_generation.md`.

---

## 4. Environment & dependencies (CRITICAL for a fresh rebuild)

### Backend Python deps
`backend/requirements.txt` is **unpinned and minimal**: `fastapi`, `uvicorn[standard]`,
`httpx`, `websockets`, `Pillow`. The working `.venv` also has: `pydantic` (+ pydantic-core),
`python-dotenv`, `starlette`, `anyio`, `httpcore`, `h11`, `httptools`, `watchfiles`,
`click`, `colorama`, `certifi`, `idna`. Pin these for a reproducible build.

### ComfyUI custom node packs required (aggregated from every workflow — see `detail/workflows.md` for the per-workflow breakdown)
- **ComfyUI-Impact-Pack** (+ **Impact-Subpack** for `UltralyticsDetectorProvider`) — FaceDetailer, DetailerForEach, BboxDetectorSEGS, MaskToSEGS, ImpactSegsAndMask, SAMLoader. Used by secondpass detailers + the regional detail pass.
- **ComfyUI-ppm** — `AttentionCouplePPM` (regional hard separation, illustrious only).
- **comfyui_controlnet_aux** — `DWPreprocessor` (pose), DepthAnything, canny, lineart preprocessors.
- **ComfyUI_Comfyroll_CustomNodes** — `CR LoRA Stack` (node 90) + `CR Apply LoRA Stack` (node 37).
- **rgthree-comfy** — `Seed (rgthree)`, Anything Everywhere, Fast Groups Bypasser, Bookmark.
- **ComfyUI-Easy-Use** — `easy cleanGpuUsed`.
- **ComfyUI_ADV_CLIP_emb** (BlenderNeko) — `BNK_CLIPTextEncodeAdvanced` (encoders 29/27/30/28).
- **ComfyUI-DetailDaemon** — `DetailDaemonSamplerNode` (secondpass).
- **ComfyUI-KJNodes**, **comfyui-essentials**, **ComfyMath**, **ComfyUI-Searge**, **JPS nodes**, **WAS node suite**, **pysssss (WD14Tagger)** — misc utility nodes in various graphs.
- **ComfyUI-WanVideoWrapper** (kijai) — WAN SVI (segment + chain-resume path).
- native **WanImageToVideoSVIProFLF** nodes — the other WAN path (2shot/3shot + the reference workflow).
- **ComfyUI-GGUF** — GGUF WAN unet loading.
- **ComfyUI-LTXVideo** — LTX-2.3 video (single/transition/chain).
- **ComfyUI-VideoHelperSuite (VHS)** — video IO.
- **ComfyUI-Fill-Nodes**, **RES4LYF/ClownSampler**, **LayerStyle** — sampler/util nodes seen in video/edit graphs.
- **Krea2 control-LoRA nodes (facok comfyui-krea2-controlnet)** — `Krea2Control*` (krea2 depth).
- **SAM 3** nodes — `SAM3_Detect` (subject masking; needs `sam3.1_multiplex_fp16` checkpoint + updated ComfyUI).
- **Ollama** node — prompt writing.
- **StoryBoard's OWN custom node: `BranchingWildcardNode`** — the legacy prompt-assembly node. **Still used by VIDEO paths; retired for image arches (direct path).** This node must ship with the project. (VERIFY: its source location — likely a ComfyUI custom node folder, NOT in this repo tree; confirm and include it in the fresh setup.)

> ⚠ Several image firstpass workflows carry ControlNet branches with **placeholder /
> "VERIFY" filenames** (e.g. a truncated `iffusion_pytorch_model_promax`, `example.png`
> LoadImage inputs, z-image missing a `vae` wire). See §8 + `detail/workflows.md`.

### Model files (per arch + control + video + edit)
- Checkpoints: illustrious/SDXL (`illustrij_v13` / `rustoriousIL_v10`), Z-Image Turbo (`z_image_turbo_bf16`), FLUX.1-dev (`flux1-dev`), Anima/Lumina-Image-2.0 (`anima-base-v1.0`), Krea 2 (`krea2_turbo_fp8`).
- ControlNet: `xinsir/controlnet-union-sdxl-1.0` (ProMax) for illustrious; dedicated OpenPose CN `illustriousXL_v10_OPENPOSE`; z-image/flux union CN (not fully wired); krea2 depth control-LoRA (facok pack).
- Detectors: `bbox/face_yolov8n_v2.pt`, `bbox/hand_yolov8n.pt` (secondpass); `face_yolov8m`/`hand_yolov8s` referenced in the reference workflow; SAM (`sam_vit` / `sam3.1_multiplex_fp16`).
- Video: WAN unets (GGUF + safetensors — the reference file loads both; VERIFY which), LTX-2.3 model + audio + RTX super-res.
- Edit: Qwen-Image-Edit (all `edit_*` graphs are Qwen variants differing only by LoRA stack).
- LoRAs: per-entity image LoRAs (CR LoRA Stack), WAN LoRAs, edit LoRAs.

### ComfyUI + node API
ComfyUI must be a **v3-node-API** build. AC (ppm) and SAM3 need recent ComfyUI.

---

## 5. Architecture & data flow (deeper)

- **Entities / arch profiles** (`state.js`, `entity-tools.js`, `mappings.js`,
  `gen-helpers.js`): Styles = a flat form carrying `modelArch` + `checkpoint`.
  Characters/locations/actions = arch-neutral `canonical` + per-arch `profiles[]`
  (each with prompt desc + image LoRAs + negativeAdd). `resolveLibsForArch` resolves
  the active style's arch against every entity: image LoRAs are HARD-excluded on
  arch mismatch, prompt text SOFT-falls-back (profile → canonical → default). Tags +
  parent/child (`parentId`/`childTags`) give inheritance. (The old `variants` array is
  being retired — memory `storyboard-retire-variants`.)
- **Direct path** (memory `storyboard-bw-retired`, 2026-07-04): image prompts are
  assembled in the frontend as `resolved_prompt` (→ encode node 29) + a literal
  `lora_stack` (→ `CR LoRA Stack` node 90). The old server-side `BranchingWildcard`
  node is retired for images; video paths still use BW. `test_direct_path.py` +
  `directPath.test.js` are the contract.
- **The five image arches** share a node-id contract: positive encode **29**, negative
  **27**, `CR Apply LoRA Stack` **37**, `CR LoRA Stack` **90**, VAE **85/83:2**,
  SaveImage **110/109/79** (step 1/2/3), SaveLatent **200**, LoadLatent **201**,
  LoadImage(step3) **202**. Per arch there's `image_firstpass_<arch>.json` +
  `image_secondpass_<arch>.json`; `image_thirdpass.json` is shared. krea2 is the
  outlier (plain KSampler 61, depth control-LoRA). Full contract: `detail/workflows.md`.
- **Regional / multi-character** (`composition-builder.js` + `workflow.py` +
  `queue.py`): placed characters become masked regions. Three separation modes:
  **Attention Couple** (`build_attention_couple`, AttentionCouplePPM, illustrious
  ONLY — crashes on anima/z-image in `get_mask_aabb`), **masked prompting**
  (`build_regions`, native ConditioningSetMask, model-agnostic), and the
  **per-character detail pass** (`build_detailers` + `image_detail.json`, refine
  step 2 — THIS SESSION). Character LoRAs are applied GLOBALLY (per-region masked-hook
  LoRA never took effect under AC).
- **Backend routers** (`detail/backend_routes.md`): `/api/queue` (main image gen),
  `/api/refine[/step2|/step3]`, `/api/preprocess/{pose,depth,lineart,canny}`,
  `/api/video/*` (single/transition/wan-svi/showcase/vid2vid), `/api/edit/*`,
  SAM segment, `/api/export`, ComfyUI proxies (`/view`, streaming view, thumbnail,
  WS), history, interrupt, config, system, custom-workflows, feature-workflows.
- **Jobs + progress** (`jobs.js`, `comfy-ws.js`, `gen-progress.js`): one shared
  ComfyUI WS multiplexes all jobs; progress/preview is painted by a DOM-free projector
  that survives panel re-renders; **universal refresh-resume** re-attaches to an
  in-flight ComfyUI job after a reload (memory `universal-job-resume`).
- **Video** (`shot-video.js` current; `shot-wan-svi.js` legacy): the CURRENT WAN SVI
  model is a **segment/take TREE** (`shot._sviSegments`, `parentId`, base = null-parent
  root, redo/new-take = sibling fork, active chain = root→leaf) with per-segment
  end-frame stills + a decoupled LLM enhance ref (memory `storyboard-svi-extend-ui`,
  `storyboard-svi-endframe`). Two WAN node stacks coexist (kijai WanVideoWrapper vs
  native SVI Pro FLF). Video diffusion itself is **LTX-2.3**. Detail:
  `detail/frontend_ui_video_workflows.md`.
- **Custom / feature workflows** (`custom_workflows.py`, `feature_workflows.py`,
  `feature-workflows.js`, `custom-workflows.js`): users can import ComfyUI workflows
  (`.sbwf.json` = `{name, description, graph, inputs[], outputs[]}`) and bind them to
  feature slots / stages. The runtime switch (using a bound workflow at generation
  time) is **partly shipped**: bindings persist + validate + mark "ready", but the
  docstrings state runtime routing "lands in the next phase" for feature slots (see §8).

---

## 6. Feature catalog (state)

- **Entity library + wildcards + tags + parent/child** — ✅ working.
- **Per-arch render profiles (5 arches)** — ✅ working; overhaul mostly done (memory `storyboard-base-model-overhaul` notes remaining bits).
- **Direct-path image gen (resolved_prompt + lora_stack)** — ✅ working (BW retired for images).
- **Quick-gen (per-entity)** — ✅ working.
- **Storyboard / scenes / shot cards** — ✅ working.
- **Composition builder (shelf+stage, placements, poses)** — ✅ working (shot builder v2).
- **Per-actor SAM masks + pose/depth/canny control maps** — ✅ working (memory `storyboard-per-actor-controlnets`); SAM3 split for cutouts (memory `storyboard-sam3-split`).
- **Attention Couple regional (illustrious)** — ✅ working/confirmed; anima/z-image ❌ unsupported.
- **Masked prompting (ConditioningSetMask)** — ✅ working (model-agnostic).
- **Regional per-character detail pass (LoRA isolation)** — 🟡 implemented this session (`build_detailers` + `image_detail.json`), NOT yet live-confirmed; phase-1 LoRA-drop is experimental.
- **Refine step 2 / step 3 (upscale)** — ✅ working.
- **Structural control (union ControlNet per arch)** — 🟡 PARTIAL: illustrious partial (placeholder/VERIFY filenames), z-image/flux placeholders, anima needs LLLite weights, krea2 depth-only shipped. See §8 + `composition-control-plan.md`.
- **Shot Workshop (verb slots, Reference Workshop A→B)** — 🟡 PARTIAL: phase A (workshop.js verb bench: Change/Re-angle/Erase/Extend/Cut out/Split) present; later STAGE/SHOOT/DIRECT phases planned. See `composition-system-plan.md`.
- **WAN SVI video (segment/take tree, extend, end-frame)** — ✅ working (current path in shot-video.js); legacy board path in shot-wan-svi.js.
- **LTX video (single / transition / chain)** — ✅ working.
- **Showcase (2-stage, resume-poll)** — ✅ working.
- **vid2vid** — 🟡 needs a user-supplied/bound workflow.
- **Edit (inpaint / instruct / camera / outpaint — Qwen)** — ✅ working (all Qwen variants).
- **Background removal** — ✅ working (bg_remove).
- **Preprocessors (pose/depth/canny/lineart)** — ✅ working (controlnet_aux).
- **Custom-workflow import (.sbwf) + templates** — ✅ working.
- **Feature-slot binding + visual binder** — 🟡 PARTIAL: bind/validate/save works; runtime routing "next phase" for slots (chain-builder slots store-only).
- **Ollama prompt writing (video_prompt)** — ✅ working (with num_ctx/truncation fix).
- **Export (Ren'Py manifest / storyboard export)** — 📝 present (assets.js Ren'Py manifest, routes/export.py) — verify completeness.
- **Gallery + unified asset registry** — ✅ working.
- **LoRA training tools** — 🟡 EARLY: `training-tools.js` = dataset prep only (roadmap).
- **3D camera control** — 🟡 EARLY: `camera-control-3d.js` = a Three.js widget tied to an 8×4×3 LoRA preset grid (roadmap).
- **Installer** — ❌ NOT started (planned; fetches nodes + models).

---

## 7. Design decisions & conventions (transcribed from agent memory — these don't ship with the repo)

- **Seed convention:** `-1` means "randomize", resolved EXPLICITLY server-side per call (plain-KSampler archs like krea2 reject negative seeds); `/api/queue` echoes the resolved seed. Note there are **three** resolvers (`ensure_seed` 31-bit; edit `random 2^53-1`; video `_SEED_MAX 2^50-1` for rgthree). Memory `seed-randomization-convention`.
- **`?v=` cache-bust:** bump the `?v=N` on every changed frontend file in `index.html` or the browser serves stale code.
- **Restart matrix:** frontend change → hard-refresh; backend `.py` change → restart backend; workflow JSON edit → no restart (read per-generation); new ComfyUI custom node → restart ComfyUI.
- **File-tools-only (agent working rule):** the current mount serves TRUNCATED reads of large project files to the sandbox — edit/verify with the file tools (Read/Edit/Write/Grep/Glob), NEVER bash-read project files, and **NEVER `git checkout`** (the last commit can be days old → wipes uncommitted work). Memories `file-tools-only-no-bash-on-project`, `storyboard-git-user-terminal-only`. (This mount problem is the reason for the fresh project.)
  - **Update 2026-07-06 (REPRODUCED — refined):** the truncation is real but specific to **files freshly written/edited this session**: bash sees them cut at a stale size (e.g. a 7.4KB test served as its first 6391 bytes, a 99.5KB source as 98200 bytes, sometimes NUL-padded to the new length), and it does NOT heal within minutes. Files untouched in the current session read byte-identical (that's what the earlier "did not reproduce" check measured — it only tested old files). Practical workflow: author with file tools; to verify, `cp` the mount file into the sandbox, find the cut point, append the missing tail (known from a file-tools Read) via heredoc, then run. (Side note: bash can read/write/append on the mount but can't `rm` without a folder delete-grant — a permission tier, not truncation.)
- **Direct path parity** (memory `storyboard-bw-retired`): resolved_prompt covers quality/style/comp/angle/chars/action/location/expression/extra; `desc2` (video desc) is deliberately EXCLUDED from image prompts.
- **Live preview survives re-render** (memory): keep per-item gen progress/preview in a module map, not the DOM.
- **Public-release portability + installer** (memory `storyboard-public-release`): avoid hardware-specific tuning; assume deps present (installer fetches them); don't add strip-when-absent branches purely for portability.
- **Communication with Fredrik** (memory `fredrik-comm-style`): no ego-stroking/flattery/over-apology; be direct; own mistakes in one line.
- **AttentionCouplePPM contract** (memory `storyboard-attention-couple`): schema declares only model/base_cond/base_mask (region cond_N/mask_N added by JS but API works); `num_conds` counts base_cond; masks must cover every pixel (InvertMask union). A single merged character = AC didn't engage. `/api/queue` returns `attention_couple_built`.
- **node-2322 collision (WAN SVI):** base uses `ImageFromBatch+`, chain uses `LoadLatent` at the same id — a known gotcha in the chain builder.
- **Composition draft persistence:** in-progress shot persists to `SB.db` key `bw_compdraft_<pid>` (debounced 400ms; `_sanitizeDraft` clears transient fields).

---

## 8. UNFINISHED / IN-PROGRESS / ABANDONED / NOT-STARTED (the backlog)

**Confirmed plans, largely NOT implemented:**
- **Structural control across arches** (`docs/composition-control-plan.md`, CONFIRMED): union ControlNet depth+pose+canny for illustrious → z-image → flux; anima ControlNet-LLLite; krea2 pose/canny. Current: only krea2 depth control-LoRA shipped; illustrious union CN branch present but with **placeholder/"VERIFY" filenames** (truncated ProMax name, `example.png` inputs); z-image apply node **missing its `vae` wire**; flux not wired; anima gated on **untrained LLLite weights**. 5 open decisions in that doc (JSON-embedded vs `_ctrl` file; pose auto-derive; mask source priority; expose per-map strength; train anima weights).
- **Shot Workshop / composition system** (`docs/composition-system-plan.md`, CONFIRMED): PREP→EXTRACT→STAGE→SHOOT→DIRECT verb pipeline. Phase A (Reference Workshop verb bench) present in `workshop.js`; STAGE/SHOOT/DIRECT phases (verb slots, model-agnostic composition) largely planned.

**In progress / experimental:**
- **Regional per-character detail pass** (this session): `build_detailers` + `image_detail.json` shipped + unit-tested, **not yet live-confirmed by Fredrik**. The phase-1 "drop global character LoRAs when detail pass runs" is an experiment (gen-helpers `detailPassActive`). Live schema of the Impact nodes was inferred (see `storyboard-regional-lora-detailer` memory) — verify on a real queue.
- **Control-frame-coherence (composition builder)**: a whole rabbit hole was tried this session and **REVERTED**. Generation is correct; the ONLY real bug is DISPLAY-only — the draggable stage skeleton `poseCutUrl <img>` (`.cb-placed`) renders at a different geometry than the mask overlay, so the *preview* looks off. Fix ONLY the skeleton `<img>`; do NOT touch `_cropN`/mask/composites. Memory `storyboard-control-frame-coherence` (marked reverted).
- **Retire `variants` array** → parentId/childTags (memory `storyboard-retire-variants`): in progress.
- **Base-model overhaul** (memory): mostly done, some remaining.
- **Feature-slot runtime routing**: bindings persist/validate/"ready" but are NOT executed at generation time yet ("next phase"). Chain-builder slots (LTX chain, WAN SVI) are store-only.

**Pending cleanups / known-stale:**
- **Legacy settings-section retirement**: DONE (verified 2026-07-06). The "Image Workflow
  Nodes"/"Output Nodes" sections were already removed 2026-07-04 (guarded by
  `sceneStyle.test.js`); `compositions`/`angles` (Path Tokens) and `imgCheckpoint` are
  still consumed (gen-helpers/shot-video/training-tools; mappings.js legacy fallback) so
  they stay. Only the stale "BW path generation" hint text was updated.
- **`buildSheetCells.test.js`**: PRE-EXISTING FAILURE — the refsheet expectations are stale (source now has a dedicated `apose` cell + merged multi-view angles; the test still expects a `front`/`isFront` cell + old count). Fix the test to match `entity-tools.js` `_sheetSpec("refsheet")`.
- **README is stale**: still documents BranchingWildcard as the live image path (it's retired for images), and self-contradicts on the feature-workflow runtime switch ("next milestone" vs "live at runtime"). Rewrite for the fresh project.
- **Two `WAN_SVI_DEFAULTS`**: `config.py` (older megapixels/length-41) vs `wan_svi_builder.py` (kijai template, length 81 / 1280×720) — reconcile.
- **WAN reference workflow** loads BOTH GGUF and safetensors WAN unets — ambiguous; pick one.

**Roadmap (phases 7–10, `docs/architecture-review-2026-07.md` + memory `storyboard-ui-philosophy`):**
- Phase 7 runtime workflow switch — partial (feature slots).
- Phase 8 LoRA training — early (`training-tools.js` = dataset prep only).
- Phase 9 3D — early (`camera-control-3d.js` widget only).
- Phase 10 installer — NOT started.

**Arch-specific gaps:**
- Anima Attention Couple — unsupported (ppm cosmos mask-shape bug).
- z-image / flux ControlNet — placeholder filenames, no dedicated OpenPose CN / VAE treatment (illustrious got the real ProMax + dedicated OpenPose + `vae [83,2]`).

---

## 9. Known bugs & gotchas

- **The mount truncation** (reason for the fresh project): the agent sandbox reads project files truncated over the bash mount; use file tools; don't bash-read. **[Update 2026-07-06: REPRODUCED, refined — affects files freshly written/edited in the current session (served at a stale size / NUL-padded, doesn't heal within minutes); session-untouched files read byte-identical. See §7 for the verification workflow.]**
- **AC crashes on anima/z-image** (`get_mask_aabb` "too many values to unpack") — gated to illustrious.
- **node-2322 base/chain collision** in the WAN SVI builder (see §7).
- **showcase WS-complete unreliable** → falls back to ComfyUI history polling (25 min / 6 h timeouts).
- **system-ping** was hitting `/system` (always 502) — fixed to `/system_stats`.
- Detailer masks: builder silhouettes are at a different resolution than the second-pass image; `ImpactSegsAndMask` needs same-size masks (handled in `build_detailers` via `ImageScale`) — see `storyboard-regional-lora-detailer` memory.

---

## 10. Index of source docs + agent memories (transcribe/keep)

**Repo docs** (digested in `detail/repo_docs_digest.md`): `README.md`,
`docs/architecture-review-2026-07.md`, `docs/composition-system-plan.md`,
`docs/composition-control-plan.md`, `docs/handover-2026-07-03/-04/-05.md`.

**This handover's detail appendices** (`handover/detail/`):
`repo_docs_digest.md`, `backend_routes.md`, `backend_core.md`, `workflows.md`,
`frontend_core.md`, `frontend_ui_generation.md`, `frontend_ui_video_workflows.md`,
`frontend_tests.md`.

**Agent memories** (NOT in the repo — the durable knowledge; each is transcribed
above where relevant): seed-randomization-convention, file-tools-only-no-bash-on-project,
storyboard-git-user-terminal-only, universal-job-resume, storyboard-retire-variants,
storyboard-base-model-overhaul, live-preview-survives-rerender, storyboard-public-release,
storyboard-svi-extend-ui, storyboard-svi-endframe, headless-render-recipe,
storyboard-custom-workflows, storyboard-ui-philosophy, storyboard-shot-workshop-plan,
storyboard-sam3-split, storyboard-krea2-arch, storyboard-per-actor-controlnets,
storyboard-composition-control-plan, storyboard-attention-couple, storyboard-bw-retired,
storyboard-regional-lora-detailer, storyboard-control-frame-coherence (reverted),
fredrik-comm-style.

---

## 11. What to VERIFY when rebuilding (open questions surfaced during documentation)

- The `BranchingWildcardNode` custom node source location (used by video paths; must ship).
- The real ControlNet model filenames for illustrious union CN (current JSON name looks truncated) + wire z-image's missing VAE.
- Which WAN unet (GGUF vs safetensors) the SVI reference path should use.
- Reconcile the two `WAN_SVI_DEFAULTS`.
- Confirm `routes/export.py` export target (Ren'Py?) is complete.
- Pin `requirements.txt`.
- Fix `buildSheetCells.test.js` to current refsheet spec.
