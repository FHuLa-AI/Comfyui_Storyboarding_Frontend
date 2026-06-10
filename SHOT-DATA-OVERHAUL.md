# Shot & Entity Media — Overhaul Summary

## Current State

The shot and entity data models grew organically and have several structural problems that cause bugs and limit features. This document maps out what exists, what's broken, and what a cleaner architecture would look like.

---

## How a Shot Object Looks Today

```js
{
  imageUrl:       "comfy/view?filename=base_001.png",   // base image (step 1)
  steps: {
    "2": ["comfy/view?filename=refined_001.png"],       // refine results (array)
    "3": ["comfy/view?filename=upscaled_001.png"],      // upscale results (array)
  },
  videoUrl:            "comfy/view?filename=video.mp4", // single video for entire shot
  transitionVideoUrl:  "comfy/view?filename=trans.mp4", // transition to next shot
  _viewStep:           1,                               // which step the UI is showing
  _baseImageUrl:       "comfy/view?filename=orig.png",  // original before edits
  _pendingEdits:       [...],                            // queued edit results
  _videoKeywords:      "...",                            // cached video keywords
  _generatedVideoPrompt: "...",                          // LLM-generated video prompt
  params:              { seed, width, height, ... },     // generation parameters
  styleId, characterId, locationId, actionId,            // entity references
}
```

---

## Problem 1 — Video is Shot-Global, Not Per-Step

`shot.videoUrl` is a single field. When the user generates a video from the base image, then refines the image and generates another video, the second overwrites the first. Switching between Base / Refine / Upscale steps always shows the same video.

**What the user expects:** each step can have its own video. Selecting "Base" shows the base image and the video made from it. Selecting "Refine" shows the refined image and the video made from *that*.

**Root cause:** The data model has no concept of per-step video. `_bestImage()` picks the highest-quality step for video generation input, but the output always lands in the same `videoUrl` slot.

---

## Problem 2 — Edits Destroy Step History

When the user applies an edit result (`_showEditResult` → "Apply"), it does:

```js
shot.imageUrl = editUrl;
shot.steps = {};        // ← wipes all refine/upscale history
shot._viewStep = 1;
```

This means every edit resets the shot to a single base image. The refined and upscaled versions are gone. If a video was generated from the refined version, `videoUrl` still points to it but the refined image it was based on no longer exists in the shot.

**What the user expects:** Edits should either create a new branch/version or slot into the step hierarchy without wiping sibling steps.

---

## Problem 3 — `_baseImageUrl` is a Fragile Undo Mechanism

`_baseImageUrl` is set once (the first time an edit is applied) to remember the "original" image. But it's never updated when the user applies multiple sequential edits, so it always points to the very first image. There's no way to undo to an intermediate state.

The gallery and asset registry use `_baseImageUrl` to group edits under the original image, which means the parent-child relationship silently breaks if the base URL becomes stale.

---

## Problem 4 — Regenerate Nukes Everything

The "Regenerate" button clears `imageUrl`, `steps`, and `params` — but doesn't touch `videoUrl`, `_baseImageUrl`, or `_pendingEdits`. After regeneration, a completely new base image is created, but the shot still carries orphaned references to videos and edits made from the old image.

---

## Problem 5 — Three Disconnected Storage Layers

Generated media ends up in three places:

1. **Shot object** — `imageUrl`, `steps`, `videoUrl` (the "live" state)
2. **Asset registry** (`SB.assets`) — flat list of all generated media with metadata
3. **Legacy gallery** (`SB.addVideoToGalleryItem`, `SB.addEditToGalleryItem`) — per-entity galleries keyed by image URL

These are kept in sync manually at each generation/edit call site. They frequently drift apart, especially when edits are applied, shots are duplicated, or images are regenerated.

---

## Problem 6 — Video Generation Uses `_bestImage()`, Not Current Step

`_generateShotVideo()` calls `SB._bestImage(shot)`, which returns the highest-quality image (upscaled > refined > base), regardless of which step the user is currently viewing. The user might be looking at the base image and click "Generate Video" expecting to animate that specific version, but the system silently uses the upscaled version instead.

---

---

## How an Entity (Character) Object Looks Today

