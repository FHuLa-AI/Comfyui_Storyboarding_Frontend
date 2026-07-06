/**
 * Node test for SB._attachShotRegionParams — the regional-conditioning param
 * assembly shared by the two-phase pipeline's regional pass (phase 2 of the
 * regionalConditioningWith_v20 mapping). Verifies the reference-exact
 * contract: character-only region prompts, per-region LoRAs, AC flag,
 * background only when the masked path supplies one, and the detail-pass
 * regions for illustrious.
 *
 * Run with:  node frontend/tests/regionalPass.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.alert = () => {};
global.document = {
    getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, addEventListener() {}, classList: { add() {}, remove() {} } }),
    addEventListener: () => {}, body: { appendChild() {} },
};
window.SB = window.SB || {};
SB.loadEntities = () => [];
SB.assets = { query: () => [], add() {} };
SB.escapeHtml = (s) => String(s);
SB.icon = () => ""; SB.craftIcon = () => "";
SB.state = { storyboardShots: [] };
SB.toast = () => {};
SB.jobs = { start() {} };
SB.comfyHeaders = () => ({});
SB.getComfyUrl = () => "http://x"; SB.getApiBaseUrl = () => "http://y";
SB.saveStoryboardShots = () => {}; SB.renderStoryboardPreview = () => {};
SB._startGenTracking = () => {}; SB._endGenTracking = () => {};
SB._ensureMedia = (s) => { s.media = s.media || {}; };
SB.shotCharacterIds = () => [];

const SRC = path.join(__dirname, "..", "src", "ui");
const indirectEval = eval;
// gen-helpers defines buildResolvedPrompt / buildLoraStackList / buildDetailRegions
indirectEval(fs.readFileSync(path.join(SRC, "gen-helpers.js"), "utf8"));
indirectEval(fs.readFileSync(path.join(SRC, "shot-generate.js"), "utf8"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

const ALICE = { id: "c1", desc1: "alice desc", triggers: "",
    imageLoras: [{ path: "chars/alice.safetensors", strength: 0.8 }] };
const BOB = { id: "c2", desc1: "bob desc", imageLoras: [] };

const SHOT = {
    regions: [{ characterId: "c1", mask: "m1.png" }, { characterId: "c2", mask: "m2.png" }],
    composition: { segments: [{ characterId: "c1", prompt: "ducking low" }] },
    expression: null,
    detailPass: true,
};
const STYLE = { id: "s", desc1: "painterly style",
    imageLoras: [{ path: "styles/lpote.safetensors", strength: 1.0, trigger: "lpote" }] };
const RESULT = {
    resolvedChars: [ALICE, BOB],
    resolvedStyle: STYLE,
    attentionCouple: true,
    backgroundPrompt: "",
};

// ── AC regional shot ────────────────────────────────────────────────
{
    const params = { model_arch: "illustrious", resolved_prompt: "base text" };
    ok(SB._attachShotRegionParams(SHOT, RESULT, params) === true, "attached");
    eq(params.regions.length, 2, "two regions");
    ok(params.regions[0].prompt.indexOf("alice desc") >= 0 &&
       params.regions[0].prompt.indexOf("ducking low") >= 0,
       "region 1 = character desc + segment");
    ok(params.regions[0].prompt.indexOf("painterly style") >= 0 &&
       params.regions[0].prompt.indexOf("lpote") >= 0,
       "region prompt carries the STYLE desc + trigger (style-LoRA adaptation)");
    ok(params.regions[0].prompt.indexOf("base text") < 0,
       "region prompt excludes the base/scene text");
    eq(params.regions[0].loras, [{ path: "chars/alice.safetensors", strength: 0.8 }],
       "region 1 carries alice's LoRA");
    eq(params.regions[1].loras, [], "region 2 has no LoRAs");
    eq(params.attention_couple, true, "AC flag set");
    ok(!("background_prompt" in params), "no background under AC (empty backgroundPrompt)");
    ok(Array.isArray(params.detail_regions) && params.detail_regions.length === 2,
       "detail regions attached for illustrious");
}

// ── masked path: background attaches; no AC flag ────────────────────
{
    const params = { model_arch: "anima", resolved_prompt: "base" };
    SB._attachShotRegionParams(SHOT, { resolvedChars: [ALICE, BOB],
        attentionCouple: false, backgroundPrompt: "park bg" }, params);
    ok(!("attention_couple" in params), "masked path: no AC flag");
    eq(params.background_prompt, "park bg", "masked path: background layer attached");
    ok(!("detail_regions" in params), "no detail pass on non-illustrious arch");
}

// ── legacy shots with baked region prompts pass through ─────────────
{
    const params = { model_arch: "illustrious" };
    SB._attachShotRegionParams(
        { regions: [{ prompt: "baked", mask: "m.png" }, { prompt: "baked2", mask: "m2.png" }] },
        { resolvedChars: [], attentionCouple: true }, params);
    eq(params.regions, [{ prompt: "baked", mask: "m.png" }, { prompt: "baked2", mask: "m2.png" }],
        "legacy region passthrough");
}

// ── no regions → false, params untouched ────────────────────────────
{
    const params = {};
    ok(SB._attachShotRegionParams({ regions: [] }, RESULT, params) === false, "no regions → false");
    eq(params, {}, "params untouched");
}

// ── ONE region → false (separation needs two; a single region only
//    dilutes guidance — the shot runs the plain direct path instead) ──
{
    const params = {};
    ok(SB._attachShotRegionParams(
        { regions: [{ characterId: "c1", mask: "m1.png" }] }, RESULT, params) === false,
        "single region → no regional conditioning");
    eq(params, {}, "single region: params untouched");
}

// ── runRegionalPass exported ────────────────────────────────────────
ok(typeof SB.runRegionalPass === "function", "runRegionalPass exported");

console.log(passed + " passed, " + failures.length + " failed");
failures.forEach((f) => console.error("  FAIL - " + f));
process.exit(failures.length ? 1 : 0);
