/**
 * Node test for the WAN SVI extend pure helpers in shot-video.js (Increment 4a/4b):
 *   SB._resolveShotWildcard(shot, opts) — per-segment pose (action) override.
 *   SB._ensureSviSegments / SB._addSviSegment — segment model on the shot.
 *   SB._buildSviSegmentBody — /api/video/wan-svi-chain body for one segment.
 *   SB._extractSviSegmentOutputs — own clip (30) / combined (2326) / latent (2319).
 *
 * Run with:  node frontend/tests/sviExtend.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
window.SB = window.SB || {};

// Stubs for the entity/wildcard deps used by _resolveShotWildcard.
SB.loadEntities = (kind) => ({
    styles:     [{ id: "st", name: "Anime",  tag: "anime_cel" }],
    characters: [{ id: "ch", name: "Kael",   tag: "kael" }],
    locations:  [{ id: "lo", name: "Forest", tag: "elderwood" }],
    actions:    [{ id: "walk", name: "Walking", tag: "walking" },
                 { id: "cast", name: "Casting", tag: "casting_spell" }],
})[kind] || [];
SB._resolveEntityPath = (kind, ent) => ({ tags: [ent.tag] });
// Single-value comps/angles => deterministic path (pick() has no choice).
SB.loadSettings = () => ({ compositions: "Full", angles: "side",
    wanSeed: -1, wanFrameRate: 16, wanCrf: 19 });
SB.buildCombinedMapping = () => "MAP";
SB.buildWanLoraMapping = (libs, lvl) => (lvl === "high" ? "HI" : "LO");
SB.escapeHtml = (s) => String(s == null ? "" : s);
SB._currentStepImage = (shot) => (shot && shot.imageUrl) || "/shot.png";
// Multi-character helper (real impl in gen-helpers.js, phase 5)
SB.shotCharacterIds = (shot) => (shot && Array.isArray(shot.characterIds) && shot.characterIds.length)
    ? shot.characterIds.filter(Boolean)
    : (shot && shot.characterId ? [shot.characterId] : []);

const SRC = path.join(__dirname, "..", "src", "ui", "shot-video.js");
const indirectEval = eval;
indirectEval(fs.readFileSync(SRC, "utf8"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

const shot = { styleId: "st", characterId: "ch", actionId: "walk", locationId: "lo",
               _wanSviPrompt: "base prompt", _wanSingleFrames: 81 };

// ── _resolveShotWildcard: base vs per-segment pose override ──
const wcBase = SB._resolveShotWildcard(shot);
eq(wcBase.path, "Styles/anime_cel/Full/side/kael/walking/elderwood", "base path uses shot pose (walking)");
eq(wcBase.mapping, "MAP", "mapping from buildCombinedMapping");
eq(wcBase.loraHigh, "HI", "high lora mapping");
eq(wcBase.loraLow, "LO", "low lora mapping");

const wcCast = SB._resolveShotWildcard(shot, { actionId: "cast" });
eq(wcCast.path, "Styles/anime_cel/Full/side/kael/casting_spell/elderwood", "override swaps pose to casting_spell");

const wcNullOverride = SB._resolveShotWildcard(shot, { actionId: null });
eq(wcNullOverride.path, wcBase.path, "null actionId override falls back to shot pose");

// ── _ensureSviSegments / _addSviSegment ──
const s2 = { actionId: "walk", actionAncestors: null, _wanSviPrompt: "p0", _wanSingleFrames: 81 };
const segs = SB._ensureSviSegments(s2);
eq(segs.length, 1, "ensure seeds one base segment");
eq(segs[0].base, true, "segment 0 is base");
eq(segs[0].poseActionId, "walk", "base pose from shot.actionId");
eq(segs[0].prompt, "p0", "base prompt from shot._wanSviPrompt");
eq(segs[0].frames, 81, "base frames from shot._wanSingleFrames");
ok(SB._ensureSviSegments(s2) === segs, "ensure is idempotent (same array)");

const seg1 = SB._addSviSegment(s2, "cast", null);
eq(s2._sviSegments.length, 2, "addSviSegment appends");
eq(seg1.base, false, "appended segment is not base");
eq(seg1.poseActionId, "cast", "appended segment pose id");
eq(seg1.frames, 33, "appended segment default frames 33");
eq(seg1.prompt, "", "appended segment default empty prompt");
eq(seg1.anchorSource, "initial", "appended segment default anchorSource = initial");
eq(seg1.endFrameUrl, null, "appended segment default endFrameUrl = null");

// ── _buildSviSegmentBody ──
const dims = { width: 1280, height: 720 };
const vs = { wanSeed: -1, wanFrameRate: 16, wanCrf: 19 };
const wc = { path: "P", mapping: "M", loraHigh: "H", loraLow: "L" };

const body0 = SB._buildSviSegmentBody({ imgUrl: "/v", prompt: "p", frames: 33, segmentIndex: 0, dims, vs, wildcard: wc });
eq(body0.segment_index, 0, "seg 0 index");
eq(body0.single_shot_mode, "first_frame", "single_shot_mode");
eq(body0.length, 33, "frames snapped (33 stays 33)");
eq(body0.width, 1280, "width from dims");
eq(body0.wildcard_path, "P", "wildcard path threaded");
eq(body0.lora_mapping_high, "H", "high lora threaded");
ok(!("prev_latent" in body0), "seg 0 has no prev_latent");
ok(!("prev_video" in body0), "seg 0 has no prev_video");

const body1 = SB._buildSviSegmentBody({ imgUrl: "/v", prompt: "cast", frames: 33, segmentIndex: 1, dims, vs, wildcard: wc, prev: { latentUrl: "/lat", videoUrl: "/vid" } });
eq(body1.segment_index, 1, "seg 1 index");
eq(body1.prev_latent, "/lat", "seg 1 prev_latent");
eq(body1.prev_video, "/vid", "seg 1 prev_video");

const body1unet = SB._buildSviSegmentBody({ imgUrl: "/v", prompt: "p", frames: 33, segmentIndex: 1, dims,
    vs: Object.assign({}, vs, { wanHighNoiseUnet: "H.sft", wanLowNoiseUnet: "L.sft" }),
    wildcard: wc, prev: { latentUrl: "/l", videoUrl: "/v2" } });
eq(body1unet.high_noise_unet, "H.sft", "unet keys included when set");
eq(body1unet.low_noise_unet, "L.sft", "low unet included when set");
ok(!("high_noise_unet" in body0), "no unet key when unset");

// seed: explicit per-segment override (used by Redo) vs settings fallback
eq(SB._buildSviSegmentBody({ imgUrl: "/v", prompt: "p", frames: 33, segmentIndex: 1, dims, vs, wildcard: wc, prev: { latentUrl: "/l", videoUrl: "/v2" }, seed: -1 }).seed, -1, "explicit seed override is used");
eq(SB._buildSviSegmentBody({ imgUrl: "/v", prompt: "p", frames: 33, segmentIndex: 0, dims, vs: { wanSeed: 42 }, wildcard: wc }).seed, 42, "seed falls back to vs.wanSeed when no override");

// ── _extractSviSegmentOutputs ──
const hist = { raw: { "pid": { outputs: {
    "30":   { gifs:    [{ filename: "own.mp4",         subfolder: "SB_svi",  type: "output" }] },
    "2326": { gifs:    [{ filename: "combined.mp4",    subfolder: "SB_svi",  type: "output" }] },
    "2319": { latents: [{ filename: "x_00001_.latent", subfolder: "latents", type: "output" }] },
    "2324": { images:  [{ filename: "endframe_0.png",  subfolder: "",        type: "output" }] },
    "2328": { images:  [{ filename: "endframe_1.png",  subfolder: "",        type: "output" }] },
} } } };
const out0 = SB._extractSviSegmentOutputs(hist, "pid", 0);
eq(out0.clipUrl, "/view?filename=own.mp4&subfolder=SB_svi&type=output", "seg 0 own clip");
eq(out0.combinedUrl, out0.clipUrl, "seg 0 combined == own clip");
eq(out0.latentUrl, "/view?filename=x_00001_.latent&subfolder=latents&type=output", "seg 0 latent");
eq(out0.endFrameUrl, "/view?filename=endframe_0.png&subfolder=&type=output", "seg 0 end frame (node 2324)");

const out1 = SB._extractSviSegmentOutputs(hist, "pid", 1);
eq(out1.clipUrl, "/view?filename=own.mp4&subfolder=SB_svi&type=output", "seg 1 own clip (node 30)");
eq(out1.combinedUrl, "/view?filename=combined.mp4&subfolder=SB_svi&type=output", "seg 1 combined (node 2326)");
ok(out1.combinedUrl !== out1.clipUrl, "seg 1 combined differs from own clip");
eq(out1.endFrameUrl, "/view?filename=endframe_1.png&subfolder=&type=output", "seg 1 end frame (node 2328)");

// ── _buildPoseSelectOptions (inline pose picker, Increment 4c-1) ──
const poseActions = [{ id: "walk", name: "Walking", tag: "walking" },
                     { id: "cast", name: "Casting", tag: "casting_spell" }];
eq(SB._buildPoseSelectOptions(poseActions, "cast"),
   '<option value="">(inherit shot pose)</option>' +
   '<option value="walk">Walking (walking)</option>' +
   '<option value="cast" selected>Casting (casting_spell)</option>',
   "pose options: selected id marked, inherit not selected");
eq(SB._buildPoseSelectOptions(poseActions, null),
   '<option value="" selected>(inherit shot pose)</option>' +
   '<option value="walk">Walking (walking)</option>' +
   '<option value="cast">Casting (casting_spell)</option>',
   "pose options: null selects inherit");
eq(SB._buildPoseSelectOptions([], "x"),
   '<option value="">(inherit shot pose)</option>',
   "empty actions -> just the inherit option");

// ── branching tree model + helpers ──
const ts = { actionId: "walk", _wanSviPrompt: "p0", _wanSingleFrames: 81 };
const tsegs = SB._ensureSviSegments(ts);
const root = SB._sviRoot(tsegs);
ok(root && root.base === true && root.parentId == null, "root is base with null parentId");
ok(!!root.id, "root has an id");
eq(ts._sviActiveLeafId, root.id, "active leaf starts at root");

const a1 = SB._addSviSegment(ts, "cast", null);
eq(a1.parentId, root.id, "append is a child of the active leaf (root)");
eq(ts._sviActiveLeafId, a1.id, "active leaf moves to the new append");
eq(JSON.stringify(SB._sviActivePath(tsegs, ts._sviActiveLeafId).map(function (n) { return n.id; })),
   JSON.stringify([root.id, a1.id]), "active path = root -> a1");

const b1 = SB._branchSviSegment(ts, a1.id);
ok(b1 && b1.id !== a1.id, "branch creates a new node");
eq(b1.parentId, a1.parentId, "branch is a sibling (same parent)");
eq(b1.poseActionId, "cast", "branch copies the original's pose");
ok(!!SB._sviById(tsegs, a1.id), "original take still exists (branch keeps both)");
eq(ts._sviActiveLeafId, b1.id, "active leaf follows the new take");
eq(SB._sviSiblings(tsegs, a1.id).length, 2, "a1 now has 2 takes");
eq(JSON.stringify(SB._sviActivePath(tsegs, ts._sviActiveLeafId).map(function (n) { return n.id; })),
   JSON.stringify([root.id, b1.id]), "active path now root -> b1");

SB._setActiveSviBranch(ts, a1.id);
eq(ts._sviActiveLeafId, a1.id, "switching take updates active leaf to a1");

// The base (root) is NOT special — branching it forks a new root take (use a
// fresh shot so ts's active-leaf state below is untouched).
(function () {
    const rt = { actionId: "walk", _wanSviPrompt: "p", _wanSingleFrames: 81 };
    SB._ensureSviSegments(rt);
    const rtRoot = SB._sviRoot(rt._sviSegments);
    const rtTake = SB._branchSviSegment(rt, rtRoot.id);
    ok(rtTake && rtTake.base === true && rtTake.parentId == null && rtTake.id !== rtRoot.id,
       "base (root) branches into a new root take (sibling root)");
    eq(SB._sviSiblings(rt._sviSegments, rtTake.id).length, 2, "two root takes (siblings)");
})();

SB._setActiveSviBranch(ts, b1.id);
SB._removeSviSegment(ts, b1.id);
ok(!SB._sviById(ts._sviSegments, b1.id), "removed node is gone");
ok(!!SB._sviById(ts._sviSegments, root.id), "root remains after removal");
ok(!!SB._sviById(ts._sviSegments, ts._sviActiveLeafId), "active leaf is valid after removal");

// migration of a legacy flat array (no ids/parentId)
const legacy = { _sviSegments: [
    { base: true, poseActionId: "walk", prompt: "b", frames: 81, status: "done" },
    { base: false, poseActionId: "cast", prompt: "c", frames: 33, status: "pending" },
] };
const mig = SB._ensureSviSegments(legacy);
ok(!!(mig[0].id && mig[1].id), "migration assigns ids");
eq(mig[1].parentId, mig[0].id, "migration links child -> parent (linear)");
eq(legacy._sviActiveLeafId, mig[1].id, "migration sets active leaf to the last node");

// ── _buildBaseEditorPanel (Increment 1: base segment editor) ──
(function () {
    // done + last (base is the only node): both "New take" and in-place "Redo".
    const h = SB._buildBaseEditorPanel({ poseTag: "walking", keywords: "kw text", prompt: "base p", frames: 81, done: true, isLast: true });
    ok(h.indexOf("svi-base-prompt") !== -1, "base panel has a prompt textarea");
    ok(h.indexOf("base p") !== -1, "base panel threads the prompt value");
    ok(h.indexOf("svi-base-keywords") !== -1, "base panel has a keywords textarea");
    ok(h.indexOf("kw text") !== -1, "base panel threads the keywords value");
    ok(h.indexOf("walking") !== -1, "base panel shows the shot pose tag");
    ok(h.indexOf('value="81"') !== -1, "base panel frames input uses the node frames");
    ok(h.indexOf("svi-base-enhance") !== -1, "base panel has the LLM enhance button");
    ok(h.indexOf("svi-base-newtake") !== -1, "New take shown when done");
    ok(h.indexOf("svi-base-reroll") !== -1, "in-place Redo shown when done + last (only node)");
    ok(h.indexOf("svi-base-take-picker") === -1, "no take picker for a single base take");
    // Layout: Keywords → Enhance → Prompt (Enhance generates the prompt FROM keywords).
    ok(h.indexOf("svi-base-keywords") < h.indexOf("svi-base-enhance") &&
       h.indexOf("svi-base-enhance") < h.indexOf("svi-base-prompt"),
       "Enhance sits between Keywords and Prompt (keywords→enhance→prompt)");

    // done but NOT last (base has downstream): New take, but NO in-place Redo.
    const hMid = SB._buildBaseEditorPanel({ poseTag: "walking", prompt: "p", frames: 81, done: true, isLast: false });
    ok(hMid.indexOf("svi-base-newtake") !== -1, "New take shown for a done base with downstream");
    ok(hMid.indexOf("svi-base-reroll") === -1, "in-place Redo hidden when the base has downstream");

    // not done: neither button.
    const h2 = SB._buildBaseEditorPanel({ poseTag: "walking", prompt: "p", frames: 33, done: false });
    ok(h2.indexOf("svi-base-newtake") === -1, "no New take when not done");
    ok(h2.indexOf("svi-base-reroll") === -1, "no Redo when not done");
    ok(h2.indexOf('value="33"') !== -1, "base panel frames defaults to the passed value");

    const h3 = SB._buildBaseEditorPanel({ poseTag: "walking", prompt: "p", frames: 33, done: true, isLast: true,
        takes: [{ id: "b1", label: "take 1", selected: true }, { id: "b2", label: "take 2", selected: false }] });
    ok(h3.indexOf("svi-base-take-picker") !== -1, "take picker shown for >1 base take");
    ok(h3.indexOf("take 2") !== -1, "take picker lists every base take");
    ok(h3.indexOf('value="b1" selected') !== -1, "selected base take is marked");
})();

// ── _buildSviEngineSwitch (Increment 2: filmstrip header engine switch) ──
(function () {
    const sw = SB._buildSviEngineSwitch("wan");
    ok(sw.indexOf('data-svi-engine="ltx"') !== -1, "engine switch has an LTX button");
    ok(sw.indexOf('data-svi-engine="wan"') !== -1, "engine switch has a WAN button");
    ok(sw.indexOf('wan-engine-btn--active" data-svi-engine="wan"') !== -1, "WAN marked active when active=wan");
    ok(sw.indexOf('wan-engine-btn--active" data-svi-engine="ltx"') === -1, "LTX not active when active=wan");
    const ltx = SB._buildSviEngineSwitch("ltx");
    ok(ltx.indexOf('wan-engine-btn--active" data-svi-engine="ltx"') !== -1, "LTX marked active when active=ltx");
    ok(ltx.indexOf('wan-engine-btn--active" data-svi-engine="wan"') === -1, "WAN not active when active=ltx");
})();

// ── Branching the BASE via _branchSviSegment: forks a new single base take,
//    preserving the old base + its whole downstream chain ──
(function () {
    const bs = { actionId: "walk", _wanSviPrompt: "p0", _wanSingleFrames: 81 };
    SB._ensureSviSegments(bs);

    // Add + mark a downstream segment as rendered, then branch the base.
    const seg = SB._addSviSegment(bs, "cast", null);
    seg.prompt = "cast p"; seg.frames = 33; seg.status = "done";
    seg.combinedUrl = "/cmb2"; seg.latentUrl = "/lat2";
    const root0 = SB._sviRoot(bs._sviSegments);
    root0.status = "done"; root0.clipUrl = "/c"; root0.combinedUrl = "/cmb"; root0.latentUrl = "/lat";
    const before = bs._sviSegments.length;

    const newBase = SB._branchSviSegment(bs, root0.id);
    ok(newBase && newBase.base === true && newBase.parentId == null, "new base take is a parentId:null root");
    ok(newBase.id !== root0.id, "new base take has a fresh id");
    eq(bs._sviSegments.length, before + 1, "branch adds ONLY a new base (no downstream copies)");
    eq(newBase.seed, -1, "new base take seed reset to -1");
    eq(newBase.status, "pending", "new base take is pending");
    eq(newBase.prompt, root0.prompt, "new base take seeded from the base prompt");
    eq(newBase.frames, root0.frames, "new base take seeded from the base frames");
    ok(!newBase.combinedUrl && !newBase.latentUrl, "new base take outputs cleared");

    const np = SB._sviActivePath(bs._sviSegments, bs._sviActiveLeafId);
    eq(np.length, 1, "new active path is just the new base (user re-extends from it)");
    eq(np[0].id, newBase.id, "active path is the new base take");

    // Original take (old base + its downstream) preserved; base takes are siblings.
    ok(!!SB._sviById(bs._sviSegments, root0.id) && !!SB._sviById(bs._sviSegments, seg.id), "original take preserved intact");
    eq(SB._sviChildren(bs._sviSegments, root0.id).length, 1, "old base still has its downstream segment");
    eq(SB._sviSiblings(bs._sviSegments, newBase.id).length, 2, "two base takes now (sibling roots)");
})();

// ── _sviResumeApply (4R: refresh-resume writes outputs back onto the chain node) ──
(function () {
    const hist = { raw: { "pidBase": { outputs: {
        "30":   { gifs:    [{ filename: "base.mp4",        subfolder: "SB_svi",  type: "output" }] },
        "2319": { latents: [{ filename: "b_00001_.latent", subfolder: "latents", type: "output" }] },
        "2324": { images:  [{ filename: "base_end.png",    subfolder: "",        type: "output" }] },
    } } } };

    // Base + one pending append; resume the BASE (segmentIndex 0).
    const rs = { actionId: "walk", _wanSviPrompt: "p0", _wanSingleFrames: 81 };
    SB._ensureSviSegments(rs);
    const base = SB._sviRoot(rs._sviSegments);
    const seg2 = SB._addSviSegment(rs, "cast", null); seg2.prompt = "cast p";
    const r1 = SB._sviResumeApply(rs,
        { shotIdx: 0, type: "wan_svi", promptId: "pidBase", meta: { sviExtend: true, segmentIndex: 0, segId: base.id } },
        { histData: hist, videoUrl: "/fallback.mp4" });
    ok(r1 && r1.node === base, "resumeApply finds the base node by segId");
    eq(base.status, "done", "base marked done on resume (no re-render)");
    eq(base.combinedUrl, "/view?filename=base.mp4&subfolder=SB_svi&type=output", "base combinedUrl = own clip (seg 0)");
    eq(base.latentUrl, "/view?filename=b_00001_.latent&subfolder=latents&type=output", "base latentUrl from node 2319");
    eq(base.endFrameUrl, "/view?filename=base_end.png&subfolder=&type=output", "base endFrameUrl from node 2324 on resume");
    ok(r1.hasPending === true && r1.allDone === false, "still pending (seg 2 not done)");

    // Unknown segId -> null (caller falls back to the generic restore save).
    eq(SB._sviResumeApply(rs, { promptId: "x", meta: { sviExtend: true, segId: "nope" } }, {}), null,
       "resumeApply returns null for an unknown segId");

    // Single base WITH combined+latent -> allDone (driver will just finalize).
    const rs3 = { actionId: "walk", _wanSviPrompt: "p", _wanSingleFrames: 81 };
    SB._ensureSviSegments(rs3);
    const base3 = SB._sviRoot(rs3._sviSegments);
    const r3 = SB._sviResumeApply(rs3,
        { shotIdx: 0, promptId: "pidBase", meta: { sviExtend: true, segmentIndex: 0, segId: base3.id } },
        { histData: hist, videoUrl: "/f.mp4" });
    ok(r3.allDone === true, "single base with combined+latent -> allDone");

    // videoUrl fallback when histData lacks the nodes; missing latent keeps it
    // pending (driver re-renders to recover continuity).
    const rs2 = { actionId: "walk", _wanSviPrompt: "p", _wanSingleFrames: 81 };
    SB._ensureSviSegments(rs2);
    const base2 = SB._sviRoot(rs2._sviSegments);
    const r2 = SB._sviResumeApply(rs2,
        { shotIdx: 0, promptId: "none", meta: { sviExtend: true, segmentIndex: 0, segId: base2.id } },
        { histData: {}, videoUrl: "/only.mp4" });
    eq(base2.combinedUrl, "/only.mp4", "falls back to result.videoUrl when extraction empty");
    ok(r2.allDone === false, "no latent -> still pending (re-render recovers continuity)");
})();

// ── _poseDesc2 ──
const acts = [{ id: "cast", name: "Casting", tag: "casting_spell", desc2: "channeling magic, arcane circles" },
              { id: "idle", name: "Idle", tag: "idle" }];
eq(SB._poseDesc2(acts, "cast"), "channeling magic, arcane circles", "poseDesc2 returns desc2");
eq(SB._poseDesc2(acts, "idle"), "Idle", "poseDesc2 falls back to name when no desc");
eq(SB._poseDesc2(acts, null), "", "poseDesc2 empty for null pose");

// ── anchor + LLM-reference resolvers + anchor options (end-frame feature) ──
(function () {
    const rs = { actionId: "walk", imageUrl: "/shot.png", _wanSviPrompt: "p0", _wanSingleFrames: 81 };
    const segs = SB._ensureSviSegments(rs);
    const base = SB._sviRoot(segs);
    const seg1 = SB._addSviSegment(rs, "cast", null);   // child of base
    const seg2 = SB._addSviSegment(rs, "walk", null);   // child of seg1

    // Base always anchors on the shot image.
    eq(SB._sviResolveAnchorImg(rs, segs, base), "/shot.png", "base anchor = shot image");
    // Default (anchorSource 'initial'): SVI anchor stays the shot image...
    eq(SB._sviResolveAnchorImg(rs, segs, seg1), "/shot.png", "default seg anchor = shot image");
    // ...but the LLM ref defaults to the PREVIOUS segment's end frame when present.
    base.endFrameUrl = "/end_base.png";
    eq(SB._sviResolveLlmRef(rs, segs, seg1), "/end_base.png", "seg1 LLM ref = base end frame (parent)");
    // Parent not rendered yet -> LLM ref falls back to the shot image.
    eq(SB._sviResolveLlmRef(rs, segs, seg2), "/shot.png", "seg2 LLM ref falls back to shot image (parent not rendered)");
    seg1.endFrameUrl = "/end_seg1.png";
    eq(SB._sviResolveLlmRef(rs, segs, seg2), "/end_seg1.png", "seg2 LLM ref = seg1 end frame once rendered");

    // Explicit anchor selection drives the SVI anchor ONLY. The LLM ref is
    // independent — it always uses the PREVIOUS segment's (parent) end frame, so
    // prompting stays consistent no matter which anchor image is chosen.
    seg2.anchorSource = base.id;
    eq(SB._sviResolveAnchorImg(rs, segs, seg2), "/end_base.png", "explicit anchor -> base end frame");
    eq(SB._sviResolveLlmRef(rs, segs, seg2), "/end_seg1.png", "LLM ref stays the parent (seg1) end frame regardless of anchor");
    // Selected anchor with no end frame -> fall back to shot image.
    base.endFrameUrl = null;
    eq(SB._sviResolveAnchorImg(rs, segs, seg2), "/shot.png", "selected anchor missing end frame -> shot image");
    base.endFrameUrl = "/end_base.png";

    // Anchor candidates: "initial" + only PRECEDING rendered nodes (base, seg1) for seg2.
    const apath = SB._sviActivePath(rs._sviSegments, rs._sviActiveLeafId);
    const cands = SB._buildAnchorCandidates(apath, seg2, "/shot.png");
    eq(cands.map(function (c) { return c.value; }), ["initial", base.id, seg1.id], "candidates: initial + preceding rendered nodes");
    eq(cands[0].imgUrl, "/shot.png", "initial candidate uses the shot image");
    eq(cands[1].imgUrl, "/end_base.png", "base candidate uses its end frame");
    eq(cands[1].label, "Base end", "base candidate label");
    ok(cands.every(function (c) { return c.value !== seg2.id; }), "excludes the node itself + downstream");
    // A not-yet-rendered preceding node (no endFrameUrl) is skipped.
    seg1.endFrameUrl = null;
    eq(SB._buildAnchorCandidates(apath, seg2, "/shot.png").map(function (c) { return c.value; }), ["initial", base.id], "unrendered preceding node is skipped");
    seg1.endFrameUrl = "/end_seg1.png";
})();

// ── _systemPromptForEngine (per-engine LLM system prompts) ──
ok(SB.WAN_SYSTEM_PROMPT_DEFAULT.indexOf("Beat 1") !== -1, "WAN default prompt has the beats structure");
eq(SB._systemPromptForEngine("wan", {}), SB.WAN_SYSTEM_PROMPT_DEFAULT, "wan blank -> built-in default");
eq(SB._systemPromptForEngine("wan", { wanSystemPrompt: "custom wan" }), "custom wan", "wan setting overrides");
eq(SB._systemPromptForEngine("ltx", {}), "", "ltx blank -> empty (workflow default stands)");
eq(SB._systemPromptForEngine("ltx", { ltxSystemPrompt: "custom ltx" }), "custom ltx", "ltx setting overrides");
eq(SB._systemPromptForEngine("other", {}), "", "unknown engine -> empty");

// ── report ──
console.log(`\nsviExtend: ${passed} passed, ${failures.length} failed`);
failures.forEach((f) => console.log("  ✗ " + f));
process.exit(failures.length ? 1 : 0);
