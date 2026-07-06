/**
 * Node test for the Reference Workshop (phase A):
 *   - loads the real workshop.js (also acts as a syntax gate)
 *   - pushStep: linear history, rewind-and-branch drops the redo tail
 *   - expandRect: extend-verb canvas geometry
 *
 * Run with:  node frontend/tests/workshop.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.alert = () => {};
global.document = {
    getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, getContext: () => ({ fillRect() {}, drawImage() {}, beginPath() {}, arc() {}, fill() {}, clearRect() {} }), addEventListener() {}, classList: { add() {}, remove() {} } }),
    addEventListener: () => {}, body: { appendChild() {} },
};
window.SB = window.SB || {};
SB.escapeHtml = (s) => String(s);
SB.craftIcon = () => "";
SB.icon = () => "";
SB.resolveImageUrl = (u) => u;
SB.getApiBaseUrl = () => "";
SB.getComfyUrl = () => "";
SB.comfyHeaders = () => ({});
SB.jobs = { start() {} };
SB.assets = { addEdit() {} };

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
indirectEval(fs.readFileSync(path.join(ROOT, "ui", "workshop.js"), "utf8"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

const W = SB.workshop;

// ── pushStep ────────────────────────────────────────────────────────
(function () {
    const st = { history: [{ url: "orig" }], idx: 0 };
    W.pushStep(st, { url: "a" });
    W.pushStep(st, { url: "b" });
    eq(st.history.map(h => h.url), ["orig", "a", "b"], "linear history");
    eq(st.idx, 2, "cursor at head");

    st.idx = 1;                          // rewind to "a"
    W.pushStep(st, { url: "c" });        // branch
    eq(st.history.map(h => h.url), ["orig", "a", "c"], "branch drops redo tail");
    eq(st.idx, 2, "cursor at new head");

    st.idx = 0;
    W.pushStep(st, { url: "d" });
    eq(st.history.map(h => h.url), ["orig", "d"], "branch from original");
})();

// ── expandRect ──────────────────────────────────────────────────────
(function () {
    const r1 = W.expandRect(1000, 800, { right: true }, 0.5);
    eq([r1.W, r1.H, r1.x, r1.y, r1.grew], [1500, 800, 0, 0, true], "extend right");

    const r2 = W.expandRect(1000, 800, { left: true, right: true, top: true, bottom: true }, 0.5);
    eq([r2.W, r2.H, r2.x, r2.y], [2000, 1600, 500, 400], "all sides, original centered");

    const r3 = W.expandRect(1000, 800, {}, 0.5);
    ok(!r3.grew, "no direction → no growth");

    const r4 = W.expandRect(640, 480, { top: true }, 0.25);
    eq([r4.H, r4.y, r4.x], [600, 120, 0], "top extend pushes original down");
})();

// ── clientPointToImage (split tap-pins → source pixels) ─────────────
(function () {
    const rect = { left: 100, top: 50, width: 400, height: 300 };
    eq(W.clientPointToImage(300, 200, rect, 800, 600), { x: 400, y: 300 }, "center maps to center");
    eq(W.clientPointToImage(100, 50, rect, 800, 600), { x: 0, y: 0 }, "top-left corner");
    eq(W.clientPointToImage(500, 350, rect, 800, 600), { x: 799, y: 599 }, "far corner clamps to last px");
    eq(W.clientPointToImage(50, 0, rect, 800, 600), { x: 0, y: 0 }, "outside the image clamps");
    eq(W.clientPointToImage(200, 125, rect, 1600, 1200), { x: 400, y: 300 }, "scales to natural size");
})();

// ── splitBody: pins pick ONE subject and override the prompt ────────
(function () {
    eq(W.splitBody("person:4", { pos: [], neg: [] }),
        { prompt: "person:4" }, "no pins → prompt only");
    eq(W.splitBody("  ", { pos: [], neg: [] }),
        { prompt: "person" }, "blank prompt defaults to person");
    eq(W.splitBody("person:4", { pos: [{ x: 10, y: 20, nx: .1, ny: .2 }], neg: [] }),
        { positive_points: [{ x: 10, y: 20 }] },
        "pins present → prompt dropped, nx/ny stripped");
    eq(W.splitBody("person", { pos: [], neg: [{ x: 5, y: 6 }] }),
        { negative_points: [{ x: 5, y: 6 }] }, "negative-only pins also override");
    eq(W.splitBody("cat", { pos: [{ x: 1, y: 2 }], neg: [{ x: 3, y: 4 }] }),
        { positive_points: [{ x: 1, y: 2 }], negative_points: [{ x: 3, y: 4 }] },
        "both pin kinds, no prompt");
})();

// ── module surface ──────────────────────────────────────────────────
ok(typeof W.open === "function" && typeof W.close === "function", "open/close exported");

if (failures.length) {
    console.error(`\n${failures.length} FAILURE(S):`);
    failures.forEach((f) => console.error("  ✗ " + f));
    console.log(`${passed} passed`);
    process.exit(1);
}
console.log(`All ${passed} assertions passed ✔`);