```js
{
  id:              "char_abc123",
  name:            "Alice",
  tag:             "alice",
  prompt:          "a young woman with blue hair...",
  aPosePrompt:     "",                                    // per-entity override (fallback to global)
  _aPoseUrl:       "comfy/view?filename=apose_001.png",   // single A-Pose URL
  _aPoseSourceUrl: "comfy/view?filename=base_gallery.png",// which image was used as source
  _refSheetDataUrl: "data:image/png;base64,...",           // composited ref sheet as data URL
  // ... LoRA fields, styleId, etc.
}
```

---

## Problem 7 — A-Pose is a Single Slot with No History

`entity._aPoseUrl` is a single field. Generating a new A-Pose overwrites the old one — there's no version history, no undo, and no way to keep multiple A-Poses (different outfits, different expressions). The user can't compare results or roll back to a previous A-Pose.

`_aPoseSourceUrl` tracks which gallery image was used as input, but it's a flat field. If the user regenerates the source image in the gallery, the reference goes stale — the A-Pose was derived from an image that may no longer exist or may have been replaced.

The A-Pose is also stored on the entity object itself (persisted via `SB.saveEntities`), not in the asset registry as the canonical source. The asset registry gets a copy via `SB.assets.add({ type: "apose" })`, but nothing links the entity field back to the asset entry. They can drift apart.

---

## Problem 8 — Ref Sheet is a Data URL Stored on the Entity

`entity._refSheetDataUrl` is the composited reference sheet stored as a **base64 data URL** — a full PNG encoded inline. This is persisted to IndexedDB via `SB.saveEntities`, which means:

- A single ref sheet (4 views at 1024x1024) can be 10+ MB as base64, bloating the entity store.
- There's no way to re-composite without regenerating all views — the individual view URLs aren't stored, only the final composite.
- The data URL can't be used with the asset registry (which expects ComfyUI `/view` URLs) or exported cleanly.
- If the user generates a new ref sheet, the old one is silently replaced with no history.

---

## Problem 9 — Ref Sheet Views Aren't Individually Tracked

When the ref sheet generator produces views (left, back, right, 3/4, above), each view URL is collected into a temporary `viewUrls[]` array, composited onto a canvas, and then **discarded**. The individual view images are never saved to the entity or asset registry.

This means:

- You can't re-composite with different layouts or add a new view without regenerating everything.
- Individual views can't be used as source images for further editing (e.g., "use the back view as a reference for this shot").
- The asset registry has no record of the individual views — only the A-Pose itself gets registered as type `"apose"`.

---

## Problem 10 — A-Pose Panel Uses Hardcoded DOM IDs

The A-Pose generation (`_runAPoseGeneration`) writes progress and preview to elements `#aposeProgress`, `#aposeFill`, `#aposePct`, `#aposePreview`, `#aposeStatus`. The ref sheet generator uses the **same IDs**. If the user navigates away from the Characters panel and back during generation, these elements are re-created but the generation callbacks hold references to the old (detached) elements — the same stale-DOM problem that affected shot video previews.

Unlike the shot video code which uses `$live()` for DOM queries, the A-Pose/ref sheet code captures element references once at generation start and never re-queries.

---

## Problem 11 — A-Pose Source Picker is Disconnected from Steps

`_generateAPose` picks a source image from the character's gallery (`SB.getLatestGalleryImage`), which returns the most recent image for that entity. But there's no connection to the shot step system — the user can't say "use the refined version of shot 3 as the A-Pose source." The source picker shows gallery thumbnails but doesn't include shot-specific step images or edits.

---

## Proposed Direction

### Per-Step Asset Map

Replace the flat fields with a step-indexed structure:

```js
shot.media = {
  1: {  // base
    imageUrl: "...",
    videoUrl: "...",          // video generated from this step's image
    edits: [                  // edit history for this step
      { url: "...", type: "instruct", prompt: "...", ts: 1234567890 }
    ]
  },
  2: {  // refine
    imageUrl: "...",
    videoUrl: null,
    edits: []
  },
  3: {  // upscale
    imageUrl: "...",
    videoUrl: null,
    edits: []
  }
}
```

### Derive, Don't Duplicate

- `_bestImage()` becomes a read through `shot.media`, same priority logic.
- `_viewStep` indexes into `shot.media` to select which image and video to display.
- The media toggle checks `shot.media[currentStep].videoUrl` instead of a global `shot.videoUrl`.

