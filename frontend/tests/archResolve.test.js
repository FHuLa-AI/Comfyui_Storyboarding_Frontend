/**
 * Node test for the arch-aware resolver in mappings.js
 * (SB.resolveEntityForArch, SB.resolveLibsForArch). No framework — run with:
 *
 *   node frontend/tests/archResolve.test.js
 *
 * Pure functions: they turn an entity (with per-arch render profiles) into the
 * effective prompt + image-LoRA view for a given base-model arch. Rules:
 *   - image LoRAs: only the matching-arch profile's LoRAs are used (mismatch
 *     excluded).
 *   - prompt: soft fallback profile -> canonical -> default -> legacy flat.
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.document = {
    getElementById: () => null,
    createElement: () => ({ appendChild() {}, style: {}, classList: { add() {}, remove() {} } }),
};
window.SB = window.SB || {};

const SRC = path.join(__dirname, "..", "src", "ui");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }
load(path.join(SRC, "mappings.js"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (a === b) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

// ---- fixtures ----
function kael() {
    return {
        id: "k", name: "Kael", tag: "kael", childTags: ["kael_battle"],
        canonical: "silver hair, scar",
        desc1: "LEGACY", desc2: "LEGACY2", imageLoras: [{ path: "legacy.st", strength: 1 }],
        profiles: [
            { id: "p1", arch: "illustrious", default: true, desc1: "1boy, silver hair", desc2: "sdxl extra",
              imageLoras: [{ path: "kael_xl.st", strength: 0.8, trigger: "kael" }], negativeAdd: "lowres" },
            { id: "p2", arch: "flux", desc1: "A man named Kael", desc2: "",
              imageLoras: [{ path: "kael_flux.st", strength: 0.9, trigger: "kaelm4n" }], negativeAdd: "" },
        ],
    };
}

// ---- 1. matching arch profile is used verbatim ----
(function () {
    const r = SB.resolveEntityForArch(kael(), "illustrious");
    eq(r.ready, true, "illustrious matches → ready");
    eq(r.promptSource, "profile", "promptSource profile");
    eq(r.desc1, "1boy, silver hair", "desc1 from illustrious profile");
    eq(r.desc2, "sdxl extra", "desc2 from illustrious profile");
    eq(r.negativeAdd, "lowres", "negativeAdd from profile");
    eq(r.imageLoras.length, 1, "one lora");
    eq(r.imageLoras[0].path, "kael_xl.st", "illustrious lora path");
    eq(r.lorasDropped, 0, "nothing dropped when matched");

    const f = SB.resolveEntityForArch(kael(), "flux");
    eq(f.desc1, "A man named Kael", "flux profile desc1");
    eq(f.imageLoras[0].path, "kael_flux.st", "flux lora path");
})();

// ---- 2. mismatch with canonical → hard-exclude LoRAs, soft canonical prompt ----
(function () {
    const r = SB.resolveEntityForArch(kael(), "anima");
    eq(r.ready, false, "anima has no profile → not ready");
    eq(r.promptSource, "canonical", "falls back to canonical");
    eq(r.desc1, "silver hair, scar", "canonical used as desc1");
    eq(r.desc2, "", "desc2 empty under canonical fallback");
    eq(r.imageLoras.length, 0, "LoRAs hard-excluded on arch mismatch");
    eq(r.lorasDropped, 2, "counts both other-arch LoRAs dropped");
})();

// ---- 3. mismatch, no canonical, default flag → default-profile prompt ----
(function () {
    const loc = { id: "l", tag: "loc", profiles: [
        { id: "d", arch: "illustrious", default: true, desc1: "a castle", desc2: "d2" },
        { id: "x", arch: "flux", desc1: "flux castle" },
    ] };
    const r = SB.resolveEntityForArch(loc, "anima");
    eq(r.ready, false, "no anima profile");
    eq(r.promptSource, "default", "falls back to default profile");
    eq(r.desc1, "a castle", "default profile desc1");
    eq(r.desc2, "d2", "default profile desc2");
    eq(r.imageLoras.length, 0, "no loras on these profiles");
    eq(r.lorasDropped, 0, "nothing to drop");
})();

// ---- 4. mismatch, no canonical, no default flag → first profile ----
(function () {
    const prop = { id: "pr", tag: "prop", profiles: [
        { id: "a", arch: "illustrious", desc1: "first" },
        { id: "b", arch: "flux", desc1: "second" },
    ] };
    const r = SB.resolveEntityForArch(prop, "anima");
    eq(r.promptSource, "default", "uses default-bucket fallback");
    eq(r.desc1, "first", "first profile when none flagged default");
})();

// ---- 5. legacy entity (no profiles) → flat-field fallback ----
(function () {
    const leg = { id: "lg", tag: "leg", desc1: "flatdesc", desc2: "flat2", imageLoras: [{ path: "x" }] };
    const r = SB.resolveEntityForArch(leg, "flux");
    eq(r.ready, false, "no profiles → not ready");
    eq(r.promptSource, "legacy", "legacy flat-field fallback");
    eq(r.desc1, "flatdesc", "legacy desc1");
    eq(r.desc2, "flat2", "legacy desc2");
    eq(r.imageLoras.length, 0, "legacy loras still excluded (no arch info)");
})();

// ---- 6. prefer the default-flagged profile among same-arch profiles ----
(function () {
    const multi = { id: "m", tag: "m", profiles: [
        { id: "f1", arch: "flux", desc1: "flux-a" },
        { id: "f2", arch: "flux", default: true, desc1: "flux-b" },
    ] };
    const r = SB.resolveEntityForArch(multi, "flux");
    eq(r.desc1, "flux-b", "default-flagged flux profile wins over earlier one");
})();

// ---- 7. resolveLibsForArch: clones preserve fields, collect warnings, no mutation ----
(function () {
    const k = kael();
    const libs = { styles: [], characters: [k], locations: [], actions: [] };

    const res = SB.resolveLibsForArch(libs, "flux");
    const c = res.libs.characters[0];
    eq(c.tag, "kael", "tag preserved on clone");
    eq(Array.isArray(c.childTags) && c.childTags[0], "kael_battle", "childTags preserved");
    eq(c.desc1, "A man named Kael", "clone desc1 arch-resolved (flux)");
    eq(c.imageLoras[0].path, "kael_flux.st", "clone loras arch-resolved");
    eq(res.warnings.length, 0, "no warning when entity is arch-ready");
    // original not mutated
    eq(k.desc1, "LEGACY", "original entity desc1 untouched");
    eq(k.imageLoras[0].path, "legacy.st", "original entity loras untouched");

    const res2 = SB.resolveLibsForArch(libs, "anima");
    eq(res2.warnings.length, 1, "one warning when not arch-ready");
    const w = res2.warnings[0];
    eq(w.type, "characters", "warning carries type");
    eq(w.tag, "kael", "warning carries tag");
    eq(w.promptSource, "canonical", "warning records prompt source");
    eq(w.lorasDropped, 2, "warning records dropped lora count");
    eq(res2.libs.characters[0].desc1, "silver hair, scar", "anima clone uses canonical");
    eq(res2.libs.characters[0].imageLoras.length, 0, "anima clone has no loras");
})();

// ---- report ----
if (failures.length) {
    console.error(`FAIL — ${failures.length} assertion(s) failed, ${passed} passed:`);
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
} else {
    console.log(`PASS — archResolve: ${passed} assertions passed`);
}
