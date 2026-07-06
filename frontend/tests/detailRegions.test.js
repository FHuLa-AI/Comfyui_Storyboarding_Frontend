/**
 * Node test for SB.buildDetailRegions (gen-helpers.js) — the per-character
 * detail-pass region builder that drives regional LoRA isolation.
 *
 * Verifies:
 *   - one detail region per placed character, each carrying ONLY its own LoRA
 *   - prompt = that character's desc + expression + "what they're doing"
 *   - per-part toggles (body/face/hand) and denoise override honoured
 *   - unknown character or maskless region is dropped
 *   - empty input → []
 *
 * Run with:  node frontend/tests/detailRegions.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
window.SB = window.SB || {};

const ROOT = path.join(__dirname, "..", "src");
eval(fs.readFileSync(path.join(ROOT, "ui", "gen-helpers.js"), "utf8"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { cond ? passed++ : failures.push(msg); }

const ALICE = { id: "a", desc1: "alice desc", imageLoras: [{ path: "chars/alice.safetensors", strength: 0.9 }] };
const BOB = { id: "b", desc1: "bob desc", imageLoras: [{ path: "chars/bob.safetensors", strength: 0.8 }] };
const STYLE = { id: "s", desc1: "painterly style", imageLoras: [{ path: "styles/lpote.safetensors", strength: 1.0, trigger: "lpote" }] };
const RCHARS = [ALICE, BOB];
const SEGS = { a: "ducking", b: "casting a spell" };
const REGIONS = [{ characterId: "a", mask: "m_a.png" }, { characterId: "b", mask: "m_b.png" }];

// ── default: 2 regions, style + ONLY that character's LoRA ──────────
// (Style rides every pass — prompt text/triggers + LoRA — or the detailers
// re-render each crop in the checkpoint's generic look. Isolation is about
// OTHER characters only.)
let out = SB.buildDetailRegions({
    regions: REGIONS, resolvedChars: RCHARS, style: STYLE, segments: SEGS, expression: "smiling",
});
eq(out.length, 2, "two detail regions");
eq(out[0].mask, "m_a.png", "region A mask");
eq(out[0].loras, [{ path: "styles/lpote.safetensors", strength: 1.0 },
                  { path: "chars/alice.safetensors", strength: 0.9 }],
   "region A carries the style LoRA + ONLY alice's LoRA");
eq(out[1].loras, [{ path: "styles/lpote.safetensors", strength: 1.0 },
                  { path: "chars/bob.safetensors", strength: 0.8 }],
   "region B carries the style LoRA + ONLY bob's LoRA");
ok(out[0].prompt.includes("alice desc") && out[0].prompt.includes("smiling") && out[0].prompt.includes("ducking"),
   "region A prompt = char + expression + action");
ok(out[0].prompt.includes("painterly style") && out[0].prompt.includes("lpote"),
   "region A prompt carries the style desc + trigger");
ok(!out[0].prompt.includes("bob"), "region A prompt does not leak bob");
ok(!("body" in out[0]) && !("face" in out[0]) && !("hand" in out[0]), "all parts default on (no flags emitted)");

// ── style omitted → plain character regions (back-compat) ───────────
out = SB.buildDetailRegions({ regions: REGIONS, resolvedChars: RCHARS, segments: SEGS });
eq(out[0].loras, [{ path: "chars/alice.safetensors", strength: 0.9 }],
   "no style → character LoRA only");

// ── per-part toggles + denoise override ─────────────────────────────
out = SB.buildDetailRegions({
    regions: REGIONS, resolvedChars: RCHARS, segments: SEGS,
    parts: { hand: false, body: false }, denoise: 0.5,
});
eq(out[0].hand, false, "hand pass disabled");
eq(out[0].body, false, "body pass disabled");
ok(!("face" in out[0]), "face stays on (undefined)");
eq(out[0].denoise, 0.5, "denoise override applied");

// ── unknown char / maskless region dropped ──────────────────────────
out = SB.buildDetailRegions({
    regions: [{ characterId: "zzz", mask: "x.png" }, { characterId: "a", mask: null }],
    resolvedChars: RCHARS, segments: SEGS,
});
eq(out.length, 0, "unknown char + maskless region → nothing");

// ── empty / missing input ───────────────────────────────────────────
eq(SB.buildDetailRegions({}).length, 0, "no regions → []");
eq(SB.buildDetailRegions().length, 0, "no opts → []");

// ── report ──────────────────────────────────────────────────────────
if (failures.length) {
    console.log("FAIL detailRegions.test.js");
    failures.forEach((f) => console.log("  x " + f));
    process.exit(1);
}
console.log(`PASS detailRegions.test.js — ${passed} assertions`);
