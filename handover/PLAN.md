# PLAN.md — StoryBoard project roadmap

> Maintained per SESSION.md. Milestones ordered by Fredrik's explicit priorities.
> Status legend: ✅ done · 🔨 in progress · ⏸ awaiting Fredrik · 📋 planned · ❓ needs sign-off

## M1 — Multi-character shots that hold single-character quality 🔨 (TOP PRIORITY)

The invariant: ONE pipeline whose style/quality is identical from 1 to N
characters, with per-character LoRA identity and no attribute bleed.

- ✅ Research + architecture doc (`docs/multichar-architecture-2026-07-06.md`)
- ✅ v1 "Layout base + Identity passes": clean single-cond base (any N) +
  per-character masked detailer passes (denoise 0.65, box masks, soft
  neighbour subtraction, style LoRA + char LoRA per pass) in refine step 2
- ✅ Mask-debug preview (composition tab → "preview refine masks")
- ⏸ Fredrik validating v1 live; masks reported "all over the place" — debug
  via the preview, tune blur (30/20) / denoise / box behavior
- 🔨 **M1-HAILMARY (next up): Qwen-edit character replacement.** Generate the
  base purely for style/composition, then per character run Qwen-Image-Edit
  to REPLACE the generic figure using the character's reference image(s) +
  pose. Rationale: Qwen edit is a proven strong editor in this codebase (A-Pose,
  instruct edits); it sidesteps diffusion-mask blending entirely.
  Open design points (ASK before building):
  1. Reference source per character: A-Pose? active ref-sheet view? stage ref photo?
  2. One edit per character sequentially (chained) — order by z (back→front)?
  3. Prompt shape: "replace the person at <position> with the person in the
     reference image, keep the pose and lighting" — needs live prompt iteration.
  4. New workflow JSON (edit_replace.json, Qwen 2511 multi-image) or extend
     edit_instruct with a reference-image input?
  5. Where in UX: replaces the identity pass inside Refine, or its own step?

## M2 — Rotation for staged skeletons 📋 (approved)
Rotate handle on placed skeletons (snap 5°, Alt = free). placement.rot applied
by EVERY consumer: preview, mask overlay, pose/depth/canny composites, region
masks. Persisted in the draft. Job-tracking untouched.

## M3 — Group reference photos 📋 (approved; mockup FIRST)
Drop a multi-person photo → SAM split (`individual_masks`) → assign people to
cast (BOTH tap-tap and drag) → each person's cutout becomes that actor's
ref/mask/pose source; placements auto-derived from mask bboxes ("place as in
photo"). Especially for direct character interaction. Interactive HTML mockup
for sign-off BEFORE app code.

## M4 — Outfit system 📋 (approved, design confirmed)
- Child variants (parentId) = OUTFITS of one character: single bench token in
  the composer, outfit picked in the popover; prompt/LoRA deltas over root.
- Gallery fix: assets attach to the ROOT with an outfitId tag (child galleries
  currently strand images; root stays empty).
- Outfit creator (character panel tab): per-body-part slots (prompt or
  dragged clothing ref), Qwen instruct-edit on the A-Pose ("while retaining
  the style, dress the character in this <hat/top/bottom>…"), output = new
  outfit child with its own A-Pose. Outputs saved training-tools-compatible —
  they feed a future combined character LoRA with outfit variants.

## M5 — Cleanups & deferred decisions 📋
- Delete deprecated `_attachShotRegionParams` + `runRegionalPass`
  (shot-generate) and the regional/AC builders IF the layout-base or
  Qwen-edit path wins (build_regions/build_attention_couple/
  build_regional_pass/build_regional_upscale + tests + A8R8 dependency).
- Remove inert `st.attentionCouple` from drafts/shots when settled.
- `variants` array retirement (parentId/childTags) — folds into M4.
- Feature-slot runtime routing: DONE for all non-builder stages (verified);
  only open question is chain-builder slots (LTX chain / WAN SVI) — decide
  route-or-drop.
- z-image/flux union-CN placeholders; anima LLLite (needs trained weights).
- Legacy shot-wan-svi.js path retirement.

## M6 — Roadmap horizon (phases 8–10 from architecture review) 📋
LoRA training (training-tools.js is dataset-prep only), 3D camera
(camera-control-3d.js widget), public-release installer (fetches nodes+models).
