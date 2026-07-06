# StoryBoard Frontend Test Suite — Detailed Handover

**Location:** `G:\StoryBoard\frontend\tests\` (28 `*.test.js` files)

These are **standalone Node scripts** — no test framework. Each is run directly:

```
node frontend/tests/<name>.test.js
```

Every file follows the same pattern:

1. Set up minimal browser globals (`global.window = global`, a stubbed `document`, sometimes `Image`, `alert`, canvas stubs).
2. `eval` the real SB source file(s) from `frontend/src/...` into the global scope (indirect `eval` so it runs at global scope). This means each test also acts as a **syntax/compile gate** for the modules it loads.
3. Stub the SB collaborators the code under test touches (`SB.db`, `SB.loadEntities`, `SB.assets`, etc.).
4. Run a tiny hand-rolled assert harness (`eq`, `ok`, `assert`) that counts passes and collects failure strings.
5. On failure: print each `✗ <msg>` and `process.exit(1)`; on success print a `PASS`/`All … passed` line (exit 0).

Because they `eval` real source, they encode the app's **contracts** — this document lists, per file, exactly what each asserts, which reveals how each feature is intended to work.

> **Known-failing test:** `buildSheetCells.test.js` is a genuine pre-existing failure (its *refsheet* section is stale relative to the current sheet model). Verified against source — details in that section below. All other files are expected to pass.

---

## archProfiles.test.js

**Path:** `G:\StoryBoard\frontend\tests\archProfiles.test.js`
**Module under test:** `state.js` — `SB.makeArchProfile`, `SB._normalizeImageLora`, `SB.migrateEntityToArchProfiles`. Pure helpers that operate on a passed-in entity object (never touch `SB.db`/localStorage).

**Contracts asserted:**
- **Legacy flat entity → one default illustrious profile.** `migrateEntityToArchProfiles` on a legacy entity (`desc1`/`desc2`/`imageLoras` flat fields) returns `true` (changed), adds a `canonical` string (default `""`), and a `profiles` array of length 1.
- The wrapped profile: `arch === "illustrious"`, `default === true`, `label === "Illustrious / SDXL"`, carries `desc1`/`desc2`, `negativeAdd` defaults `""`, LoRAs carried over with `path`/`strength` preserved and `trigger` defaulted to `""`.
- **Legacy fields are retained** on the entity during the deprecation window (read-through): `desc1` and `imageLoras` still present after migration.
- **Idempotency:** a second `migrateEntityToArchProfiles` call returns `false` and does not duplicate profiles.
- `makeArchProfile("flux", {imageLoras:[{path,strength:0}]}, false)` — **strength 0 is preserved** (not coerced to empty), `default === false`, `label === "Flux"`.
- Entity with **no/empty loras** → `profiles[0].imageLoras` is an empty array.
- **Existing `canonical` + `profiles`** → full no-op (`changed === false`), everything untouched.
- Entity with `profiles` but **no `canonical`** → `canonical` added (`changed === true`), existing profiles NOT re-wrapped; stable on re-run.
- `_normalizeImageLora` preserves an explicit `trigger`. Unknown arch → `label` falls back to the arch string.
- **Migration drops the retired `variants` array** (`"variants" in ent === false`, `changed === true`, stable after).
- Non-object input is safe: `migrateEntityToArchProfiles(null|undefined)` returns `false`.

**Run:** `node frontend/tests/archProfiles.test.js` → `PASS — archProfiles: N assertions passed`.

---

## archResolve.test.js

**Path:** `G:\StoryBoard\frontend\tests\archResolve.test.js`
**Module under test:** `ui/mappings.js` — `SB.resolveEntityForArch`, `SB.resolveLibsForArch`. Pure functions that turn an entity with per-arch render profiles into the effective prompt + image-LoRA view for a given base-model arch.

**Core rules encoded:**
- Image LoRAs: **only the matching-arch profile's LoRAs are used** (mismatch hard-excluded).
- Prompt fallback order: **profile → canonical → default profile → legacy flat**.

**Contracts asserted:**
- **Matching arch profile used verbatim:** `resolveEntityForArch(kael, "illustrious")` → `ready:true`, `promptSource:"profile"`, `desc1`/`desc2`/`negativeAdd` from the illustrious profile, its LoRA used, `lorasDropped:0`. Same for flux.
- **Mismatch WITH canonical:** arch with no profile (e.g. `"anima"`) → `ready:false`, `promptSource:"canonical"`, `desc1` = canonical text, `desc2:""`, **LoRAs hard-excluded** (`imageLoras.length:0`), `lorasDropped` counts every other-arch LoRA (2).
- **Mismatch, no canonical, has a `default`-flagged profile** → `promptSource:"default"`, uses that profile's `desc1`/`desc2`, no loras.
- **Mismatch, no canonical, no default flag** → `promptSource:"default"` using the FIRST profile.
- **Legacy entity (no profiles)** → `ready:false`, `promptSource:"legacy"`, flat `desc1`/`desc2`, loras still excluded (no arch info).
- Among **same-arch profiles**, the `default`-flagged one wins over an earlier one.
- **`resolveLibsForArch`:** clones preserve `tag`/`childTags`; clone `desc1`/loras are arch-resolved; **no warnings when arch-ready**; **original entity is not mutated**. When NOT arch-ready → exactly one warning carrying `type`/`tag`/`promptSource`/`lorasDropped`, and the clone uses canonical with zero loras.

**Run:** `node frontend/tests/archResolve.test.js` → `PASS — archResolve: N assertions passed`.

---

## archSync.test.js

**Path:** `G:\StoryBoard\frontend\tests\archSync.test.js`
**Module under test:** `state.js` — `SB._syncDefaultProfileFromFlat`. The bridge that keeps an entity's **default render profile** in sync with the flat `desc1`/`desc2`/`imageLoras` edited by the legacy entity form.

**Contracts asserted:**
- **New entity (no profiles):** creates a single profile — `arch:"illustrious"`, `default:true`, syncs `desc1`/`desc2`, syncs the LoRA (`path`/`strength`, `trigger` normalized to `""`), ensures `canonical:""`.
- **Existing migrated entity:** the default profile's `desc1`/`desc2` are updated from the new flat values; existing `canonical` preserved; no extra profile added.
- **Style entities:** the default profile's `arch` (and `label`) **track `modelArch`** — e.g. `modelArch:"flux"` → profile `arch:"flux"`, `label:"Flux"`.
- **Only the DEFAULT profile is touched;** other-arch profiles (their `desc1`/loras/`arch`) are left intact.
- Non-object input (`null`/`undefined`) does not throw.

**Run:** `node frontend/tests/archSync.test.js` → `PASS — archSync: N assertions passed`.

---

## bookImageList.test.js

**Path:** `G:\StoryBoard\frontend\tests\bookImageList.test.js`
**Module under test:** `ui/entity-tools.js` — `SB._bookImageList` (loads `character-views.js` first). Flattens a gallery "book" into a **deduped, ordered pick list**: base → step 2 → step 3 → edits/views.

**Contracts asserted:**
- Full book (`url` base, `steps:{2,3}`, `edits[]`): deduped to 5 images. Order is base, step 2, step 3, then edits.
- Labels: base → `"Base"`, `"Step 2"`, `"Step 3"`; an edit keeps its `editType` as label (`face_front`), `apose` → `"A-Pose"`.
- **Step 3 accepts array form** (`steps["3"]` may be a list).
- **Duplicate URLs are dropped** — a base URL re-appearing under an edit appears only once.
- Sparse/empty: base-only → 1; `{}` → 0; `null` → 0; edits-only book still lists the edit, an `instruct` edit is labelled `"Edit"`.

**Run:** `node frontend/tests/bookImageList.test.js` → `PASS — bookImageList: N assertions passed`.

---

## buildSheetCells.test.js  ⚠ KNOWN-FAILING (pre-existing)

**Path:** `G:\StoryBoard\frontend\tests\buildSheetCells.test.js`
**Module under test:** `ui/entity-tools.js` — `SB._buildSheetCells`, the pure cell-model builder for the inline Ref/Views per-cell panel (also loads `character-views.js` for `_charViewDefs`; stubs `_activeSheet`/`_activeAPoseUrl`). Views/source live on the active sheet object (`media.refSheets[idx]` / `media.charViewsSheets[idx]`).

Uses a **different harness** from the rest: it logs `ok`/`FAIL` per assertion (not `eq`/`ok` counters).

**What the test asserts (the OLD contract it still encodes):**
- **refsheet:** `cells.length === SB._refSheetViews.length`; a cell with key `"front"` flagged `isFront:true` whose `url` = active-sheet source (or A-Pose fallback); `front.generatable === false`; stored refsheet views populate their cells; a legacy view without a `kind` counts as refsheet; a view stored under the wrong `kind` is ignored; ungenerated cells have `url:null`; refsheet has no source cell.
- **charviews:** `cells.length === SB._charViewDefs.length + 1` (one per view def + a source cell); a `_source` cell flagged `isSource:true` with `url` = active-sheet source; `cells[2].key === "_source"` (bottom-left slot); `cells[3].key === "full_body"`; face_front picks up its stored view; a view under the wrong `kind` is ignored; without a source the `_source` cell url is null.

**Why it FAILS (verified against `entity-tools.js` lines 604–708 + `character-views.js` line 36):**
The **sheet model changed** and the *refsheet* assertions are now stale:
- The refsheet `spec.defs` is now `[{key:"apose",label:"A-Pose"}]` **concat `_refSheetViews` concat `_charViewDefs`** (merged showcase multi-view angles). So the cell count is `1 + _refSheetViews.length + _charViewDefs.length`, NOT `_refSheetViews.length`.
- There is **no `"front"` cell and no `isFront:true` cell** anymore. The base cell now has key `"apose"`, `isApose:true`, `isFront:false`, and its url comes from `SB._activeAPoseUrl(entity)` (not `spec.source`).
- So `cells.length === SB._refSheetViews.length`, `front.isFront === true`, and `front.url === "apose.png"` all fail.

The **charviews** section still matches current source (`_charViewDefs.length` is 3, +1 source cell = 4; source spliced at index 2; `cells[3].key === "full_body"`). Only the refsheet block is broken.

**Conclusion:** This is a **genuine pre-existing failure** — the test was not updated when the ref sheet gained a dedicated A-Pose cell and merged multi-view angles. The memory note is confirmed. Fix = rewrite the refsheet section to expect the `apose` cell + merged defs, or the source needs a `front`/`isFront` shim (the former is correct given the current design).

**Run:** `node frontend/tests/buildSheetCells.test.js` → currently prints `FAIL` lines for the refsheet assertions and exits 1.

---

## builderStage.test.js

**Path:** `G:\StoryBoard\frontend\tests\builderStage.test.js`
**Module under test:** `ui/composition-builder.js` — `SB.compositionBuilder` (aliased `CB`), the shelf+stage composition builder (increment 2). Uses canvas + `Image` stubs that "load" a 100×50 image and capture `drawImage` args.

**Contracts asserted:**
- **`stageDims(orientation)`:** portrait → `{W:768,H:1360}`, landscape → `{W:1360,H:768}`, square → `{W:1024,H:1024}`, undefined → portrait. Has a **no-helper fallback** (works even when `SB.applyOrientation` is null).
- **`resolveShotIntent`:** nothing staged → `{mode:"library", actionId}` (keeps the library pose). A **placement** OR a non-blank **segment line** → `{mode:"stage", actionId:null}` (staged composition beats the library pose). **Whitespace-only segments don't count.** Missing `placements` array is safe.
- **`alphaBounds(px,w,h,threshold)`:** bounding box of opaque pixels; all-transparent → `null`; threshold filters dim pixels.
- **`poseCutCanvas(img, doc, pad)`:** keys **black to alpha via `alpha = max(r,g,b)`** (black becomes transparent, colored skeleton lines opaque), then crops to the skeleton's bounding box. Returns `{canvas, rect}`. A pad ≥ frame → `rect:null` and full-frame canvas kept; an all-black map → `rect:null`.
- **`compositePoseMap`:** canvas dims are **2× the orientation dims** (landscape → 2720×1536, portrait → 1536×2720); explicit dims override orientation. A **cropped skeleton** draws its source crop region using the **9-arg `drawImage`** at the crop's aspect (`cutRect`), not the full frame; **no cutRect** → legacy 5-arg draw at full-frame aspect.
- **Regressions (exports must survive the rebuild):** `placementRect` math (`[307,614]`), `segmentPrompt` joins `<tag> <line>` per segment (`"alice ducking low, bob casting a spell"`) and is empty-safe, `open`/`close` exported.
- **`partitionByReady(items, isReady)`:** arch-ready items first, **stable order** preserved; empty list safe; all-ready → unchanged.

**Run:** `node frontend/tests/builderStage.test.js` → `PASS builderStage.test.js — N assertions` (report runs after awaits).

---

## compositionDraft.test.js

**Path:** `G:\StoryBoard\frontend\tests\compositionDraft.test.js`
**Modules under test:** `state.js` (draft persistence) + `ui/composition-builder.js` (`_sanitizeDraft`, `_resolveSceneStyle`). Uses a Map-backed `SB.db` stand-in.

**Contracts asserted — `state.js` draft persistence (project-scoped, via `SB.db` KV):**
- **No active project** → all three are safe no-ops: `loadCompositionDraft()` → `null`, `saveCompositionDraft()` doesn't write, `clearCompositionDraft()` doesn't throw.
- Under a project: round-trip returns the saved draft; stored under key **`bw_compdraft_<projectId>`**.
- `saveCompositionDraft(null)` **removes** the draft (key deleted).
- **Per-project isolation** — p1 and p2 keep separate drafts; `clearCompositionDraft` removes only the active project's draft.
- **Malformed stored JSON** → `loadCompositionDraft()` returns `null` (never throws).

**Contracts asserted — `_sanitizeDraft`:**
- Strips transient UI flags: `activeActor → null`, `searchQ → ""`.
- **Clears every `extracting` spinner** across `charPoses`, `depthMap`, `cannyMap` (so a snapshot taken mid-extraction doesn't restore stuck), while preserving real data (`poseUrl`, layout `characterIds`).
- `null`/`undefined` input returned as-is (safe).

**Contracts asserted — `_resolveSceneStyle` (style tracks the scene, never a frozen draft):**
- Scene style (`SB.getSceneStyle(sceneLabel)`) **wins over** the side-form `styleId`.
- Blank/unmapped scene → falls back to the side-form `styleId`.
- Nothing set → `null` (chip shows "no scene style").

**Run:** `node frontend/tests/compositionDraft.test.js` → `PASS compositionDraft.test.js — N assertions`.

---

## compositionTab.test.js

**Path:** `G:\StoryBoard\frontend\tests\compositionTab.test.js`
**Module under test:** `ui/shot-detail.js` — `SB._shotHasComposition` and `SB._compositionTabHtml` (the read-only Composition tab on the shot detail view).

**Contracts asserted — `_shotHasComposition`:** true when a shot carries a stage snapshot. `null`/`{}`/empty composition → false. True for any of: `composition.poseComposite`, `composition.placements`, `composition.segments`, top-level `depthMap`, `cannyMap`, or `regions`.

**Contracts asserted — `_compositionTabHtml(shot, characters)`:**
- Renders the pose map (`data:pose` + caption "Pose") and depth map ("Depth"). **No canny → no "Edges" caption.**
- Renders **per-actor rows**: character tag (`kael`, `lyra`) + segment line (`dancing`, `jumping`).
- **Regional mode:** `attentionCouple:true` → shows "Attention Couple"; `false` → "Masked prompt".
- **Control strengths:** shows `<b>1</b>` (pose), `<b>0.35</b>` (depth) and the **window** `(0–0.5)` from `controlStart`/`controlEnd`.
- **Fallback char lookup:** when `characters` not passed, defaults to `SB.loadEntities("characters")`.

**Run:** `node frontend/tests/compositionTab.test.js` → `PASS compositionTab.test.js — N assertions`.

---

## customWorkflows.test.js

**Path:** `G:\StoryBoard\frontend\tests\customWorkflows.test.js`
**Module under test:** `ui/custom-workflows.js` — `SB._extractCustomOutputs`, `SB.customWorkflows._literalFields`, `SB.customWorkflows._nodeLabel`. (Module wires `SB.jobs.on()` listeners at load, so that's stubbed.)

**Contracts asserted — `_extractCustomOutputs(histData, promptId, bindings)`:**
- Reads a ComfyUI history and returns `{images, videos, texts}` per the declared node→kind bindings.
- Images built as `/view?filename=...&subfolder=...&type=...` URLs.
- **Video key handling:** accepts `gifs` key AND `videos` key (SaveVideo-style).
- **Text handling:** array `text` and string `string` both accepted.
- Missing prompt / no bindings → safe empties `{images:[], videos:[], texts:[]}`.
- Filenames and subfolders are **URL-encoded** (`a b.png` → `a%20b.png`, `s&f` → `s%26f`).

**Contracts asserted — `_literalFields(node)`:** returns only the **literal (non-link) input fields** that can be bound (excludes `["node",slot]` array links). Empty/null node → `[]`.

**Contracts asserted — `_nodeLabel(id, node)`:** `"2 — KSampler (Main sampler)"` with a `_meta.title`, `"2 — KSampler"` without.

**Run:** `node frontend/tests/customWorkflows.test.js` → `All N assertions passed ✔`.

---

## detailRegions.test.js

**Path:** `G:\StoryBoard\frontend\tests\detailRegions.test.js`
**Module under test:** `ui/gen-helpers.js` — `SB.buildDetailRegions`, the per-character detail-pass region builder driving **regional LoRA isolation** (a per-character DetailerForEach pass in refine step 2).

**Contracts asserted:**
- One detail region **per placed character**, each carrying **ONLY its own LoRA** (region A → alice's LoRA only, region B → bob's LoRA only).
- Each region's `prompt` = that character's `desc` + `expression` + their "what they're doing" segment line (e.g. `"alice desc" + "smiling" + "ducking"`), and **does not leak** other characters' text.
- **All parts default on** — no `body`/`face`/`hand` flags emitted by default.
- **Per-part toggles + denoise override:** `parts:{hand:false, body:false}` → `region.hand === false`, `region.body === false`, `face` stays undefined (on); `denoise:0.5` applied.
- **Unknown character OR maskless region is dropped** (both → `length 0`).
- Empty/missing input (`{}` or no opts) → `[]`.

**Run:** `node frontend/tests/detailRegions.test.js` → `PASS detailRegions.test.js — N assertions`.

---

## directPath.test.js

**Path:** `G:\StoryBoard\frontend\tests\directPath.test.js`
**Modules under test:** `ui/mappings.js` (real vocabulary + arch resolvers), `ui/gen-helpers.js`, `ui/composition-builder.js`. This is the **contract for the direct (BranchingWildcard-free) resolution path** after the BW retirement (2026-07-04). Tests: `SB.buildResolvedPrompt`, `SB.buildLoraStackList`, `SB._buildGenParams`, `SB.compAnglePrompt`, `SB.resolveEntityForArch`/`resolveLibsForArch` negativeAdd, `SB.compositionBuilder.segmentPrompt`/`placementRect`.

**Contracts asserted:**
- **`buildResolvedPrompt`:** style desc + style LoRA **trigger word** in prompt; **both characters' descs** in cast order; character trigger words; action after characters; expression appended. Empty parts → `""`.
- **`buildLoraStackList`:** collects all LoRAs in order with strengths; **dedups** duplicate paths; **blank strength defaults to 1.0**.
- **`_buildGenParams` emits direct-path params:** `resolved_prompt` includes every character + the composition segment prompt (`"alice ducking behind bob"`); `lora_stack` = style + both characters. **BW params fully retired** — `path`/`mapping_styles`/`image_lora_mapping`/`lora_mapping` are NOT sent, and the BW mapping builders (`buildCombinedMapping`/`buildImageLoraMapping`/`buildWanLoraMapping`) are **never called** (`bwBuilderCalls === 0`).
- **Prompt parity (BW mapping parity):** `quality` token leads (`"2d"` first), then `composition` (after style), then `angle` (after composition), then characters (after angle). **`desc2` (video desc) is EXCLUDED from image prompts.**
- **`compAnglePrompt` + real vocabulary:** `"Full"→"full body in frame"`, `"high"→"high angle, view from above"`; unknown tag falls back to itself; empty/null → `""`. `SB.BASE_QUALITY_PROMPT === "2d"`.
- **negativeAdd:** profile `negativeAdd` resolved by `resolveEntityForArch`; carried onto clones by `resolveLibsForArch`; no matching profile → `""`.
- **`_buildGenParams` merges** quality + comp/angle into `resolved_prompt` and merges style `negativeAdd` into `negative_prompt`.
- **Render-mode gating:** `renderMode:"bg"` → no character descs/action, keeps location, character LoRAs excluded from stack. `renderMode:"sprite"` → no location desc, keeps character desc, injects a "character sprite" prompt.
- **`segmentPrompt`:** `<tag> <line>` per segment; no composition / empty segments → `""`.
- **`placementRect`:** width = scale×canvas width; height keeps pose-map aspect; centered at (x,y); zero-dim image falls back to square.

**Run:** `node frontend/tests/directPath.test.js` → `All N assertions passed ✔`.

---

## extractChainOutputs.test.js

**Path:** `G:\StoryBoard\frontend\tests\extractChainOutputs.test.js`
**Module under test:** `ui/shot-video.js` — the WAN SVI extend-chain output extractors: `SB._viewUrlForFile`, `SB._extractVideoUrlFromNode`, `SB._extractLatentUrl`, `SB._extractImageUrlFromNode`.

**Node-id conventions encoded:** node **30** = own clip, **2326** = grown combined clip, **2319** = SaveLatent (fed back as `prev_latent`), **2324** = endframe still (seg 0), **2328** = endframe still (chain).

**Contracts asserted:**
- **`_viewUrlForFile`:** builds `/view?filename=...&subfolder=...&type=...` (defaults subfolder `""`, type `output`); `null`/no-filename → `null`.
- **`_extractVideoUrlFromNode(hist, pid, nodeId)`:** reads a video from **one specific node** (2326 vs 30 give **distinct** URLs). Missing node/promptId/null hist → `null`. Numeric nodeId coerced to string. **`images`-key fallback** (some VHS configs report video under `images`). Node with no video → `null`.
- **`_extractLatentUrl(hist, pid[, nodeId])`:** reads node 2319 (default) or explicit id; no latent node / null hist → `null`. **Generic-key fallback** — any output key holding a `.latent` file.
- **`_extractImageUrlFromNode`:** endframe stills from 2324/2328; numeric id works; missing node / null hist → `null`; **generic-key fallback** for an image-extension file; node without image → `null`.

**Run:** `node frontend/tests/extractChainOutputs.test.js` → prints `extractChainOutputs: N passed, 0 failed` and exits 0.

---

## featureWorkflows.test.js

**Path:** `G:\StoryBoard\frontend\tests\featureWorkflows.test.js`
**Module under test:** `ui/feature-workflows.js` — `SB.featureWorkflows` (aliased `FW`): `_layoutGraph`, `_suggestBindings`, `_missingRequired`, `_categoryOf`. (Per-feature workflow slots — visual node binder.)

**Contracts asserted — `_layoutGraph(graph)` (layered auto-layout):**
- Linear chain → depth 0/1/2 by data flow; `x` increases with depth; edge count correct; positive canvas size.
- **Diamond:** longest path drives depth (a node behind another on the long path gets the deeper depth); sink depth = longest path.
- **Cycle-safe:** a cyclic graph is laid out without hanging/throwing (both nodes present).
- **Dangling link** to a nonexistent node is ignored (0 edges).

**Contracts asserted — `_suggestBindings(spec, graph)`:**
- **Builtin carryover:** when the same node IDs are still present, the builtin binding + output root carry over.
- **Renumbered graph → class-hint disambiguation:** among ambiguous `image` fields, the **`LoadImage`** node is picked; a single save-like node (`VHS_VideoCombine`) becomes the output.
- **Truly ambiguous** (two `LoadImage`s) → **no auto-pick** (user binds by tap).
- **Unique exact field-name match** (seed) is bound.

**Contracts asserted — `_missingRequired(spec, bindings, outputs)`:** lists missing required roles + missing outputs (`["seed","output:9"]`); all bound → `[]`; **builder slots skip params** (need only outputs).

**Contracts asserted — `_categoryOf(classType)`:** `SaveImage`/`VHS_VideoCombine`→`save`, `CheckpointLoaderSimple`→`loader`, `CLIPTextEncode`→`text`, `KSampler`→`sample`, `LoadImage`→`media`, unknown→`other`.

**Run:** `node frontend/tests/featureWorkflows.test.js` → `All N assertions passed ✔`.

---

## genProgress.test.js

**Path:** `G:\StoryBoard\frontend\tests\genProgress.test.js`
**Modules under test:** `jobs.js` + `ui/gen-progress.js` — the **navigation-survival** fixes. Uses an elaborate FakeEl DOM that synthesizes an `_img` child when innerHTML contains `<img>`. Contains an async section (setTimeout 700ms).

**Contracts asserted — `SB.jobs.rebuildGenFromJob(job)`:** builds nav context from a job record — recovers `entityId`/`type`/`source` from `meta._returnTo`; carries `percent`/`previewUrl`/`jobId`/`label`; a shot job (no returnTo) infers `source:"shot"` and carries `shotIdx`.

**Contracts asserted — central shot-card painting (element resolved AT EVENT TIME):**
- Jobs started with **no per-job callbacks** get central painting. Progress painted onto a card **re-rendered after** the job started (e.g. navigate away & back): `_paintShotProgress` writes `"37%"`.
- `_paintShotPreview` creates the preview `<img>`, and **later frames update the same img** at event time.
- A pct overlay sits over the preview img; `_paintShotDone` clears the pulse animation and removes the overlay.
- With **no panel mounted**, painting is a safe no-op (doesn't throw).

**Contracts asserted — self-managed flows not double-painted:** a job started with `onProgress` is flagged self-managed (`job._cbs.onProgress`); central painting only happens via the gated listener (verifies the gate).

**Contracts asserted — `syncMini(feature)` rebuilds clobbered tracking:**
- When `_activeEntityGen` was cleared but a job still runs, `syncMini("storyboard")` rebuilds it from the registry, restores the global `_activeEntityGen`, and **shows a mini-preview** on non-entity panels.
- **Entity panels draw inline** → no floating overlay forced.
- **Stale tracking** (finished job, no other active jobs) is not kept.
- **Showcase jobs self-manage** their preview → NOT hijacked by `syncMini`.

**Contracts asserted — restore window / retention:**
- `SB.jobs.MAX_JOB_AGE_MS === 3h`. A **2h-old** in-flight job IS re-tracked after refresh (was orphaned under the old 30-min cutoff); a **4h-old** job is NOT; a **completed** job is NOT.
- `SB.jobs.RETAIN_MS >= 60s` — completed jobs stay queryable past the legacy 1s window; a restored job is queryable via `getById`.

**Run:** `node frontend/tests/genProgress.test.js` → `All N assertions passed ✔` (after the 700ms timer).

---

## jobResume.test.js

**Path:** `G:\StoryBoard\frontend\tests\jobResume.test.js`
**Modules under test:** `jobs.js` + `ui/quick-gen.js` — **universal job-resume navigation context** + result-restoration. The most comprehensive test in the suite (5 parts A–E).

**Part A — `start()` stamps `meta._returnTo`:** every gen path sets `SB._activeEntityGen` right before `SB.jobs.start()`; `start()` captures the FULL nav context onto `job.meta._returnTo`, recovering `entityId` even when the `start()` opts omit it. Verified for: showcase video (recovers entityId from gen, captures live `_charRefMode:"showcase"`), char-views (`charviews`), shot video (`source:"shot"`, real `shotIdx`, no charRefMode/entityId), quick-gen entity image (`entityType` carried, no shotIdx).

**Part B — `restore()` rebuilds `SB._activeEntityGen`:** a modern record (with `_returnTo`) rebuilds `entityId`/`type`/`source`/`jobId`/`percent`/`previewUrl` and attaches `returnTo`. A legacy record (no `_returnTo`) falls back to raw job fields (`_genSource`, `shotIdx`), `returnTo:null`.

**Part C — `_miniPreviewNavigate()` dispatch** (drives off the returnTo descriptor):
- **Showcase:** sets feature `characters`, `_charRefMode:"showcase"`, sets `_charRefLastEntityId` (prevents reset), sets `activeEntity`, and **reconstructs via `showcaseUI.open()`**.
- **Char-views / Ref-sheet:** set feature + `_charRefMode`, `_charRefLastEntityId`, but **do NOT call open()** (inline sheet view).
- **Shot:** navigates to storyboard + `_showShotDetail(idx)` + hides the mini-preview.
- **Entity image (no returnTo):** uses live gen fields; default panel; no charRefMode; no open().
- **Showcase via live-session fallback** (returnTo has no charRefMode): recovers `_charRefMode:"showcase"` + open() from `SB._showcaseSession`.
- **Unknown:** just dismiss (no navigation).
- **`SB._lastGenNav` fallback:** when gen state is cleared but the overlay is up, navigates from the preserved `_lastGenNav`.

**Part D — `_applyRestoredResult(job, result)` saves results:**
- **`wan_svi`/`ltx_chain`:** save `videoUrl` into the current shot media step, persist shots, call `addVideo` with the step image, re-render. Plain `video` still saves (regression).
- **SVI extend** (`wan_svi` + `meta.sviExtend`): **delegates to `_resumeSviExtendChain`** and **SKIPS the generic media-step save** (the driver owns the write) — fixes the refresh desync. If the hook returns `false`, falls back to the generic save.
- **Shot edits** (`edit_inpaint`/`edit_instruct`/`edit_color_paint`/`edit_outpaint`/`edit_camera`/`sam_segment`/`bg_remove`): delegate to `_autoSaveEditResult` with the **stripped editType** + prompt, exactly once, re-render. No editUrl → nothing saved.
- **A-Pose** (entity `edit_instruct` + `meta._apose`): pushed into `media.aposes` with `url`/`sourceUrl`, becomes active, characters persisted, asset added with `type:"apose"` (NOT `edit`), `parentUrl` = source; **not** routed through `addEdit`. Falls back to `outputs[0]` when no editUrl.
- **Refine image** (`meta._refine`): saves into THAT step, **preserving** the step's existing video/edits, **not clobbering** step 1; view advances to the step. Initial image (no `_refine`) replaces step 1 and resets view. Same for **entity refine** (`lastStepOutputs` keyed to step, asset `_step` = step).

**Part E — `isInProgress` gates "generating" UI:** running job (no completedAt/error) → true; completed/errored/null/undefined → false. (Prevents re-disabling WAN buttons on the onComplete rebuild while a finished job lingers ~1s.)

**Run:** `node frontend/tests/jobResume.test.js` → `PASS — jobResume: N assertions passed`.

---

## multiChar.test.js

**Path:** `G:\StoryBoard\frontend\tests\multiChar.test.js`
**Module under test:** `ui/gen-helpers.js` — `SB.shotCharacterIds`, `SB._buildGenParams` (multi-character shots, phase 5; direct-path since BW retirement). Also covers the **regional LoRA / Attention Couple** interaction.

**Contracts asserted — `shotCharacterIds(shot)`:** legacy scalar `characterId` → `[id]`; new `characterIds` array; `characterIds` **wins** over legacy scalar; empty array falls back to scalar; `{}`/`null` → `[]`; **falsy entries filtered**.

**Contracts asserted — `_buildGenParams` with two characters:**
- Every character in `resolved_prompt` in **selection order**; pose after all characters. **BW params retired.**
- `meta.character` = **primary** (legacy shape), `meta.characters` = all, `meta._resolvedChains.charactersAll` has an entry per character.
- **Ancestor hint reaches ONLY the primary** character's resolution (extra characters resolve without a hint).
- `output_prefix` names **both** characters (folder naming).
- Legacy single-id string works; no characters → empty descs, `meta.character:null`, `meta.characters:[]`.
- **bg render mode** ignores characters (keeps location).

**Contracts asserted — regional detail pass moves character LoRAs off the global stack:**
- AC on + regional chars + **detail pass ON (default):** each character's LoRA **AND** their text are dropped from the base (they live in the per-character detail passes / regions) — no cross-bleed.
- **Detail pass OFF:** character LoRAs stay on the global stack (identity fallback).

**Contracts asserted — Attention Couple arch gate (illustrious only):**
- **illustrious** + AC + a regional character → **AC engages** (`attentionCouple:true`, no `acUnsupportedArch`).
- **anima** + AC → does NOT engage (`attentionCouple:false`, `acUnsupportedArch:"anima"`).
- AC requested but **nothing regional** → off, and **not** flagged unsupported (no toast).

**Run:** `node frontend/tests/multiChar.test.js` → `All N assertions passed ✔`.

---

## perArchSettings.test.js

**Path:** `G:\StoryBoard\frontend\tests\perArchSettings.test.js`
**Module under test:** `state.js` — `SB._archSettingKey`, `SB.archSetting`, `SB.ARCH_SETTING_DEFAULTS`/`ARCH_SETTING_FIELDS`/`ARCH_LABELS`/`ARCH_DRAFT_PROMPTS`.

**Contracts asserted:**
- **Key format:** `_archSettingKey("flux","steps") === "arch_flux_steps"` (handles hyphenated archs like `z-image`).
- **`ARCH_SETTING_FIELDS.length === 7`** (seven per-arch fields).
- **Defaults via `archSetting({}, arch, field)`:** flux steps 20, z-image steps 8, z-image width 896, illustrious height 1216, illustrious cfg 7, illustrious sampler `dpmpp_2m`, flux cfg 3.5 (FluxGuidance), illustrious has a non-empty default negative, **anima default negative empty** (matches baked workflow).
- **Saved values override defaults**; **blank/null falls back to default**; **unknown arch → undefined**.
- **Draft dialect prompts:** every arch in `ARCH_LABELS` has an `ARCH_DRAFT_PROMPTS` string > 20 chars. illustrious mentions "tag"; **anima is HYBRID** (mentions HYBRID + tags + natural); flux mentions "natural".
- **Coverage:** every arch has every `ARCH_SETTING_FIELDS` field defined in `ARCH_SETTING_DEFAULTS`.

**Run:** `node frontend/tests/perArchSettings.test.js` → `PASS — perArchSettings: N assertions passed`.

---

## profileEditor.test.js

**Path:** `G:\StoryBoard\frontend\tests\profileEditor.test.js`
**Module under test:** `state.js` — `SB.normalizeProfiles`, `SB._syncFlatFromDefaultProfile` (per-arch profile-editor foundation).

**Contracts asserted — `normalizeProfiles(list)`:**
- **Arch-less profiles are dropped**; labels resolved from `ARCH_LABELS`; each gets a non-empty `id`; LoRAs normalized (`trigger` added, `strength` preserved).
- **Exactly one default:** the flagged one wins; if none flagged, the first becomes default; if multiple flagged, only the first stays default.
- Explicit `id` preserved.
- **Empty/null input → one empty default illustrious profile.**

**Contracts asserted — `_syncFlatFromDefaultProfile(entity)`:** flat `desc1`/`desc2`/`imageLoras` mirror the **DEFAULT** profile (not the first) — with the LoRA normalized on mirror. No-profiles entity → no-op (no throw).

**Run:** `node frontend/tests/profileEditor.test.js` → `PASS — profileEditor: N assertions passed`.

---

## quickgen.test.js

**Path:** `G:\StoryBoard\frontend\tests\quickgen.test.js`
**Modules under test:** `state.js` (`SB.entityPrimaryArch`) + `ui/mappings.js` (`styleArch`, `entityCompatibleWithStyle`, `filterEntitiesForArch`, `quickGenArchCandidates`, `resolveCheckpoint`, `applyOrientation`).

**Contracts asserted:**
- **`styleArch`:** from `modelArch`; defaults to `illustrious`; null → default.
- **`entityPrimaryArch`:** the `default`-flagged profile's arch wins regardless of order; first profile when none flagged; no profiles → default.
- **`entityCompatibleWithStyle`:** flux char + flux style → true; sdxl char + flux style → false; sdxl char + default(illustrious) style → true.
- **`filterEntitiesForArch(list, arch)`:** keeps only entities with a matching-arch profile; null list → `[]`.
- **`quickGenArchCandidates(target, type)`:** style target → just its own arch; non-style target → **all** its profile archs (caller random-picks); no profiles → default arch candidate.
- **`resolveCheckpoint(style, arch, settings)`:** style checkpoint wins for any arch (trimmed); else per-arch settings checkpoint; **illustrious falls back to legacy global `imgCheckpoint`**, per-arch illustrious checkpoint beats the legacy global; **non-illustrious never takes the SDXL global default** (→ null / workflow default).
- **`applyOrientation(w, h, orientation)` (1MP compute):** portrait reproduces a clean /64 non-square base; landscape inverts the aspect; square derives a true 1:1 at the same area (not long²); portrait is independent of input order; a **square base still yields a distinct (wider) landscape**; results are **divisible by 64**; **area preserved within ~12%**; default (no orientation) → portrait; zero/garbage base returns zeros (no throw).

**Run:** `node frontend/tests/quickgen.test.js` → `PASS — quickgen: N assertions passed`.

---

## readiness.test.js

**Path:** `G:\StoryBoard\frontend\tests\readiness.test.js`
**Modules under test:** `state.js` (`SB.entityProfileArchs`, `SB.entityReadyForArch`) + `ui/mappings.js` (`SB.formatArchWarnings`).

**Contracts asserted:**
- **`entityProfileArchs(entity)`:** deduped list of profile archs in **order preserved**; ignores null-arch/null profiles; no profiles / null → `[]`.
- **`entityReadyForArch(entity, arch)`:** true when a profile matches that arch; no profiles → false.
- **`formatArchWarnings(warnings, arch)`:** empty → `""`. Uses the arch **label** (`Flux`, `Anima`), names the entity, reports dropped LoRA count with correct pluralization (`"2 LoRAs skipped"` / `"1 LoRA skipped"`), reports the **prompt source** (`"prompt via canonical"` / `"prompt via default"`), and uses singular/plural entity-count phrasing (`"1 entity has"` / `"2 entities have"`). No lora bit when zero dropped.

**Run:** `node frontend/tests/readiness.test.js` → `PASS — readiness: N assertions passed`.

---

## sceneStyle.test.js

**Path:** `G:\StoryBoard\frontend\tests\sceneStyle.test.js`
**Modules under test:** `state.js` (`getSceneStyle`/`setSceneStyle`/`getSceneRoster`/`setSceneRoster`/`loadSceneRosters`, krea2 arch declarations) + **source-text checks** + **compile gates** for many UI files. Uses an in-memory `SB.db` + fixed project `p1`.

**Contracts asserted — per-scene style (increment 1):**
- `getSceneStyle` on unknown/empty/null → `null`.
- `setSceneStyle(scene, styleId)` creates the roster: stores `styleId`, imports the style into `roster.styles`, fresh roster has empty `characters`; re-picking the same style **does not duplicate**; changing the pick wins while both styles remain importable.
- **Legacy fallback:** a roster with no `styleId` falls back to `styles[0]`; explicit `styleId` wins over `styles[0]`; other roster fields (`characters`) preserved; clearing the pick (`null`) falls back to `styles[0]`.
- **No-ops:** empty/null scene label.
- **Persistence round-trip** through `SB.db` key `bw_scene_rosters_p1` (styleId persisted, cleared styleId persisted as `null`, roster shape intact).

**Contracts asserted — krea2 arch:** `ARCH_LABELS.krea2 === "Krea 2"`; `ARCH_SETTING_DEFAULTS.krea2` = `{width:896, height:1152, steps:12, cfg:1, sampler:"euler"}` (Turbo defaults); krea2 draft prompt is natural-language; `archSetting` reads defaults + overrides.

**Contracts asserted — legacy node-ID settings retired (source-text checks):** a list of legacy `node*` settings keys (`nodeSeed`, `nodeWidth`, `nodeMappingText`, `nodeBranchingWild`, `nodeCheckpoint`, `nodeSaveLatent`, `nodeLoadLatent`, `nodeLoadImageStep3`, `nodeSaveImageStep{1,2,3}`, `nodeVideoOutput`) are **removed from state.js**; the edit inpaint/instruct output nodes are **kept** (shot-edit.js still uses them). In `settings.js`: the "Image Workflow Nodes" / "Output Nodes" sections and `nodeBranchingWild` field are removed; `_archSettingsNodeDefs` intact.

**Contracts asserted — compile gates:** `new Function(source)` must not throw for: `storyboard-panels.js`, `composition-builder.js`, `entity-panels.js`, `settings.js`, `feature-workflows.js`, `shot-generate.js`, `shot-detail.js`, `workshop.js`, `image-detail.js`, `training-tools.js`, `gen-helpers.js`.

**Run:** `node frontend/tests/sceneStyle.test.js` → `PASS sceneStyle.test.js — N assertions`.

---

## seedData.test.js

**Path:** `G:\StoryBoard\frontend\tests\seedData.test.js`
**Module under test:** `seed-data.js` (builds `SB.SEED_DATA` at load; also loads `state.js` for `makeArchProfile`). Verifies the seed builds valid per-arch profiles at load.

**Contracts asserted:**
- **Characters have 4-arch profiles:** kael has 4 profiles spanning `["anima","flux","illustrious","z-image"]`, **exactly one default** (illustrious), a non-empty `canonical`. Each profile has a label, an `imageLoras` array, and an `id`. The **illustrious (tag dialect) desc1 differs from the flux (natural dialect) desc1**.
- **Every non-style seed entity** (`characters`, `locations`, `actions`) has 4 profiles, a `canonical` string, and exactly one default.
- **Styles stay flat** (no `profiles`), each has a `modelArch`; the seed styles span `illustrious`/`flux`/`anima`/`z-image`.
- **No entity carries the retired `variants` field** (all four types).

**Run:** `node frontend/tests/seedData.test.js` → `PASS — seedData: N assertions passed`.

---

## showcaseResume.test.js

**Path:** `G:\StoryBoard\frontend\tests\showcaseResume.test.js`
**Module under test:** `ui/showcase.js` — `SB.showcaseUI`: `_persistSession`/`_loadPersisted`, `_finishResumedPass` (showcase pass-resume seams).

**Contracts asserted — persist/load in-progress phase round-trip:**
- **Pass 2 in progress** → load keeps `phase:"pass2"`, carries `_activePromptId`/`_activePass`.
- **Pass 1 in progress** (no lowres yet) → `phase:"pass1"` (no lowres required).
- **Finished pass 1, nothing active** → `phase:"review"`.
- **Nothing usable** (no lowres, no active) → `null`.
- **Finished pass 2** (`finalUrl` present) → `phase:"done"`, `finalUrl` restored (survives reload/view switch).
- **Per-sheet independence:** `sheetIdx` 0 and 1 keep separate videos (`_loadPersisted(id, sheetIdx)`).

**Contracts asserted — `_finishResumedPass(info, url)`:**
- **Pass 2** → `finalUrl` set, `phase:"done"`, active markers cleared, one gallery clip registered (`type:"video"`, `meta.showcase:"final"`), state **persisted** under `bw_showcase_char1_0` (reload restores the done view).
- **Pass 1** → `lowresUrl` set, `phase:"review"`, clip registered (`meta.showcase:"pass1"`, `meta.lowres:true`), session persisted (resumable).

**Run:** `node frontend/tests/showcaseResume.test.js` → `PASS — showcaseResume: N assertions passed`.

---

## shotWanVideo.test.js

**Path:** `G:\StoryBoard\frontend\tests\shotWanVideo.test.js`
**Module under test:** `ui/shot-video.js` — `SB._snapWanFrames`, `SB._buildVideoPrompt`.

**Contracts asserted:**
- **`_snapWanFrames(n)`:** snaps a frame count to a valid **4n+1** value (81→81, 80→81, 100→101, 41→41); `0`/`undefined`/non-numeric → default **81**; result is always 4n+1.
- **`_buildVideoPrompt(shot)`:** the base video prompt is the combined **`desc2`** descriptions of the shot's entities, joined in **style, character, action, location** order (e.g. `"high-contrast noir lighting, a determined detective, walking slowly forward, a rain-soaked alley"`).

**Run:** `node frontend/tests/shotWanVideo.test.js` → prints `shotWanVideo: N passed, 0 failed`, exits 0.

---

## sviExtend.test.js

**Path:** `G:\StoryBoard\frontend\tests\sviExtend.test.js`
**Module under test:** `ui/shot-video.js` — the WAN SVI extend pure helpers (increments 4a/4b + branching tree + end-frame/anchor + system prompts). The largest video-side test.

**Contracts asserted:**
- **`_resolveShotWildcard(shot[, opts])`:** builds the wildcard path `Styles/<style>/<comp>/<angle>/<char>/<pose>/<loc>` from the shot; a per-segment `actionId` **override** swaps the pose; `null` override falls back to the shot pose. Threads `mapping`/`loraHigh`/`loraLow`.
- **`_ensureSviSegments` / `_addSviSegment`:** `ensure` seeds one **base** segment (`base:true`, pose/prompt/frames from the shot) and is **idempotent** (returns the same array). `addSviSegment` appends a non-base segment (default **33 frames**, empty prompt, `anchorSource:"initial"`, `endFrameUrl:null`).
- **`_buildSviSegmentBody(...)`:** `/api/video/wan-svi-chain` body — seg 0 has `single_shot_mode:"first_frame"`, snapped `length`, dims, wildcard/lora threaded, **no `prev_latent`/`prev_video`**; seg 1+ carries `prev_latent`/`prev_video`; `high_noise_unet`/`low_noise_unet` keys only when set; **seed** = explicit per-segment override (Redo) else `vs.wanSeed`.
- **`_extractSviSegmentOutputs`:** seg 0 → own clip (30) == combined; seg 1 → combined (2326) **differs** from own clip (30); latent from 2319; end frame from 2324 (seg 0) / 2328 (chain).
- **`_buildPoseSelectOptions`:** inline pose picker — `(inherit shot pose)` option, selected id marked, null selects inherit, empty actions → just inherit.
- **Branching tree model:** `_sviRoot` (base, `parentId:null`), `_sviActivePath`, `_addSviSegment` appends as a child of the active leaf and moves the leaf; `_branchSviSegment` creates a **sibling** (same parent, copies pose, keeps both takes), moves the active leaf; `_setActiveSviBranch` switches; **the base (root) is NOT special** — branching it forks a new root take (sibling root); `_removeSviSegment` removes a node and keeps the active leaf valid; **legacy flat-array migration** assigns ids + links child→parent + sets active leaf to the last node.
- **`_buildBaseEditorPanel`:** base-segment editor — has prompt/keywords textareas (values threaded), pose tag, frames input, LLM enhance button; **layout Keywords→Enhance→Prompt**; "New take" shown when done; **in-place Redo only when done + last (only node)**; a take-picker for >1 base take (selected marked). Not-done → neither button.
- **`_buildSviEngineSwitch`:** LTX/WAN buttons, correct `--active` marking per active engine.
- **Branching the BASE via `_branchSviSegment`** forks a **single** new base take (no downstream copies), seed reset to -1, status pending, seeded from base prompt/frames, outputs cleared; original take + its whole downstream preserved; two sibling root takes.
- **`_sviResumeApply` (4R refresh-resume):** finds the node by `segId`, marks it done (no re-render), writes `combinedUrl`/`latentUrl`/`endFrameUrl` from history; unknown segId → `null` (caller falls back to generic restore); single base with combined+latent → `allDone:true`; **missing latent keeps it pending** (driver re-renders to recover continuity); falls back to `result.videoUrl` when extraction is empty.
- **`_poseDesc2`:** returns a pose's `desc2`, falls back to `name`, empty for null.
- **Anchor + LLM-reference resolvers:** base anchors on the shot image; default seg anchor = shot image but the **LLM ref defaults to the PREVIOUS segment's end frame** (parent) when present, else the shot image; **explicit anchor selection drives the SVI anchor ONLY** — the LLM ref always uses the parent's end frame; `_buildAnchorCandidates` = `"initial"` + only **preceding rendered** nodes (excludes the node itself + downstream; skips unrendered preceding nodes).
- **`_systemPromptForEngine`:** WAN default has the "Beat 1" structure; wan blank → built-in default, setting overrides; ltx blank → `""` (workflow default stands), setting overrides; unknown engine → `""`.

**Run:** `node frontend/tests/sviExtend.test.js` → prints `sviExtend: N passed, 0 failed`, exits 0.

---

## trainingTools.test.js

**Path:** `G:\StoryBoard\frontend\tests\trainingTools.test.js`
**Module under test:** `ui/training-tools.js` — `SB._trainingDirectParams` (direct-path params builder for LoRA training-set generation; loads real `mappings.js` + `gen-helpers.js` vocab). The BW params this flow used to send were retired 2026-07-04.

**Contracts asserted:**
- **Full build:** quality token `"2d"` leads; style desc + trigger present; comp/angle descriptors resolved (`isometric`, `pov`); the **LEAF character's desc wins** over the parent (`berserker desc` used, `warrior desc` not); location desc present; `lora_stack` = style + leaf character; style `negativeAdd` merged into `negative_prompt`; `model_arch` from the style (`flux`); **style checkpoint wins**; `seed` passthrough; dimension fallbacks `[768,1360]`; **no BW params** (`path`/`mapping_styles`/`image_lora_mapping`/`lora_mapping`).
- **Minimal build (no entities):** no style → default arch `illustrious`; comp/angle text present even without entities (`full body in frame`, `view from side`); empty `lora_stack`; empty `negative_prompt`; **settings dimensions used** (`[1024,1024]`).

**Run:** `node frontend/tests/trainingTools.test.js` → `PASS trainingTools.test.js — N assertions`.

---

## wanLoraMapping.test.js

**Path:** `G:\StoryBoard\frontend\tests\wanLoraMapping.test.js`
**Module under test:** `ui/mappings.js` — `SB.buildWanLoraMapping` (high/low noise split). WAN LoRAs are stored as high/low pairs `{highPath, highStrength, lowPath, lowStrength, lowmem}`.

**Contracts asserted:**
- **HIGH side:** uses `highPath` + `highStrength`; a legacy single `path`/`strength` entry **falls back to the high side**. Output format: `tag:path@strength[:lowmem]` lines (e.g. `"ada:ada_high.safetensors@0.8:lowmem\nwalk:walk_legacy.safetensors@1"`).
- **LOW side:** uses `lowPath` + `lowStrength`; a legacy single-path entry (no low side) is **omitted** from the low mapping.
- **Default noise side is `"high"`** (back-compat).
- Empty libs → empty string.

**Run:** `node frontend/tests/wanLoraMapping.test.js` → prints `wanLoraMapping: N passed, 0 failed`, exits 0.

---

## workshop.test.js

**Path:** `G:\StoryBoard\frontend\tests\workshop.test.js`
**Module under test:** `ui/workshop.js` — `SB.workshop` (aliased `W`): the Reference Workshop (phase A). Loading the file is itself a syntax gate. Tests `pushStep`, `expandRect`, `clientPointToImage`, `splitBody`, module surface.

**Contracts asserted:**
- **`pushStep(state, entry)`:** linear history append; cursor at head; **rewind-and-branch drops the redo tail** (rewind to idx 1, push → history truncates the tail); branching from the original works.
- **`expandRect(W, H, dirs, factor)`:** extend-verb canvas geometry — extend right grows width (original at x:0, `grew:true`); all-sides grows both dims and re-centers the original; no direction → no growth; top extend pushes the original down.
- **`clientPointToImage(cx, cy, rect, natW, natH)`:** maps split tap-pin client coords to source pixels — center→center, top-left→(0,0), far corner **clamps to last px**, outside the image clamps, and **scales to natural size**.
- **`splitBody(prompt, {pos, neg})`:** no pins → `{prompt}` (blank prompt defaults to `"person"`); **pins present → prompt dropped**, `nx`/`ny` stripped (only `x`/`y` kept); negative-only pins also override; both pin kinds together.
- **Module surface:** `open`/`close` exported.

**Run:** `node frontend/tests/workshop.test.js` → `All N assertions passed ✔`.

---

## What the test suite tells us about intended behavior

**1. The app is arch-first.** A large cluster of tests (`archProfiles`, `archResolve`, `archSync`, `profileEditor`, `perArchSettings`, `quickgen`, `readiness`, `seedData`) encode a **per-arch render-profile** model that has fully replaced the legacy flat `desc1`/`desc2`/`imageLoras` fields (though those are retained read-through during deprecation). Every non-style entity carries 4 profiles (illustrious/flux/anima/z-image, plus krea2 registered) with exactly one default; styles stay flat and carry a `modelArch`. Resolution is deterministic: **matching profile → canonical → default → legacy**, with **LoRAs hard-excluded on arch mismatch**. Per-arch generation settings (7 fields) and per-arch draft-prompt dialects (tag vs natural vs hybrid) are first-class.

**2. The BranchingWildcard (BW) mapping path is fully retired** (2026-07-04). `directPath`, `multiChar`, and `trainingTools` all explicitly assert the OLD params (`path`, `mapping_styles`, `image_lora_mapping`, `lora_mapping`) are **never sent** and the mapping builders **never called** for image gen. The new contract is a flat `resolved_prompt` + `lora_stack`, built from arch-resolved entities, with quality/comp/angle/negativeAdd parity to the old BW mappings. WAN video still uses wildcard paths + high/low LoRA mappings (`sviExtend`, `wanLoraMapping`).

**3. Multi-character + regional control is a coherent system.** `multiChar` + `detailRegions` + `compositionTab` + `builderStage` describe: shots hold `characterIds` (arrays, legacy scalar fallback); the shelf+stage builder produces placements/segments/pose-composites; **Attention Couple is gated to illustrious only** (anima etc. fall back and report `acUnsupportedArch`); and **regional LoRA isolation** works by moving each character's LoRA + text off the global base into per-character detail passes (refine step 2), avoiding cross-bleed.

**4. Everything survives a refresh.** `jobResume`, `genProgress`, `showcaseResume`, and the SVI-resume parts of `sviExtend` collectively encode a universal job-resume story: `jobs.start()` stamps a full `_returnTo` nav descriptor; `restore()` rebuilds tracking; the mini-preview navigates back to the exact view (showcase/char-views/ref-sheet/shot/entity); `_applyRestoredResult` writes each result type into the right place (video steps, edits with stripped types, A-Poses as apose assets, refines into their own step without clobbering step 1); progress paints onto re-rendered cards at event time; and long video jobs survive up to 3h (was 30 min). Live per-item gen state is kept in module maps outside the DOM so panel re-renders don't drop previews.

**5. Custom + per-feature workflows are a visual node-binding system.** `customWorkflows` + `featureWorkflows` describe importing arbitrary ComfyUI graphs, auto-laying them out (layered, cycle-safe), suggesting bindings via builtin carryover + class-hint disambiguation (declining to guess when truly ambiguous), validating required roles/outputs, and extracting declared outputs (images/videos/texts) from history with URL-encoding.

**6. Reference/character sheets + workshop.** `bookImageList`, `buildSheetCells`, and `workshop` cover the gallery-book flattening, the per-cell Ref/Views sheet model (now with a dedicated A-Pose cell + merged multi-view angles), and the Reference Workshop's undo/branch history, extend-canvas geometry, and SAM-split tap-pin mapping.

**7. Test-hygiene notes for the maintainer:**
- `buildSheetCells.test.js` is a **confirmed pre-existing failure** — its refsheet section encodes an obsolete `front`/`isFront` cell model; the source now emits an `apose` cell + merged defs. The charviews half is still correct. Fix the test (or shim the source) before relying on a green run.
- The suite has **no runner/aggregator** — each file is invoked individually and self-reports pass/fail via exit code. Success lines vary (`PASS — X`, `All N assertions passed ✔`, `X: N passed, 0 failed`), and a couple of files (`genProgress`, and any with awaits) report **after async timers**, so a naive "run all and grep PASS" harness must wait for process exit, not just stdout.
- Every file doubles as a **compile/syntax gate** for the source it `eval`s; `sceneStyle.test.js` additionally compile-gates 11 UI modules explicitly.
