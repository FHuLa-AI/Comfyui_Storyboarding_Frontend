/**
 * Node test for SB._trainingDirectParams (training-tools.js) — the
 * direct-path params builder for LoRA training-set generation (the BW
 * params this flow used to send were retired 2026-07-04).
 *
 * Run with:  node frontend/tests/trainingTools.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.alert = () => {};
global.document = {
    getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [], createElement: () => ({ style: {}, addEventListener() {}, classList: { add() {}, remove() {} } }),
    addEventListener: () => {},
};
window.SB = window.SB || {};

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }

// Real vocabulary + prompt builders; stubs for the arch/settings layer.
load(path.join(ROOT, "ui", "mappings.js"));
load(path.join(ROOT, "ui", "gen-helpers.js"));
load(path.join(ROOT, "ui", "training-tools.js"));

SB.DEFAULT_ARCH = "illustrious";
SB.resolveLibsForArch = (libs) => ({ libs: libs, warnings: [] });
SB.archSetting = () => null;

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

const STYLE = { id: "s1", name: "Anime", tag: "anime", modelArch: "flux",
    desc1: "anime style", negativeAdd: "style_neg", checkpoint: "flux-finetune.safetensors",
    imageLoras: [{ path: "styles/anime.safetensors", strength: 0.6, trigger: "animeXL" }] };
const PARENT = { id: "cp", name: "Warrior", tag: "warrior", desc1: "warrior desc" };
const LEAF = { id: "cl", name: "Berserker", tag: "berserker", desc1: "berserker desc",
    imageLoras: [{ path: "chars/berserker.safetensors", strength: 0.9 }] };
const LOC = { id: "l1", name: "Park", tag: "park", desc1: "park desc" };
const LIBS = { styles: [STYLE], characters: [PARENT, LEAF], locations: [LOC], actions: [] };

// ── full build ──────────────────────────────────────────────────────
(function () {
    const p = SB._trainingDirectParams({
        selStyle: STYLE,
        resolvedChar: { chain: [PARENT, LEAF], tags: ["warrior", "berserker"] },
        resolvedAct: null,
        resolvedLoc: { chain: [LOC], tags: ["park"] },
        selComp: "iso", selAngle: "pov",
        libs: LIBS, settings: {}, seed: 1234,
    });
    ok(p.resolved_prompt.indexOf("2d") === 0, "quality token leads");
    ok(p.resolved_prompt.indexOf("anime style") >= 0, "style desc present");
    ok(p.resolved_prompt.indexOf("animeXL") >= 0, "style trigger present");
    ok(p.resolved_prompt.indexOf("isometric") >= 0, "comp descriptor resolved");
    ok(p.resolved_prompt.indexOf("pov") >= 0, "angle descriptor resolved");
    ok(p.resolved_prompt.indexOf("berserker desc") >= 0, "LEAF character desc used");
    ok(p.resolved_prompt.indexOf("warrior desc") < 0, "parent desc not used (leaf wins)");
    ok(p.resolved_prompt.indexOf("park desc") >= 0, "location desc present");
    eq(p.lora_stack.map(l => l.path),
        ["styles/anime.safetensors", "chars/berserker.safetensors"],
        "lora_stack = style + leaf character");
    eq(p.negative_prompt, "style_neg", "negativeAdd merged");
    eq(p.model_arch, "flux", "arch from the style");
    eq(p.checkpoint, "flux-finetune.safetensors", "style checkpoint wins");
    eq(p.seed, 1234, "seed passthrough");
    eq([p.width, p.height], [768, 1360], "dimension fallbacks");
    ok(!("path" in p) && !("mapping_styles" in p) &&
       !("image_lora_mapping" in p) && !("lora_mapping" in p), "no BW params");
})();

// ── minimal build (no entities) ─────────────────────────────────────
(function () {
    const p = SB._trainingDirectParams({
        selStyle: null, resolvedChar: null, resolvedAct: null, resolvedLoc: null,
        selComp: "Full", selAngle: "side",
        libs: LIBS, settings: { imgWidth: 1024, imgHeight: 1024 }, seed: 7,
    });
    eq(p.model_arch, "illustrious", "no style → default arch");
    ok(p.resolved_prompt.indexOf("full body in frame") >= 0 &&
       p.resolved_prompt.indexOf("view from side") >= 0,
        "comp/angle text present even without entities");
    eq(p.lora_stack, [], "empty stack");
    eq(p.negative_prompt, "", "no negativeAdd → empty negative");
    eq([p.width, p.height], [1024, 1024], "settings dimensions used");
})();

// ── report ──────────────────────────────────────────────────────────
if (failures.length) {
    console.error("FAIL trainingTools.test.js");
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
}
console.log("PASS trainingTools.test.js — " + passed + " assertions");
