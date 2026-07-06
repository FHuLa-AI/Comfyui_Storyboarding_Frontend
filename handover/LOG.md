# LOG.md — everything completed, every session (append-only)

> Newest entry LAST. Also record REJECTED approaches with reasons — that is
> half this file's value.

## Pre-2026-07-05 (condensed; details in docs/handover-2026-07-03/04.md)

Entity library + arch profiles (5 arches), direct path (BW retired for
images), shot builder v2 (shelf+stage), per-actor controlnets + SAM masks,
scene styles, WAN SVI take tree + LTX video, Qwen edit suite, custom
workflows + feature slots (runtime switch live for non-builder stages),
media service + editor v1, universal job resume, seed convention, refine
steps 2/3, showcase pipeline, per-char detail pass v1, ppm Attention Couple
(confirmed working then superseded), handover folder (00/01/02 + detail/).

## 2026-07-05

Composition draft persistence; AC self-reporting (`attention_couple_built`);
composition tab on shot detail; anima AC gated off (ppm cosmos crash);
stage-chip overlap fix; builder style un-freeze; char LoRAs global for
regional shots (ppm hooks never fired).

## 2026-07-06 (one very long session)

### Shipped
- **Handover/infra**: mount-truncation REPRODUCED + workaround documented
  (fresh-file bash reads truncate; mirror-to-/tmp verification pattern);
  `backend/run_tests.bat`; GLOBAL_INSTRUCTIONS gained "job tracking is
  priority #1" and "ask, don't assume"; README rewritten; WAN_SVI_DEFAULTS
  dedup (builder is the source); stale tests fixed (buildSheetCells,
  builderStage, test_regions AC-lora fixture).
- **Stage geometry (composition builder)**: preview/mask/composites unified —
  placedPreviewGeom; TRUE-PIXEL-aspect fix across every consumer (the
  normalized-fractions-as-aspect convention distorted all maps for non-square
  refs); gesture-end re-render (stale mask overlay + blur); control toolbar
  moved ABOVE the stage; bg depth/bg edges renamed + inline
  strength/start/end; attn-couple chip removed; eyes chip (opt-in).
- **Job tracking sweep**: meta.shotId everywhere (base gen, regional, video,
  video-prompt, transition, all edits, camera result buttons);
  `SB.shotById`/`_effShotIdx`; `_applyRestoredResult` resolves by stable ID;
  reorder regression tests in jobResume.test.js.
- **Multi-char pipeline v3 "Layout base + Identity passes"** (CURRENT):
  research doc `docs/multichar-architecture-2026-07-06.md`; one clean base
  cond for any N (chars' LoRAs withheld at ≥2); identity via per-char
  detailers at refine step 2 — denoise 0.65, guide 768/max 1536, BBOX-squared
  masks minus BLURRED (30/20) neighbours, style LoRA+text in every pass,
  face 0.4/eyes 0.45(opt-in, bbox/Eyes.pt)/hands 0.25@CFG1, DenoiseScheduler
  hook; detail_regions attached at step 1; step bar back to
  Base/Refine/Upscale with contextual ⟳ (Alt+click = start over).
- **Mask debug**: `/api/refine/preview_masks` + build_mask_debug (parity-
  tested) + composition-tab "preview refine masks" grid overlay.
- Two-char identity CONFIRMED working once (Pip/Lorelia shot) before the
  architecture change; style-survival fixes (style text+LoRA in region and
  detail prompts).

### Tried and REJECTED (do not re-tread)
1. **ppm AttentionCouplePPM** (pre-session): hard separation worked but
   per-region LoRA hooks never fire (regions leave the positive). Superseded.
2. **A8R8 reference-exact regional pass** (regionalConditioningWith_v20 —
   fully analyzed incl. all screenshots + UE links; see
   `docs/regional-analysis-2026-07-06.md`): implemented faithfully (base in
   positive, char-only region prompts, 'default' cond area, feathered masks,
   hooks on combine, CN-from-base two-phase with gated Regional button,
   regional refine steps 2/3 + USDU upscale). RESULT: measurably softer/
   muddier than the single-cond benchmark at identical sampler settings —
   regional conditioning itself splits guidance (live A/B via extracted
   graphs customWorkflow.json vs img_00004_.json). Whole path deprecated in
   place; A8R8 pack installed but unused.
   Sub-lessons: regions-only positive on t2i = degenerate output (uncovered
   conditioning); VAEEncode(base)-at-denoise-1.0 leaves mud residue (empty
   latent is correct when CN carries structure); DWPose can't extract from
   dark/stylized bases (stage skeletons ARE the pose ground truth);
   two-phase gate whose base only feeds a depth map = wasted generation.
3. **Single-char bypass gate**: made single-char clean but violated the
   style-invariance requirement (Fredrik: useless if multi-char can't match).
   Folded into the layout-base architecture instead.

### Late additions (same session)
- Handover continuity files created: SESSION.md / PLAN.md / LOG.md /
  ARCHITECTURE.md (+ 00_START_HERE index update).
- Identity mask v2 per Fredrik's preview debug: bbox-squaring SEGS roundtrip
  produced fragmented partial boxes → replaced with GrowMask(+48px, tapered)
  → feather blur 30/20 → minus neighbours' softs ("full character + margin,
  feathered"). build_mask_debug parity maintained.
- Hail-mary (Qwen-edit character replacement) design answers: reference =
  ref-sheet view auto-picked by staged angle, USER-OVERRIDABLE; build as an
  EXPERIMENT button first. NOTE: stored shot.params.detail_regions are baked
  at generation time — stale-geometry shots need one base regen before the
  masks reflect current code.

### Open threads at session end
- Fredrik validating identity passes; masks looked wrong → debug with the
  new preview; blur 30/20 and denoise 0.65 are the dials.
- NEXT: PLAN M1-HAILMARY (Qwen-edit character replacement) — design Qs open.
- Then rotation (M2), group-ref mockup (M3), outfits (M4), cleanups (M5).
