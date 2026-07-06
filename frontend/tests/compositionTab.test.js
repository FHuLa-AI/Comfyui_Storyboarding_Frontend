/**
 * Node test for the read-only Composition tab on the shot detail view.
 *
 *   SB._shotHasComposition — true when a shot carries a stage snapshot
 *     (poseComposite / placements / segments / depth / canny / regions),
 *     false for a plain shot.
 *   SB._compositionTabHtml — renders the pose/depth/edge maps, per-actor
 *     rows (character tag + segment line), control strengths (+ window), and
 *     the regional-separation mode (Attention Couple vs Masked prompt).
 *
 * Run with:  node frontend/tests/compositionTab.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.document = { getElementById: () => null, querySelectorAll: () => [] };
global.alert = () => {};
window.SB = window.SB || {};
SB.escapeHtml = (s) => String(s == null ? "" : s);
SB.resolveImageUrl = (u) => u;
SB.icon = () => "";
SB.craftIcon = () => "";

const KAEL = { id: "c1", name: "Kael", tag: "kael" };
const LYRA = { id: "c2", name: "Lyra", tag: "lyra" };
SB.loadEntities = (t) => (t === "characters" ? [KAEL, LYRA] : []);

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
indirectEval(fs.readFileSync(path.join(ROOT, "ui", "shot-detail.js"), "utf8"));

let passed = 0;
const failures = [];
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }
function has(hay, needle, msg) { ok(hay.indexOf(needle) >= 0, msg + ` (missing: ${needle})`); }

// ── _shotHasComposition ─────────────────────────────────────────────
(function () {
    const H = SB._shotHasComposition;
    ok(H(null) === false, "null → false");
    ok(H({}) === false, "plain shot → false");
    ok(H({ composition: {} }) === false, "empty composition → false");
    ok(H({ composition: { poseComposite: "x" } }) === true, "poseComposite → true");
    ok(H({ composition: { placements: [{ characterId: "c1" }] } }) === true, "placements → true");
    ok(H({ composition: { segments: [{ characterId: "c1", prompt: "x" }] } }) === true, "segments → true");
    ok(H({ depthMap: "d" }) === true, "depthMap → true");
    ok(H({ cannyMap: "c" }) === true, "cannyMap → true");
    ok(H({ regions: [{ mask: "m" }] }) === true, "regions → true");
})();

// ── _compositionTabHtml (full shot) ─────────────────────────────────
(function () {
    const shot = {
        composition: {
            poseComposite: "data:pose",
            placements: [{ characterId: "c1", x: .3 }, { characterId: "c2", x: .7 }],
            segments: [{ characterId: "c1", prompt: "dancing" }, { characterId: "c2", prompt: "jumping" }],
        },
        depthMap: "data:depth",
        cannyMap: null,
        regions: [{ mask: "m1" }, { mask: "m2" }],
        attentionCouple: true,
        controlStrength: { pose: 1.0, depth: 0.35 },
        controlStart: { pose: 0.0, depth: 0.0 },
        controlEnd: { pose: 1.0, depth: 0.5 },
    };
    const out = SB._compositionTabHtml(shot, [KAEL, LYRA]);
    has(out, "data:pose", "pose map rendered");
    has(out, "Pose", "pose caption");
    has(out, "data:depth", "depth map rendered");
    has(out, "Depth", "depth caption");
    ok(out.indexOf("Edges") < 0, "no canny → no edges caption");
    has(out, "kael", "actor kael tag");
    has(out, "lyra", "actor lyra tag");
    has(out, "dancing", "kael segment line");
    has(out, "jumping", "lyra segment line");
    has(out, "Attention Couple", "AC regional mode");
    has(out, "<b>1</b>", "pose strength shown");
    has(out, "<b>0.35</b>", "depth strength shown");
    has(out, "(0–0.5)", "depth window shown");

    // Masked-mode variant
    const masked = SB._compositionTabHtml(
        { composition: { poseComposite: "p" }, regions: [{ mask: "m" }], attentionCouple: false,
          controlStrength: { pose: 0.9 }, controlStart: {}, controlEnd: {} },
        []);
    has(masked, "Masked prompt", "non-AC → masked-prompt mode");

    // Fallback char lookup uses SB.loadEntities when characters not passed
    const auto = SB._compositionTabHtml({ composition: { placements: [{ characterId: "c1" }] } });
    has(auto, "kael", "characters default to SB.loadEntities");
})();

// ── report ──────────────────────────────────────────────────────────
if (failures.length) {
    console.error("FAIL compositionTab.test.js");
    failures.forEach(function (f) { console.error("  ✗ " + f); });
    process.exit(1);
}
console.log("PASS compositionTab.test.js — " + passed + " assertions");
