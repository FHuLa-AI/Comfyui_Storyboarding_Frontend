# ARCHITECTURE.md — StoryBoard current architecture

> Living document — update whenever structure changes (see SESSION.md).
> Deep per-file detail: `01_FILE_INVENTORY.md` + `detail/*.md`. History of
> WHY: `LOG.md` + `docs/*.md`.

## System shape

Local two-part app driving a local ComfyUI (v3 node API) install.
- **Frontend**: vanilla JS SPA, no build, `window.SB` namespace,
  `frontend/src` + `frontend/src/ui`, one `styles.css`. Persistence =
  IndexedDB (`SB.db`, `bw_*` keys, project-scoped). `?v=` cache-bust on every
  changed file in `index.html` — ALWAYS bump.
- **Backend**: FastAPI on :9000 (serves the frontend too). Thin ComfyUI
  orchestrator: loads workflow JSONs (`workflows/*.json`), injects params
  (`param_maps.py` or user feature-slot bindings — runtime switch is LIVE for
  all non-builder stages), builds/patches graphs (`workflow.py`), queues,
  proxies /view + WS. Restart matrix: frontend→hard refresh; backend
  .py→restart backend; workflow JSON→nothing; new ComfyUI node→restart ComfyUI.
- **Tests**: `frontend/tests/*.test.js` (plain node) + `backend/tests/test_*.py`
  (run via `backend\run_tests.bat [name]` — uses the root `.venv`).

## Image pipeline (per-arch: illustrious/SDXL default, flux, anima, z-image, krea2)

Direct path: frontend builds `resolved_prompt` (one string) + literal
`lora_stack` → `/api/queue` stage `image_first_<arch>` → node contract:
encode 29 (pos) / 27 (neg), ConditioningAverage 105/102, CR LoRA Stack 90 →
CR Apply 37, sampler (SamplerCustomAdvanced 96 + CFGGuider 19 + DetailDaemon
18 + BasicScheduler 35), union-CN branch (depth 222 / pose 232 / canny 242,
stripped when the matching *_image param is absent; pose = dedicated
illustriousXL OpenPose CN), SaveImage 110/109/79 (steps 1/2/3),
SaveLatent 200 / LoadLatent 201 / LoadImage 202.
Steps: 1 base → 2 refine (`image_second*`) → 3 upscale (`image_third`).
Seed convention: -1 resolved server-side, echoed back.

## Multi-character architecture (2026-07-06, "Layout base + Identity passes")

See `docs/multichar-architecture-2026-07-06.md`. Live A/B proved masked
region conds + attention patches soften the sample — regional conditioning
was REMOVED from the default path.
- **Base** = the plain single-cond pipeline for ANY cast size. All characters'
  text in the prompt; layout from the stage pose composite (user-authored
  DWPose skeletons) via pose CN; optional bg depth/edges maps. With ≥2 placed
  characters their LoRAs are withheld from the global stack.
- **Identity** (refine step 2): per-character `DetailerForEach` chain
  (`build_detailers`): body pass at denoise 0.65, guide 768/max 1536, mask =
  stage silhouette squared to its BBOX minus neighbours' BLURRED (30/20)
  silhouettes; face 0.4 / optional eyes 0.45 / hands 0.25 @CFG1; each pass =
  style LoRA + ONLY that char's LoRA + style-prefixed char prompt.
  `detail_regions` are attached to params at STEP 1 (shot-generate) so refine
  picks them up from `shot.params`.
- **Debug**: `/api/refine/preview_masks` + composition-tab button renders the
  EXACT masks (build_mask_debug, parity-tested vs build_detailers).
- **Deprecated in place** (delete once the winner is settled, see PLAN M5):
  A8R8 attention-couple + masked-cond builders (`build_regions`,
  `build_attention_couple`, `build_regional_pass`, `build_regional_upscale`)
  and shot-generate's `_attachShotRegionParams`/`runRegionalPass`.
- Candidate replacement being explored: Qwen-edit character replacement
  (PLAN M1-HAILMARY).

## Composition builder (shelf + stage)

`composition-builder.js`. Per-actor: ref photo → DWPose skeleton + SAM
silhouette + depth/canny (pre-warmed). Placement geometry: EVERYTHING maps
the normalized crop union (`_cropN` = cutRectN ∪ maskRectN) at its TRUE PIXEL
aspect through `placementRect` (a normalized-fractions-as-aspect bug used to
distort all maps — fixed). Preview = `placedPreviewGeom` (WYSIWYG with
composites). Draft persists to `bw_compdraft_<pid>` (debounced). Control
toolbar sits ABOVE the stage: bg depth / bg edges chips (with inline
strength/start/end feeding scene `ctrlStrength/Start/End`), masks toggle,
detail-pass chips (body/face/eyes(opt-in, needs bbox/Eyes.pt)/hand + denoise).

## Job tracking (INVARIANT — priority #1, see GLOBAL_INSTRUCTIONS.md)

Every queued job of ANY type goes through `SB.jobs.start` with
self-describing persisted meta: `meta.shotId` (stable ID — never trust the
index; storyboard reorder-safe), type-based save in
`jobs._applyRestoredResult` (closures die on refresh), `meta._returnTo`
navigation. Helpers: `SB.shotById(id, idx)`, `SB._effShotIdx(shot, idx)`.
Resume coverage in `jobResume.test.js` — extend it with every new job type.

## Video / edit / other (unchanged this cycle)

WAN SVI segment/take tree (shot-video.js) + LTX; showcase 2-pass; Qwen edits
(instruct/inpaint/camera/outpaint) + SAM + bg-remove; custom workflows
(.sbwf) + feature slots; Ren'Py export; editor timeline v1.

## Environment gotchas (agent-critical)

- **Mount truncation is REAL for files freshly written this session**: bash
  sees them cut at a stale size / NUL-padded. Author with file tools ONLY;
  verify by mirroring edits into the sandbox (`/tmp/sbtest`) via python
  patches and running tests there; hand Fredrik the real commands.
- Never run git; never annotate paste-able commands; `run_tests.bat` for
  backend tests (venv lives at repo root `.venv`).
- ComfyUI at `G:\ComfyUI-Easy-Install\ComfyUI-Easy-Install\ComfyUI`. Installed
  packs incl. Impact(+Subpack), controlnet_aux, Comfyroll, rgthree, ppm,
  A8R8 (may be retired), DetailDaemon, UltimateSDUpscale, SAM3, GGUF, LTX,
  WanVideoWrapper, VHS.
