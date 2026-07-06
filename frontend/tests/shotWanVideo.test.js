/**
 * Node test for shared WAN video helpers in shot-video.js:
 *   SB._snapWanFrames     — snaps a frame count to a valid 4n+1 value.
 *   SB._buildVideoPrompt   — base prompt = combined desc2 descriptions.
 *
 * Run with:  node frontend/tests/shotWanVideo.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
window.SB = window.SB || {};

// Stub entity lookup used by _buildVideoPrompt.
SB.loadEntities = function (kind) {
    return ({
        styles:     [{ id: "s1", name: "Noir", desc1: "noir d1", desc2: "high-contrast noir lighting" }],
        characters: [{ id: "c1", name: "Ada",  desc1: "ada d1",  desc2: "a determined detective" }],
        locations:  [{ id: "l1", name: "Alley", desc1: "alley d1", desc2: "a rain-soaked alley" }],
        actions:    [{ id: "a1", name: "Walk", desc1: "walk d1", desc2: "walking slowly forward" }],
    })[kind] || [];
};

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

// ───────────── _snapWanFrames ─────────────
eq(SB._snapWanFrames(81), 81, "81 stays 81");
eq(SB._snapWanFrames(80), 81, "80 snaps up to 81");
eq(SB._snapWanFrames(100), 101, "100 snaps to 101");
eq(SB._snapWanFrames(41), 41, "41 stays 41 (4n+1)");
eq(SB._snapWanFrames(0), 81, "0 -> default 81");
eq(SB._snapWanFrames(undefined), 81, "undefined -> default 81");
eq(SB._snapWanFrames("abc"), 81, "non-numeric -> default 81");
ok((SB._snapWanFrames(50) - 1) % 4 === 0, "snapped result is always 4n+1");

// ───────────── _buildVideoPrompt (desc2 base prompt) ─────────────
const shot = { styleId: "s1", characterId: "c1", actionId: "a1", locationId: "l1" };
eq(SB._buildVideoPrompt(shot),
   "high-contrast noir lighting, a determined detective, walking slowly forward, a rain-soaked alley",
   "base prompt joins entity desc2 values in style,character,action,location order");

// ───────────── report ─────────────
console.log(`\nshotWanVideo: ${passed} passed, ${failures.length} failed`);
failures.forEach((f) => console.log("  ✗ " + f));
process.exit(failures.length ? 1 : 0);
