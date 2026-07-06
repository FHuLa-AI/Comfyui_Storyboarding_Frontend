/**
 * Node test for the direct (BranchingWildcard-free) resolution path:
 *   - SB.buildResolvedPrompt: entity order, LoRA trigger words, expression/extra
 *   - SB.buildLoraStackList: collection, dedup, strength defaults
 *   - SB._buildGenParams emits resolved_prompt + lora_stack for multi-char shots
 *   - SB.compositionBuilder.segmentPrompt: segmented prompting string
 *
 * Run with:  node frontend/tests/directPath.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.alert = () => {};
global.document = {
    getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [], createElement: () => ({ style: {}, addEventListener() {}, classList: { add() {}, remove() {} } }),
    addEventListener: () => {}, body: { appendChild() {} },
};
window.SB = window.SB || {};

const STYLE = { id: "s1", name: "Anime", tag: "anime", modelArch: "illustrious",
    desc1: "anime style, cel shading", negativeAdd: "style_neg",
    imageLoras: [{ path: "styles/anime_v2.safetensors", strength: 0.6, trigger: "animeXL" }] };
const ALICE = { id: "c1", name: "Alice", tag: "alice",
    desc1: "1girl, silver hair, blue armor",
    imageLoras: [{ path: "chars/alice.safetensors", strength: 0.8, trigger: "al1ce" }] };
const BOB = { id: "c2", name: "Bob", tag: "bob",
    desc1: "1boy, red cloak, staff",
    imageLoras: [{ path: "chars/bob.safetensors", strength: 1.0 }] };
const LOC = { id: "l1", name: "Park", tag: "park", desc1: "sunny park, trees" };
const POSE = { id: "a1", name: "Wave", tag: "wave", desc1: "waving, smiling" };

const LIBS = { styles: [STYLE], characters: [ALICE, BOB], locations: [LOC], actions: [POSE] };

SB.loadEntities = (t) => LIBS[t] || [];
SB._resolveEntityPath = (type, entity, hint) => ({ tags: [entity.tag], chain: [entity] });
SB.loadSettings = () => ({ imgSeed: -1, compositions: "iso", angles: "pov" });
SB._entityNavPath = {};
SB.resolveLibsForArch = (libs) => ({ libs: libs, warnings: [] });
SB.buildCombinedMapping = () => "MAPPING";
SB.buildImageLoraMapping = () => "IMG_LORA";
SB.buildWanLoraMapping = () => "WAN_LORA";
SB.resolveCheckpoint = () => null;
SB.archSetting = () => null;
SB.applyOrientation = (w, h) => ({ width: 768, height: 1360 });
SB.quickGenArchCandidates = () => ["illustrious"];
SB.filterEntitiesForArch = (list) => list;
SB.styleArch = () => "illustrious";
SB.DEFAULT_ARCH = "illustrious";
SB.assets = { query: () => [] };
SB.escapeHtml = (s) => String(s);
SB.craftIcon = () => "";
SB.icon = () => "";
SB.state = { storyboardShots: [] };

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }

// mappings.js supplies the REAL direct-path vocabulary (BASE_QUALITY_PROMPT,
// COMP/ANGLE_PROMPTS, compAnglePrompt) and the real arch resolvers.
load(path.join(ROOT, "ui", "mappings.js"));
const realResolveEntityForArch = SB.resolveEntityForArch;
const realResolveLibsForArch = SB.resolveLibsForArch;
// mappings.js overwrote the deterministic stubs above — restore them.
SB._resolveEntityPath = (type, entity, hint) => ({ tags: [entity.tag], chain: [entity] });
SB.resolveLibsForArch = (libs) => ({ libs: libs, warnings: [] });
// BW mapping builders must NOT be called by the image path anymore.
let bwBuilderCalls = 0;
SB.buildCombinedMapping = () => { bwBuilderCalls++; return "MAPPING"; };
SB.buildImageLoraMapping = () => { bwBuilderCalls++; return "IMG_LORA"; };
SB.buildWanLoraMapping = () => { bwBuilderCalls++; return "WAN_LORA"; };
SB.resolveCheckpoint = () => null;
SB.applyOrientation = (w, h) => ({ width: 768, height: 1360 });
SB.quickGenArchCandidates = () => ["illustrious"];
SB.filterEntitiesForArch = (list) => list;
SB.styleArch = () => "illustrious";

load(path.join(ROOT, "ui", "gen-helpers.js"));
load(path.join(ROOT, "ui", "composition-builder.js"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

// ── buildResolvedPrompt ─────────────────────────────────────────────
(function () {
    const p = SB.buildResolvedPrompt({
        style: STYLE, characters: [ALICE, BOB], action: POSE, location: LOC,
        expression: "happy",
    });
    ok(p.indexOf("anime style") >= 0, "style desc in prompt");
    ok(p.indexOf("animeXL") >= 0, "style LoRA trigger word in prompt");
    ok(p.indexOf("silver hair") >= 0 && p.indexOf("red cloak") >= 0, "both characters' descs");
    ok(p.indexOf("al1ce") >= 0, "character trigger word");
    ok(p.indexOf("silver hair") < p.indexOf("red cloak"), "cast order preserved");
    ok(p.indexOf("waving") > p.indexOf("red cloak"), "action after characters");
    ok(p.indexOf("happy") >= 0, "expression appended");

    eq(SB.buildResolvedPrompt({}), "", "empty parts → empty prompt");
})();

// ── buildLoraStackList ──────────────────────────────────────────────
(function () {
    const stack = SB.buildLoraStackList([STYLE, ALICE, BOB, LOC, POSE, null]);
    eq(stack, [
        { path: "styles/anime_v2.safetensors", strength: 0.6 },
        { path: "chars/alice.safetensors", strength: 0.8 },
        { path: "chars/bob.safetensors", strength: 1.0 },
    ], "all LoRAs collected in order with strengths");

    const deduped = SB.buildLoraStackList([ALICE, ALICE]);
    eq(deduped.length, 1, "duplicate paths deduped");

    const defaulted = SB.buildLoraStackList([{ imageLoras: [{ path: "x.safetensors", strength: "" }] }]);
    eq(defaulted[0].strength, 1.0, "blank strength defaults to 1.0");
})();

// ── _buildGenParams emits the direct-path params ────────────────────
(function () {
    const r = SB._buildGenParams({
        type: "styles", entity: STYLE,
        selections: { styles: "s1", characters: ["c1", "c2"], locations: "l1", actions: "a1" },
        extraPrompt: "alice ducking behind bob",
    });
    ok(r.params.resolved_prompt.indexOf("silver hair") >= 0 &&
       r.params.resolved_prompt.indexOf("red cloak") >= 0,
        "resolved_prompt includes every character");
    ok(r.params.resolved_prompt.indexOf("alice ducking behind bob") >= 0,
        "composition segment prompt included");
    eq(r.params.lora_stack.map(l => l.path), [
        "styles/anime_v2.safetensors", "chars/alice.safetensors", "chars/bob.safetensors",
    ], "lora_stack = style + both characters");
    // BW params fully retired — not sent, and their builders never invoked
    ok(!("path" in r.params) && !("mapping_styles" in r.params) &&
       !("image_lora_mapping" in r.params) && !("lora_mapping" in r.params),
        "BW params no longer sent");
    eq(bwBuilderCalls, 0, "BW mapping builders not called by image gen");
})();

// ── Direct-path parity: quality, comp/angle, desc2 (BW mapping parity) ──
(function () {
    const p = SB.buildResolvedPrompt({
        quality: "2d",
        style: STYLE,
        composition: "isometric",
        angle: "pov",
        characters: [ALICE],
    });
    ok(p.indexOf("2d") === 0, "quality token leads the prompt");
    ok(p.indexOf("isometric") > p.indexOf("anime style"), "composition after style");
    ok(p.indexOf("pov") > p.indexOf("isometric"), "angle after composition");
    ok(p.indexOf("silver hair") > p.indexOf("pov"), "characters after angle");

    const d2 = SB.buildResolvedPrompt({ characters: [{ desc1: "first", desc2: "video only" }] });
    eq(d2, "first", "desc2 (video desc) is EXCLUDED from image prompts");
})();

// ── compAnglePrompt + vocabulary (real, mappings.js) ────────────────
(function () {
    eq(SB.compAnglePrompt("Full", SB.COMP_PROMPTS), "full body in frame", "known comp → descriptor");
    eq(SB.compAnglePrompt("high", SB.ANGLE_PROMPTS), "high angle, view from above", "known angle → descriptor");
    eq(SB.compAnglePrompt("wormseye", SB.ANGLE_PROMPTS), "wormseye", "custom tag falls back to itself");
    eq(SB.compAnglePrompt("", SB.COMP_PROMPTS), "", "empty tag → empty");
    eq(SB.compAnglePrompt(null, SB.COMP_PROMPTS), "", "null tag → empty");
    eq(SB.BASE_QUALITY_PROMPT, "2d", "base quality constant matches the BW root token");
})();

// ── resolveEntityForArch / resolveLibsForArch carry negativeAdd ─────
(function () {
    const ent = { id: "x", tag: "x", profiles: [
        { arch: "flux", desc1: "flux desc", negativeAdd: "blurry, jpeg artifacts" },
    ] };
    const r = realResolveEntityForArch(ent, "flux");
    eq(r.negativeAdd, "blurry, jpeg artifacts", "profile negativeAdd resolved");
    const rl = realResolveLibsForArch({ characters: [ent] }, "flux");
    eq(rl.libs.characters[0].negativeAdd, "blurry, jpeg artifacts",
        "resolveLibsForArch carries negativeAdd onto the clone");
    const rNo = realResolveEntityForArch(ent, "illustrious");
    eq(rNo.negativeAdd, "", "no matching profile → no negativeAdd");
})();

// ── _buildGenParams: quality + comp/angle + negativeAdd land in params ──
(function () {
    const r = SB._buildGenParams({
        type: "styles", entity: STYLE,
        selections: { styles: "s1", characters: ["c1"], locations: "l1", actions: "a1" },
    });
    ok(r.params.resolved_prompt.indexOf("2d") === 0, "prompt starts with quality token");
    ok(r.params.resolved_prompt.indexOf("isometric") >= 0, "comp descriptor (settings comp 'iso')");
    ok(r.params.resolved_prompt.indexOf("pov") >= 0, "angle descriptor (settings angle 'pov')");
    ok(r.params.negative_prompt.indexOf("style_neg") >= 0,
        "style negativeAdd merged into negative_prompt");
})();

// ── _buildGenParams render-mode gating (BW path-shape parity) ───────
(function () {
    const bg = SB._buildGenParams({
        type: "styles", entity: STYLE, renderMode: "bg",
        selections: { styles: "s1", characters: ["c1", "c2"], locations: "l1", actions: "a1" },
    });
    ok(bg.params.resolved_prompt.indexOf("silver hair") < 0, "bg: no character descs");
    ok(bg.params.resolved_prompt.indexOf("waving") < 0, "bg: no action desc");
    ok(bg.params.resolved_prompt.indexOf("sunny park") >= 0, "bg: location desc kept");
    eq(bg.params.lora_stack.map(l => l.path), ["styles/anime_v2.safetensors"],
        "bg: character LoRAs excluded from stack");

    const sprite = SB._buildGenParams({
        type: "styles", entity: STYLE, renderMode: "sprite",
        selections: { styles: "s1", characters: ["c1"], locations: "l1", actions: "a1" },
    });
    ok(sprite.params.resolved_prompt.indexOf("sunny park") < 0, "sprite: no location desc");
    ok(sprite.params.resolved_prompt.indexOf("silver hair") >= 0, "sprite: character desc kept");
    ok(sprite.params.resolved_prompt.indexOf("character sprite") >= 0, "sprite: sprite prompt in extra");
})();

// ── compositionBuilder.segmentPrompt ────────────────────────────────
(function () {
    const shot = {
        composition: { mode: "reference", poseMapUrl: "/view?x", segments: [
            { characterId: "c1", prompt: "ducking low" },
            { characterId: "c2", prompt: "casting a spell" },
        ] },
    };
    eq(SB.compositionBuilder.segmentPrompt(shot),
        "alice ducking low, bob casting a spell", "segments prefixed with tags");
    eq(SB.compositionBuilder.segmentPrompt({}), "", "no composition → empty");
    eq(SB.compositionBuilder.segmentPrompt({ composition: { segments: [] } }), "",
        "empty segments → empty");
})();

// ── pose stage: placementRect math ──────────────────────────────────
(function () {
    // Centered placement on a 768x1360 canvas, skeleton image 512x1024
    const r = SB.compositionBuilder.placementRect(
        { x: 0.5, y: 0.5, scale: 0.4 }, 768, 1360, 512, 1024);
    eq(r.w, 307, "width = scale * canvas width");
    eq(r.h, 614, "height keeps the pose map's aspect");
    eq(r.x, 768 / 2 - Math.round(307) / 2 | 0, "x centered");
    ok(Math.abs((r.x + r.w / 2) - 384) <= 1, "horizontal center at x=0.5");
    ok(Math.abs((r.y + r.h / 2) - 680) <= 1, "vertical center at y=0.5");

    // Corner placement small scale
    const c = SB.compositionBuilder.placementRect(
        { x: 0.1, y: 0.9, scale: 0.15 }, 1000, 1000, 400, 400);
    eq(c.w, 150, "small scale");
    ok(c.x < 100 && c.y > 800, "sits in the lower-left");

    // Degenerate image dims are safe
    const d = SB.compositionBuilder.placementRect(
        { x: 0.5, y: 0.5, scale: 0.3 }, 800, 600, 0, 0);
    ok(d.h === d.w, "zero-dim image falls back to square");
})();

// ── Report ──────────────────────────────────────────────────────────
if (failures.length) {
    console.error(`\n${failures.length} FAILURE(S):`);
    failures.forEach((f) => console.error("  ✗ " + f));
    console.log(`${passed} passed`);
    process.exit(1);
}
console.log(`All ${passed} assertions passed ✔`);
