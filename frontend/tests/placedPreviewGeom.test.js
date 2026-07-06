/**
 * Node test for SB.compositionBuilder.placedPreviewGeom — the pure geometry
 * that makes the stage's placed-skeleton preview (.cb-placed) WYSIWYG with
 * every consumer of a placement (pose/depth/canny composites, mask overlay,
 * region masks). Since 2026-07-06 all consumers place crops at their TRUE
 * PIXEL aspect (normalized crop fractions × the source image's pixel dims) —
 * the earlier normalized-fractions-as-aspect convention distorted every map
 * by the ref's AR for non-square refs (stage mask visibly not matching the
 * actual SAM mask). The preview box therefore takes the union's true pixel
 * aspect via the pose-map dims stored at extraction (poseMapW/H), with the
 * skeleton cut placed at its sub-rect (width AND height set — the cut and the
 * box now share the same convention, so this is a uniform, undistorted fit).
 *
 * Run with:  node frontend/tests/placedPreviewGeom.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.alert = () => {};
global.document = {
    getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({
        style: {}, addEventListener() {}, classList: { add() {}, remove() {} },
        getContext: () => ({ fillRect() {}, drawImage() {} }),
        toDataURL: () => "data:image/png;base64,x",
    }),
    addEventListener: () => {}, body: { appendChild() {} },
};
global.Image = function () {};
window.SB = window.SB || {};
SB.loadEntities = () => [];
SB.assets = { query: () => [] };
SB.escapeHtml = (s) => String(s);
SB.craftIcon = () => "";
SB.icon = () => "";
SB.resolveImageUrl = (u) => u;

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
indirectEval(fs.readFileSync(path.join(ROOT, "ui", "composition-builder.js"), "utf8"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }
function near(a, b, msg) {
    if (typeof a === "number" && Math.abs(a - b) < 1e-9) passed++;
    else failures.push((msg || "") + ` (expected ~${b}, got ${a})`);
}

const CB = SB.compositionBuilder;
ok(typeof CB.placedPreviewGeom === "function", "placedPreviewGeom is exported");

// ── null cases (legacy markup stays) ────────────────────────────────
eq(CB.placedPreviewGeom(null), null, "null cp → null");
eq(CB.placedPreviewGeom({}), null, "empty cp → null");
eq(CB.placedPreviewGeom({
    cutRectN: { x: 0.1, y: 0.1, w: 0.5, h: 0.8 },
    poseCutUrl: null,                                  // no display cut → full map shown
    maskRectN: { x: 0, y: 0, w: 0.7, h: 1 },
    poseMapW: 100, poseMapH: 50,
}), null, "no poseCutUrl → null (full pose map shown, sub-rect wouldn't apply)");
eq(CB.placedPreviewGeom({
    maskRectN: { x: 0, y: 0, w: 0.7, h: 1 },
    poseCutUrl: "data:x",
    poseMapW: 100, poseMapH: 50,
}), null, "no cutRectN → null (nothing to place the cut with)");

// ── union == cut (no mask yet): geometry still applies, true aspect ─
(function () {
    const g = CB.placedPreviewGeom({
        cutRectN: { x: 0.1, y: 0.1, w: 0.5, h: 0.8 },
        poseCutUrl: "data:x",
        poseMapW: 100, poseMapH: 50,   // landscape 2:1 map
        // no maskRectN → union == cutRectN
    });
    ok(!!g, "union == cut still returns geometry");
    near(g.boxAR, (0.5 * 100) / (0.8 * 50), "box aspect = TRUE pixel aspect of the cut (50/40)");
    eq(g.img, { x: 0, y: 0, w: 1, h: 1 }, "cut fills the whole box");
})();

// ── legacy draft without poseMapW/H → normalized-aspect fallback ────
(function () {
    const g = CB.placedPreviewGeom({
        cutRectN: { x: 0.1, y: 0.1, w: 0.5, h: 0.8 },
        poseCutUrl: "data:x",
    });
    near(g.boxAR, 0.5 / 0.8, "no stored dims → normalized aspect fallback");
})();

// ── mask extends past the skeleton (hair above, dress wider) ────────
(function () {
    const g = CB.placedPreviewGeom({
        cutRectN:  { x: 0.2, y: 0.2, w: 0.4, h: 0.6 },
        maskRectN: { x: 0.1, y: 0.1, w: 0.6, h: 0.8 },  // superset
        poseCutUrl: "data:x",
        poseMapW: 1000, poseMapH: 1000,   // square map → pixel == normalized
    });
    ok(!!g, "divergent mask → geometry returned");
    near(g.boxAR, 0.6 / 0.8, "square map: box aspect = union w/h");
    near(g.img.x, (0.2 - 0.1) / 0.6, "img x = cut offset within union");
    near(g.img.y, (0.2 - 0.1) / 0.8, "img y = cut offset within union");
    near(g.img.w, 0.4 / 0.6, "img w = cut width fraction of union");
    near(g.img.h, 0.6 / 0.8, "img h = cut height fraction of union");
})();

// ── partial overlap: union is the bounding box of both rects ────────
(function () {
    const g = CB.placedPreviewGeom({
        cutRectN:  { x: 0.3, y: 0.0, w: 0.4, h: 0.5 }