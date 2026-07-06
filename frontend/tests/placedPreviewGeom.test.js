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
        cutRectN:  { x: 0.3, y: 0.0, w: 0.4, h: 0.5 },  // skeleton arm up top
        maskRectN: { x: 0.2, y: 0.1, w: 0.4, h: 0.7 },  // silhouette lower/left
        poseCutUrl: "data:x",
        poseMapW: 1000, poseMapH: 1000,
    });
    // union: x 0.2..0.7, y 0.0..0.8
    ok(!!g, "partial overlap → geometry returned");
    near(g.boxAR, 0.5 / 0.8, "union bbox aspect (square map)");
    near(g.img.x, (0.3 - 0.2) / 0.5, "img x within union bbox");
    near(g.img.y, 0.0, "img y at union top (cut defines it)");
    near(g.img.w, 0.4 / 0.5, "img w fraction of union bbox");
    near(g.img.h, 0.5 / 0.8, "img h fraction of union bbox");
})();

// ── regression: Fredrik's live repro, 2026-07-06 (landscape 650×366 ref,
//    pose map 2728×1536, all frames AR 1.776). The normalized convention
//    rendered mask+skeleton ~1.78× vertically stretched vs the real
//    silhouette ("mask on stage does not match the actual mask"). ──
(function () {
    const cp = {
        cutRectN:  { x: 0.122, y: 0.042, w: 0.710, h: 0.958 },
        maskRectN: { x: 0.220, y: 0.025, w: 0.603, h: 0.975 },
        poseCutUrl: "data:x",
        poseMapW: 2728, poseMapH: 1536,
    };
    const g = CB.placedPreviewGeom(cp);
    // union {x:0.122, y:0.025, w:0.710, h:0.975}; true pixel aspect:
    const trueAR = (0.710 * 2728) / (0.975 * 1536);   // ≈ 1.293 — landscape
    near(g.boxAR, trueAR, "live repro: box aspect = TRUE pixel union aspect (~1.293)");
    ok(g.boxAR > 1, "live repro: arms-spread crop is LANDSCAPE, not portrait");
    near(g.img.x, 0, "live repro: cut starts at union left");
    near(g.img.y, (0.042 - 0.025) / 0.975, "live repro: cut y offset");
    near(g.img.w, 1, "live repro: cut spans full union width");
    near(g.img.h, 0.958 / 0.975, "live repro: cut spans ~full union height");

    // The box must agree with what the composites do: placementRect called
    // with the PIXEL crop dims produces the same aspect.
    const r = CB.placementRect({ x: 0.5, y: 0.5, scale: 0.4 }, 10000, 10000,
        0.710 * 2728, 0.975 * 1536);
    ok(Math.abs(r.h / r.w - 1 / g.boxAR) < 2 / r.w,
        "live repro: preview box aspect matches composite placement rect (within pixel rounding)");
})();

console.log(passed + " passed, " + failures.length + " failed");
failures.forEach((f) => console.error("  FAIL - " + f));
process.exit(failures.length ? 1 : 0);
