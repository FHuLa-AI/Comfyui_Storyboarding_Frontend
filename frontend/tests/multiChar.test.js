/**
 * Node test for multi-character shots (phase 5, direct-path since the BW
 * retirement 2026-07-04):
 *   - SB.shotCharacterIds: legacy scalar fallback, new array, precedence
 *   - SB._buildGenParams: every character lands in resolved_prompt (in
 *     selection order), meta carries every character, primary keeps legacy
 *     meta.character, ancestor hint only for primary
 *
 * Run with:  node frontend/tests/multiChar.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.alert = () => {};
global.document = { getElementById: () => null, querySelector: () => null, addEventListener: () => {} };
window.SB = window.SB || {};

// ── Entity fixtures ─────────────────────────────────────────────────
const STYLE = { id: "s1", name: "Anime", tag: "anime", modelArch: "illustrious" };
const ANIMA = { id: "s2", name: "AnimaStyle", tag: "animast", modelArch: "anima" };
const ALICE = { id: "c1", name: "Alice", tag: "alice", desc1: "alice desc",
    imageLoras: [{ path: "chars/alice.safetensors", strength: 0.8 }] };
const BOB   = { id: "c2", name: "Bob",   tag: "bob",   desc1: "bob desc",
    imageLoras: [{ path: "chars/bob.safetensors", strength: 0.8 }] };
const LOC   = { id: "l1", name: "Park",  tag: "park",  desc1: "park desc" };
const POSE  = { id: "a1", name: "Wave",  tag: "wave",  desc1: "wave desc" };

const LIBS = {
    styles: [STYLE, ANIMA], characters: [ALICE, BOB],
    locations: [LOC], actions: [POSE],
};

// ── Stubs for everything _buildGenParams touches ────────────────────
SB.loadEntities = (t) => LIBS[t] || [];
const resolveCalls = [];
SB._resolveEntityPath = (type, entity, hint) => {
    resolveCalls.push({ type: type, id: entity.id, hint: hint });
    return { tags: [entity.tag], chain: [entity] };
};
SB.loadSettings = () => ({ imgSeed: -1 });
SB._entityNavPath = {};
SB.resolveLibsForArch = (libs) => ({ libs: libs, warnings: [] });
SB.buildCombinedMapping = () => "MAPPING";
SB.buildImageLoraMapping = () => "IMG_LORA";
SB.buildWanLoraMapping = () => "WAN_LORA";
SB.resolveCheckpoint = () => null;
SB.archSetting = () => null;
SB.applyOrientation = (w, h) => ({ width: w || 768, height: h || 1360 });
SB.quickGenArchCandidates = () => ["illustrious"];
SB.filterEntitiesForArch = (list) => list;
SB.styleArch = () => "illustrious";
SB.DEFAULT_ARCH = "illustrious";
// Direct-path prompt vocabulary (real impls live in mappings.js)
SB.BASE_QUALITY_PROMPT = "2d";
SB.COMP_PROMPTS = {};
SB.ANGLE_PROMPTS = {};
SB.compAnglePrompt = (tag) => (tag == null ? "" : String(tag).trim());

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }
load(path.join(ROOT, "ui", "gen-helpers.js"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

// ── shotCharacterIds ────────────────────────────────────────────────
(function () {
    eq(SB.shotCharacterIds({ characterId: "c1" }), ["c1"], "legacy scalar → array");
    eq(SB.shotCharacterIds({ characterIds: ["c1", "c2"] }), ["c1", "c2"], "new array");
    eq(SB.shotCharacterIds({ characterIds: ["c2"], characterId: "c1" }), ["c2"],
        "characterIds wins over legacy scalar");
    eq(SB.shotCharacterIds({ characterIds: [], characterId: "c1" }), ["c1"],
        "empty array falls back to scalar");
    eq(SB.shotCharacterIds({}), [], "no characters");
    eq(SB.shotCharacterIds(null), [], "null shot is safe");
    eq(SB.shotCharacterIds({ characterIds: ["c1", null, "c2", ""] }), ["c1", "c2"],
        "falsy entries filtered");
})();

// ── _buildGenParams: two characters ─────────────────────────────────
(function () {
    resolveCalls.length = 0;
    const r = SB._buildGenParams({
        type: "styles", entity: STYLE,
        selections: { styles: "s1", characters: ["c1", "c2"], locations: "l1", actions: "a1" },
        ancestorHints: { characters: "c1" },
    });
    ok(r, "build succeeded");
    const rp = r.params.resolved_prompt;
    ok(rp.indexOf("alice desc") >= 0, "primary character in resolved_prompt");
    ok(rp.indexOf("bob desc") >= 0, "extra character in resolved_prompt");
    ok(rp.indexOf("alice desc") < rp.indexOf("bob desc"), "characters keep selection order");
    ok(rp.indexOf("wave desc") > rp.indexOf("bob desc"), "pose comes after all characters");
    ok(!("path" in r.params) && !("mapping_styles" in r.params) &&
       !("image_lora_mapping" in r.params) && !("lora_mapping" in r.params),
        "BW params retired");

    eq(r.meta.character.id, "c1", "meta.character = primary (legacy shape)");
    eq(r.meta.characters.map(c => c.id), ["c1", "c2"], "meta.characters = all");
    eq(r.meta._resolvedChains.charactersAll.length, 2, "chains for every character");

    // Ancestor hint reaches ONLY the primary character's resolution
    const charResolves = resolveCalls.filter(c => c.type === "characters");
    eq(charResolves.length, 2, "both characters resolved");
    eq(charResolves[0].hint, "c1", "primary gets the ancestor hint");
    ok(charResolves[1].hint === undefined, "extra resolves without hint");

    ok(r.params.output_prefix.indexOf("Alice") >= 0 && r.params.output_prefix.indexOf("Bob") >= 0,
        "output folder names both characters");
})();

// ── _buildGenParams: legacy single-id string still works ────────────
(function () {
    const r = SB._buildGenParams({
        type: "styles", entity: STYLE,
        selections: { styles: "s1", characters: "c2", locations: null, actions: null },
    });
    ok(r.params.resolved_prompt.indexOf("bob desc") >= 0, "single string id works");
    eq(r.meta.character.id, "c2", "meta.character set");
    eq(r.meta.characters.map(c => c.id), ["c2"], "meta.characters has one entry");
})();

// ── _buildGenParams: no characters ──────────────────────────────────
(function () {
    const r = SB._buildGenParams({
        type: "styles", entity: STYLE,
        selections: { styles: "s1", characters: [], locations: "l1", actions: null },
    });
    ok(r.params.resolved_prompt.indexOf("alice desc") < 0 &&
       r.params.resolved_prompt.indexOf("bob desc") < 0, "no characters in resolved_prompt");
    eq(r.meta.character, null, "meta.character null");
    eq(r.meta.characters, [], "meta.characters empty");
})();

// ── bg render mode ignores characters ───────────────────────────────
(function () {
    const r = SB._buildGenParams({
        type: "styles", entity: STYLE, renderMode: "bg",
        selections: { styles: "s1", characters: ["c1", "c2"], locations: "l1", actions: null },
    });
    ok(r.params.resolved_prompt.indexOf("alice desc") < 0, "bg mode: characters excluded");
    ok(r.params.resolved_prompt.indexOf("park desc") >= 0, "bg mode: location included");
})();

// ── Layout base + Identity passes (2026-07-06 architecture) ─────────
// The BASE is ONE clean scene cond for ANY cast size: every character's
// text stays in it, action/location/expression stay in it, no attention
// patch, no masked background. With 2+ PLACED characters only the LoRAs
// leave the global stack (identity passes apply them per-silhouette).
(function () {
    const r = SB._buildGenParams({
        type: "styles", entity: STYLE,
        attentionCouple: true,   // legacy flag — must be ignored
        regionalCharIds: ["c1", "c2"],
        selections: { styles: "s1", characters: ["c1", "c2"], locations: "l1", actions: null },
    });
    ok(r.params.resolved_prompt.indexOf("alice desc") >= 0 &&
       r.params.resolved_prompt.indexOf("bob desc") >= 0,
        "2 placed chars: BOTH characters' TEXT stays in the base prompt");
    ok(r.params.resolved_prompt.indexOf("park desc") >= 0,
        "2 placed chars: location stays in the base prompt");
    const paths = (r.params.lora_stack || []).map(l => l.path);
    ok(paths.indexOf("chars/alice.safetensors") < 0, "2 placed chars: alice LoRA off the global stack");
    ok(paths.indexOf("chars/bob.safetensors") < 0, "2 placed chars: bob LoRA off the global stack");
    ok(r.attentionCouple === false, "attention patch NEVER engages");
    ok(!r.acUnsupportedArch, "no unsupported-arch flag");
    eq(r.backgroundPrompt, "", "no masked background layer");
    ok(r.stagedIdentity === true, "2 placed chars: identity passes flagged");

    // Single placed character: the plain pipeline, LoRA global.
    const r1 = SB._buildGenParams({
        type: "styles", entity: STYLE,
        regionalCharIds: ["c1"],
        selections: { styles: "s1", characters: ["c1"], locations: "l1", actions: null },
    });
    ok(r1.params.resolved_prompt.indexOf("alice desc") >= 0,
        "single placed char: TEXT in the base prompt");
    ok((r1.params.lora_stack || []).some(l => l.path === "chars/alice.safetensors"),
        "single placed char: LoRA stays global");
    ok(r1.stagedIdentity === false, "single placed char: no identity flag");

    // Non-staged multi-char shots (board casting, no placements): global LoRAs.
    const r4 = SB._buildGenParams({
        type: "styles", entity: STYLE,
        selections: { styles: "s1", characters: ["c1", "c2"], locations: "l1", actions: null },
    });
    const paths4 = (r4.params.lora_stack || []).map(l => l.path);
    ok(paths4.indexOf("chars/alice.safetensors") >= 0, "non-staged → alice LoRA stays global");
    ok(paths4.indexOf("chars/bob.safetensors") >= 0, "non-staged → bob LoRA stays global");

    // Anima etc.: same behavior — no arch special-casing left.
    const r3 = SB._buildGenParams({
        type: "styles", entity: ANIMA,
        attentionCouple: true, regionalCharIds: ["c1", "c2"],
        selections: { styles: "s2", characters: ["c1", "c2"], locations: "l1", actions: null },
    });
    ok(r3.attentionCouple === false && !r3.acUnsupportedArch,
        "anima: identical behavior (no AC, no toast)");
    ok(r3.params.resolved_prompt.indexOf("park desc") >= 0,
        "anima: location in the base prompt too");
})();

// ── Report ──────────────────────────────────────────────────────────
if (failures.length) {
    console.error(`\n${failures.length} FAILURE(S):`);
    failures.forEach((f) => console.error("  ✗ " + f));
    console.log(`${passed} passed`);
    process.exit(1);
}
console.log(`All ${passed} assertions passed ✔`);
             