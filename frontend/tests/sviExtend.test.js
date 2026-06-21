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
} } } };
const out0 = SB._extractSviSegmentOutputs(hist, "pid", 0);
eq(out0.clipUrl, "/view?filename=own.mp4&subfolder=SB_svi&type=output", "seg 0 own clip");
eq(out0.combinedUrl, out0.clipUrl, "seg 0 combined == own clip");
eq(out0.latentUrl, "/view?filename=x_00001_.latent&subfolder=latents&type=output", "seg 0 latent");

const out1 = SB._extractSviSegmentOutputs(hist, "pid", 1);
eq(out1.clipUrl, "/view?filename=own.mp4&subfolder=SB_svi&type=output", "seg 1 own clip (node 30)");
eq(out1.combinedUrl, "/view?filename=combined.mp4&subfolder=SB_svi&type=output", "seg 1 combined (node 2326)");
ok(out1.combinedUrl !== out1.clipUrl, "seg 1 combined differs from own clip");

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

eq(SB._branchSviSegment(ts, root.id), null, "root cannot be branched");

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

// ── _poseDesc2 ──
const acts = [{ id: "cast", name: "Casting", tag: "casting_spell", desc2: "channeling magic, arcane circles" },
              { id: "idle", name: "Idle", tag: "idle" }];
eq(SB._poseDesc2(acts, "cast"), "channeling magic, arcane circles", "poseDesc2 returns desc2");
eq(SB._poseDesc2(acts, "idle"), "Idle", "poseDesc2 falls back to name when no desc");
eq(SB._poseDesc2(acts, null), "", "poseDesc2 empty for null pose");

// ── report ──
console.log(`\nsviExtend: ${passed} passed, ${failures.length} failed`);
failures.forEach((f) => console.log("  ✗ " + f));
process.exit(failures.length ? 1 : 0);
