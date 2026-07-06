/**
 * Node test for SB.buildWanLoraMapping high/low split (mappings.js).
 *
 * WAN LoRAs are stored as high/low pairs { highPath, lowPath, strength, lowmem }.
 * The builder emits a per-tag mapping for the requested noise side, and falls
 * back to the legacy single `path` field for the high side.
 *
 * Run with:  node frontend/tests/wanLoraMapping.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
window.SB = window.SB || {};

const SRC = path.join(__dirname, "..", "src", "ui", "mappings.js");
const indirectEval = eval;
indirectEval(fs.readFileSync(SRC, "utf8"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}

const libs = {
    styles: [],
    characters: [{
        tag: "ada",
        wanLoras: [{ highPath: "ada_high.safetensors", highStrength: 0.8, lowPath: "ada_low.safetensors", lowStrength: 0.5, lowmem: true }],
    }],
    actions: [{
        tag: "walk",
        // legacy single-path/strength entry (pre high/low split)
        wanLoras: [{ path: "walk_legacy.safetensors", strength: 1.0 }],
    }],
    locations: [],
};

// HIGH side: highPath + highStrength; legacy path/strength fall back to high
eq(SB.buildWanLoraMapping(libs, "high"),
   "ada:ada_high.safetensors@0.8:lowmem\nwalk:walk_legacy.safetensors@1",
   "high mapping uses highPath + highStrength, legacy falls back to high");

// LOW side: lowPath + its own lowStrength; legacy walk has no low side
eq(SB.buildWanLoraMapping(libs, "low"),
   "ada:ada_low.safetensors@0.5:lowmem",
   "low mapping uses lowPath + lowStrength; legacy single-path entry omitted from low");

// Default noise is "high" (back-compat for existing callers)
eq(SB.buildWanLoraMapping(libs), SB.buildWanLoraMapping(libs, "high"),
   "default noise side is high");

// Empty libs → empty string
eq(SB.buildWanLoraMapping({ styles: [], characters: [], actions: [], locations: [] }, "high"),
   "", "no entities -> empty mapping");

console.log(`\nwanLoraMapping: ${passed} passed, ${failures.length} failed`);
failures.forEach((f) => console.log("  ✗ " + f));
process.exit(failures.length ? 1 : 0);
