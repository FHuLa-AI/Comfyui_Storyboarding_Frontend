/**
 * Node test for the per-arch render-profile schema + migration helpers defined
 * in state.js (SB.makeArchProfile, SB._normalizeImageLora,
 * SB.migrateEntityToArchProfiles). No test framework — run with `node`:
 *
 *   node frontend/tests/archProfiles.test.js
 *
 * These helpers are pure (they operate on a passed-in entity object and never
 * touch SB.db / localStorage), so we just load state.js under a minimal browser
 * stub and exercise them directly.
 */
"use strict";
const fs = require("fs");
const path = require("path");

// ---- minimal browser globals so state.js loads under node ----
global.window = global;
global.document = {
    getElementById: () => null,
    createElement: () => ({ appendChild() {}, style: {}, classList: { add() {}, remove() {} } }),
};
window.SB = window.SB || {};

const SRC = path.join(__dirname, "..", "src");
const indirectEval = eval; // indirect eval → runs in global scope
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }

load(path.join(SRC, "state.js")); // defines SB.makeArchProfile, SB.migrateEntityToArchProfiles, ...

// ---- tiny assert harness ----
let passed = 0;
const failures = [];
function assert(cond, msg) {
    if (cond) { passed++; }
    else { failures.push(msg || "assertion failed"); }
}
function eq(a, b, msg) { assert(a === b, (msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`); }

// ---- 1. legacy flat entity → one default illustrious profile ----
(function () {
    const ent = {
        id: "c1",
        desc1: "silver hair, blue eyes",
        desc2: "swordsman",
        imageLoras: [{ path: "kael_xl.safetensors", strength: 0.8 }],
    };
    const changed = SB.migrateEntityToArchProfiles(ent);
    eq(changed, true, "legacy entity should report changed");
    eq(typeof ent.canonical, "string", "canonical should be a string");
    eq(ent.canonical, "", "canonical defaults to empty");
    eq(Array.isArray(ent.profiles), true, "profiles should be an array");
    eq(ent.profiles.length, 1, "exactly one profile created");

    const p = ent.profiles[0];
    eq(p.arch, "illustrious", "default arch is illustrious");
    eq(p.default, true, "wrapped profile is the default");
    eq(p.label, "Illustrious / SDXL", "arch label resolved");
    eq(p.desc1, "silver hair, blue eyes", "desc1 carried into profile");
    eq(p.desc2, "swordsman", "desc2 carried into profile");
    eq(p.negativeAdd, "", "negativeAdd defaults empty");
    eq(p.imageLoras.length, 1, "one lora carried over");
    eq(p.imageLoras[0].path, "kael_xl.safetensors", "lora path preserved");
    eq(p.imageLoras[0].strength, 0.8, "lora strength preserved");
    eq(p.imageLoras[0].trigger, "", "lora trigger defaulted to empty");

    // legacy fields must remain (read-through during deprecation window)
    eq(ent.desc1, "silver hair, blue eyes", "legacy desc1 retained");
    eq(Array.isArray(ent.imageLoras), true, "legacy imageLoras retained");

    // ---- idempotency: a second run is a no-op ----
    const changed2 = SB.migrateEntityToArchProfiles(ent);
    eq(changed2, false, "second migration is a no-op");
    eq(ent.profiles.length, 1, "profiles not duplicated on re-run");
})();

// ---- 2. strength === 0 is preserved, default flag false, arch label ----
(function () {
    const p = SB.makeArchProfile("flux", { imageLoras: [{ path: "x", strength: 0 }] }, false);
    eq(p.imageLoras[0].strength, 0, "strength 0 preserved (not coerced to empty)");
    eq(p.default, false, "non-default profile flag");
    eq(p.label, "Flux", "flux label resolved");
})();

// ---- 3. missing/empty loras → empty array ----
(function () {
    const ent = { desc1: "a" };
    SB.migrateEntityToArchProfiles(ent);
    eq(Array.isArray(ent.profiles[0].imageLoras), true, "imageLoras is an array");
    eq(ent.profiles[0].imageLoras.length, 0, "no loras when entity had none");
})();

// ---- 4. existing canonical + profiles preserved (full no-op) ----
(function () {
    const ent = { canonical: "facts", profiles: [{ id: "x", arch: "flux" }] };
    const changed = SB.migrateEntityToArchProfiles(ent);
    eq(changed, false, "already-migrated entity is a no-op");
    eq(ent.canonical, "facts", "existing canonical preserved");
    eq(ent.profiles.length, 1, "existing profiles untouched");
    eq(ent.profiles[0].arch, "flux", "existing profile arch untouched");
})();

// ---- 5. entity with profiles but no canonical → canonical added, profiles kept ----
(function () {
    const ent = { profiles: [{ id: "x", arch: "flux" }] };
    const changed = SB.migrateEntityToArchProfiles(ent);
    eq(changed, true, "adding missing canonical reports changed");
    eq(ent.canonical, "", "canonical added");
    eq(ent.profiles.length, 1, "existing profiles not wrapped again");
    eq(SB.migrateEntityToArchProfiles(ent), false, "stable on re-run");
})();

// ---- 6. trigger preserved; unknown arch label falls back to arch string ----
(function () {
    const l = SB._normalizeImageLora({ path: "x", strength: 0.5, trigger: "tok" });
    eq(l.trigger, "tok", "explicit trigger preserved");
    const p = SB.makeArchProfile("weird-arch", {}, false);
    eq(p.label, "weird-arch", "unknown arch label falls back to arch string");
})();

// ---- 6b. migration drops the retired `variants` array ----
(function () {
    const ent = {
        desc1: "x", imageLoras: [],
        variants: [{ tag: "angry", desc1: "angry face" }],
    };
    const changed = SB.migrateEntityToArchProfiles(ent);
    eq(changed, true, "dropping variants reports changed");
    eq("variants" in ent, false, "variants key removed");
    eq(SB.migrateEntityToArchProfiles(ent), false, "stable once variants gone");
})();

// ---- 7. non-object input is safe ----
(function () {
    eq(SB.migrateEntityToArchProfiles(null), false, "null entity returns false");
    eq(SB.migrateEntityToArchProfiles(undefined), false, "undefined entity returns false");
})();

// ---- report ----
if (failures.length) {
    console.error(`FAIL — ${failures.length} assertion(s) failed, ${passed} passed:`);
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
} else {
    console.log(`PASS — archProfiles: ${passed} assertions passed`);
}