### Edit Versioning

When an edit is applied to step N, it becomes the new `imageUrl` for that step. The old URL goes into `edits[]` as history. Steps above N (refine/upscale) can optionally be kept or invalidated — but this becomes an explicit choice rather than a silent wipe.

### Single Source of Truth

The asset registry should be the canonical store. Shot objects hold references (asset IDs) rather than raw URLs. This eliminates the three-way sync between shot, asset registry, and legacy gallery.

### Entity Media Map

Replace flat `_aPoseUrl` / `_refSheetDataUrl` fields with a structured media object on entities:

```js
entity.media = {
  aposes: [
    {
      assetId: "...",           // reference into asset registry
      url: "comfy/view?...",
      sourceUrl: "...",         // which image it was derived from
      prompt: "...",            // the A-Pose prompt used
      createdAt: 1234567890
    }
  ],
  refViews: {                   // individual ref sheet views
    "front": { url: "...", assetId: "..." },
    "left":  { url: "...", assetId: "..." },
    "back":  { url: "...", assetId: "..." },
    "right": { url: "...", assetId: "..." },
  },
  refSheetUrl: "comfy/view?...",  // composited sheet stored as a real image, not data URL
  activeAPoseIdx: 0               // which A-Pose is currently selected
}
```

This gives A-Poses version history, keeps individual ref views for re-compositing or reuse, and stores the composite as a proper image URL instead of an inline data URL.

### Ref Sheet Compositing

Instead of `canvas.toDataURL()` (which produces a multi-megabyte base64 string stored inline on the entity), the composite should be uploaded back to ComfyUI's input folder or saved to a local output path, producing a normal URL. If server-side upload isn't feasible, at minimum store it as a blob URL with an export-to-file option rather than a data URL in IndexedDB.

### A-Pose DOM Callbacks

Switch A-Pose and ref sheet generation callbacks to the same `$live()` pattern used by shot video — query the DOM on each callback instead of capturing stale references at generation start. This fixes the detached-element problem when navigating away and back during generation.

### Migration

A one-time migration reads existing shot data, slots `imageUrl` into `media[1].imageUrl`, `steps["2"][0]` into `media[2].imageUrl`, `videoUrl` into `media[bestStep].videoUrl` (best guess), and writes the new structure. For entities, `_aPoseUrl` migrates into `entity.media.aposes[0]` and `_refSheetDataUrl` stays as-is until the next ref sheet generation produces a proper URL. Old fields can be kept temporarily for backward compat.

---

## Files That Need Changes

### Shot System

| File | Scope |
|------|-------|
| `src/ui/shot-detail.js` | Read from `shot.media[step]` instead of flat fields; wire media toggle per-step |
| `src/ui/shot-video.js` | Save `videoUrl` to `shot.media[step]` instead of `shot.videoUrl` |
| `src/ui/shot-edit.js` | Save edits to `shot.media[step].edits`; don't wipe `steps` |
| `src/ui/shot-generate.js` | Write base result to `shot.media[1]` |
| `src/ui/quick-gen.js` | Write step results to `shot.media[N]` |
| `src/ui/gen-helpers.js` | Update `_bestImage()` to read from `shot.media` |
| `src/ui/storyboard-panels.js` | Update card thumbnails to read from new structure |

### Entity / A-Pose / Ref Sheet System

| File | Scope |
|------|-------|
| `src/ui/entity-tools.js` | Rewrite `_generateAPose` to store into `entity.media.aposes[]`; rewrite `_runRefSheetGeneration` to store individual views into `entity.media.refViews`; switch to `$live()` DOM queries in callbacks; upload composite as real image instead of data URL |
| `src/ui/entity-panels.js` | Read A-Pose from `entity.media.aposes[activeIdx]` instead of `entity._aPoseUrl`; show version navigation for multiple A-Poses |
| `src/ui/forms.js` | Handle `entity.media` in form save/load |
| `src/ui/panels.js` | Update entity detail rendering for new media structure |

### Shared

| File | Scope |
|------|-------|
| `src/assets.js` | Become the canonical store; add `getById()` lookups; register individual ref views as assets |
| `src/state.js` | Migration logic for both shots and entities; update save/load functions |
| `src/jobs.js` | No structural changes needed, but job meta could reference asset IDs |
