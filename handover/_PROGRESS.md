# Handover build — progress / resume tracker

Update this every session. `01_FILE_INVENTORY.md` marks each file ✅/📝/⚠.
Goal: turn every ⚠ into ✅ (read + accurately documented), then finish
`02_PROJECT_HANDOVER.md`.

## Done
- [x] Enumerate every file (01_FILE_INVENTORY.md) — complete tree captured.
- [x] Folder skeleton (00_START_HERE, 01_FILE_INVENTORY, _PROGRESS).
- [x] Repo docs + all 3 handovers + 2 plan docs digested → `detail/repo_docs_digest.md`.
- [x] EVERY backend router documented → `detail/backend_routes.md`.
- [x] EVERY backend core module + backend tests documented → `detail/backend_core.md`.
- [x] EVERY workflow JSON documented + required-node-pack list → `detail/workflows.md`.
- [x] Frontend core + shell (index.html script order, state, jobs, ws, api, storage, styles structure) → `detail/frontend_core.md`.
- [x] Frontend generation UI (gen-helpers, shot-generate, composition-builder, entities, storyboard…) → `detail/frontend_ui_generation.md`.
- [x] Frontend video/edit/workshop/workflow UI → `detail/frontend_ui_video_workflows.md`.
- [x] EVERY frontend test documented → `detail/frontend_tests.md`.
- [x] Master narrative `02_PROJECT_HANDOVER.md` (overview, tech stack, ENV/deps incl. ~30 node packs + models, architecture, feature catalog+state, design decisions, UNFINISHED backlog §8, known bugs, roadmap, doc/memory index, verify list).

## Remaining (lower priority / verification)
- [ ] Reconcile `01_FILE_INVENTORY.md`'s ⚠ markers — every ⚠ file was in fact READ and documented in a `detail/*.md`; the inline TODO tags are now superseded by those appendices (a future pass can flip them to ✅ with a detail-file pointer per file, if desired).
- [ ] Optional: verify the open items in `02_PROJECT_HANDOVER.md` §11 against the live ComfyUI (BranchingWildcardNode source, ControlNet filenames, WAN unet choice, export target).

## Original TODO list (kept for reference)
- [ ] Read `docs/architecture-review-2026-07.md`, `handover-2026-07-03/04.md`,
      `composition-system-plan.md` fully → feed §overview/§features/§unfinished.
- [ ] Backend: read + document every ⚠ file in `app/` and `app/routes/` (see
      inventory). Write findings into `02_PROJECT_HANDOVER.md` §architecture/§features
      and flip ⚠→✅ in the inventory.
- [ ] Frontend: read + document every ⚠ `src/` and `src/ui/` module + `index.html`
      full script order + `styles.css` structure.
- [ ] Workflows: read + document every ⚠ workflow JSON (node-id contract per stage,
      required custom nodes/models).
- [ ] Tests: read + note what each ⚠ test covers (they encode the contracts).
- [ ] Transcribe ALL agent memories into §"Design decisions" + §"Memory/doc index"
      (they don't ship with the repo).
- [ ] Write §"Environment & dependencies": ComfyUI path, EVERY required custom node
      (ppm, Impact Pack, comfyui_controlnet_aux, SAM3, rgthree?, CR nodes, BNK adv
      clip, easy-use, Searge, JPS, DetailDaemon, KJNodes…), model files, Ollama, run
      steps, the installer plan.
- [ ] Write §"UNFINISHED / ABANDONED / NOT-STARTED" (the critical section) — seed
      from memories + plan docs (see the running list below; expand as files are read).

## Running "unfinished / abandoned / planned" list (seed — expand while reading)
- Composition-control-plan (union ControlNets per arch + masked prompting): CONFIRMED, largely NOT implemented (only krea2 depth control-LoRA shipped; illustrious union CN partially present in image_firstpass; z-image/flux placeholders; anima LLLite needs trained weights).
- Composition-system-plan / Shot Workshop (verb slots, PREP→EXTRACT→STAGE→SHOOT→DIRECT, Reference Workshop A→B): CONFIRMED plan, partial (workshop.js exists).
- Regional per-region LoRA isolation via detail pass: implemented this session (build_detailers + image_detail), NOT yet live-confirmed by Fredrik; phase-1 char-LoRA drop is an experiment.
- Control-frame-coherence (mask/pose stage-preview): REVERTED. Real remaining bug is DISPLAY-only (stage skeleton <img> geometry vs mask). Generation is correct.
- Legacy settings-section retirement (from 07-04 handover): pending.
- Retire `variants` array (use parentId/childTags): in progress.
- Base-model overhaul (per-arch render profiles): partly done/remaining.
- z-image/flux ControlNet: placeholder filenames, no dedicated OpenPose CN/VAE.
- Anima Attention Couple: unsupported (ppm cosmos mask bug); anima LLLite structural control needs trained weights.
- Roadmap phases 7-10 (UI philosophy memory): runtime workflow switch (partly done — feature slots), LoRA training (training-tools.js started), 3D (camera-control-3d.js started), installer (planned — fetches nodes+models).
- Pre-existing failing test: `buildSheetCells.test.js` (per custom-workflows memory).

## Notes for whoever continues
- USE FILE TOOLS ONLY on the project (Read/Grep/Glob/Edit/Write). NEVER bash-read
  project files (mount truncates large files) and NEVER `git checkout` (last commit
  can be days old). See memories file-tools-only / git-user-terminal-only.
- Large files (composition-builder.js ~1900 lines, some workflow JSONs) may need
  multiple Read calls (offset/limit).
- Subagents (general-purpose) can read+document in parallel; have them WRITE their
  output directly into files here (not just return it) so nothing is lost.
