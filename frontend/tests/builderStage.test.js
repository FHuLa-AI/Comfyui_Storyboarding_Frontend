/**
 * Node test for the shelf+stage composition builder (increment 2):
 *   - stageDims: orientation → output dims, via SB.applyOrientation and the
 *     no-helper fallback
 *   - resolveShotIntent: staged composition (placements OR segment lines)
 *     beats a library pose; whitespace segments don't count
 *   - compositePoseMap: canvas dims follow orientation; explicit override
 *     wins; cropped skeletons draw their source region at crop aspect
 *   - alphaBounds + poseCutCanvas: black keyed to alpha = max(r,g,b), then
 *     cropped to the skeleton's bounding box (canonical cutRect)
 *   - segmentPrompt + placementRect regressions (exports must survive)
 *
 * Run with:  node frontend/tests/builderStage.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.alert = () => {};

// Canvas stub capturing dims + drawImage args for the composite tests
const canvases = [];
const draws = [];
global.document = {
    getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (t) => {
        const el = {
            style: {}, addEventListener() {}, classList: { add() {}, remove() {} },
            getContext: () => ({ fillRect() {}, drawImage(...a) { draws.push(a); } }),
            toDataURL: () => "data:image/png;base64,x",
        };
        if (t === "canvas") canvases.push(el);
        return el;
    },
    addEventListener: () => {}, body: { appendChild() {} },
};
// Image stub: setting src "loads" a 100×50 image on the microtask queue
global.Image = function () {
    const self = this;
    Object.defineProperty(this, "src", {
        set() {
            self.naturalWidth = 100; self.naturalHeight = 50;
            Promise.resolve().then(() => { if (self.onload) self.onload(); });
        },
    });
};
window.SB = window.SB || {};

const ALICE = { id: "c1", name: "Alice", tag: "alice" };
const BOB = { id: "c2", name: "Bob", tag: "bob" };
SB.loadEntities = (t) => (t === "characters" ? [ALICE, BOB] : []);
SB.assets = { query: () => [] };
SB.escapeHtml = (s) => String(s);
SB.craftIcon = () => "";
SB.icon = () => "";
SB.resolveImageUrl = (u) => u;
SB.applyOrientation = (w, h, o) => {
    if (o === "landscape") return { width: h, height: w };
    if (o === "square") return { width: 1024, height: 1024 };
    return { width: w, height: h };
};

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

const CB = SB.compositionBuilder;

// ── stageDims ───────────────────────────────────────────────────────
(function () {
    eq(CB.stageDims("portrait"), { W: 768, H: 1360 }, "portrait dims");
    eq(CB.stageDims("landscape"), { W: 1360, H: 768 }, "landscape dims");
    eq(CB.stageDims("square"), { W: 1024, H: 1024 }, "square dims");
    eq(CB.stageDims(undefined), { W: 768, H: 1360 }, "default = portrait");

    const saved = SB.applyOrientation;
    SB.applyOrientation = null;
    eq(CB.stageDims("landscape"), { W: 1360, H: 768 }, "fallback landscape (no helper)");
    eq(CB.stageDims("square"), { W: 1024, H: 1024 }, "fallback square (no helper)");
    eq(CB.stageDims("portrait"), { W: 768, H: 1360 }, "fallback portrait (no helper)");
    SB.applyOrientation = saved;
})();

// ── resolveShotIntent ───────────────────────────────────────────────
(function () {
    eq(CB.resolveShotIntent({ placements: [], segments: {}, actionId: "a1" }),
        { mode: "library", actionId: "a1" }, "nothing staged → library pose");
    eq(CB.resolveShotIntent({ placements: [], segments: {}, actionId: null }),
        { mode: "library", actionId: null }, "nothing at all → library, no pose");
    eq(CB.resolveShotIntent({ placements: [{ characterId: "c1", x: .5, y: .5, scale: .4 }], segments: {}, actionId: "a1" }),
        { mode: "stage", actionId: null }, "placement beats library pose");
    eq(CB.resolveShotIntent({ placements: [], segments: { c1: "ducking low" }, actionId: "a1" }),
        { mode: "stage", actionId: null }, "segment line beats library pose");
    eq(CB.resolveShotIntent({ placements: [], segments: { c1: "   " }, actionId: "a1" }),
        { mode: "library", actionId: "a1" }, "whitespace-only segment ignored");
    eq(CB.resolveShotIntent({ segments: {}, actionId: "a1" }),
        { mode: "library", actionId: "a1" }, "missing placements array is safe");
})();

// ── alphaBounds: bounding box of opaque pixels ──────────────────────
(function () {
    // 4×2, bright pixels at (1,0) and (3,1)
    const px = new Uint8ClampedArray(4 * 2 * 4);
    px[(0 * 4 + 1) * 4 + 3] = 255;
    px[(1 * 4 + 3) * 4 + 3] = 120;
    eq(CB.alphaBounds(px, 4, 2, 16), { x: 1, y: 0, w: 3, h: 2 }, "bounds span opaque pixels");
    eq(CB.alphaBounds(new Uint8ClampedArray(4 * 2 * 4), 4, 2, 16), null, "all transparent → null");
    eq(CB.alphaBounds(px, 4, 2, 200), { x: 1, y: 0, w: 1, h: 1 }, "threshold filters dim pixels");
})();

// ── poseCutCanvas: key black to alpha, crop to the skeleton ─────────
function cutDoc(px) {
    return {
        createElement: () => ({
            getContext: () => ({
                drawImage() {},
                getImageData: () => ({ data: px }),
                putImageData() {},
            }),
            toDataURL: () => "data:image/png;base64,cut",
        }),
    };
}
(function () {
    // 3×1 image: pure black, red, dim green — alpha must become max(r,g,b)
    const px = new Uint8ClampedArray([
        0, 0, 0, 255,
        255, 0, 0, 10,
        10, 200, 30, 0,
    ]);
    const res = CB.poseCutCanvas({ naturalWidth: 3, naturalHeight: 1 }, cutDoc(px), 0);
    eq([px[3], px[7], px[11]], [0, 255, 200], "alpha = max(r,g,b): black transparent, lines opaque");
    eq(res.rect, { x: 1, y: 0, w: 2, h: 1 }, "cropped to the bright pixels (pad 0)");
    eq([res.canvas.width, res.canvas.height], [2, 1], "returned canvas is the crop");

    // Big pad swallows the whole frame → no crop, full canvas kept
    const px2 = new Uint8ClampedArray([
        0, 0, 0, 255,
        255, 0, 0, 10,
        10, 200, 30, 0,
    ]);
    const res2 = CB.poseCutCanvas({ naturalWidth: 3, naturalHeight: 1 }, cutDoc(px2), 6);
    eq(res2.rect, null, "pad ≥ frame → rect null");
    eq([res2.canvas.width, res2.canvas.height], [3, 1], "full-frame canvas kept");

    // All-black map → no crop
    const px3 = new Uint8ClampedArray(3 * 1 * 4);
    const res3 = CB.poseCutCanvas({ naturalWidth: 3, naturalHeight: 1 }, cutDoc(px3), 0);
    eq(res3.rect, null, "empty map → rect null");
})();

// ── compositePoseMap dims follow orientation ────────────────────────
(async function () {
    canvases.length = 0;
    await CB.compositePoseMap({ orientation: "landscape", placements: [], charPoses: {} });
    eq(canvases.length, 1, "one canvas created");
    eq([canvases[0].width, canvases[0].height], [1360, 768], "composite at landscape output dims");

    canvases.length = 0;
    await CB.compositePoseMap({ orientation: "portrait", placements: [], charPoses: {} });
    eq([canvases[0].width, canvases[0].height], [768, 1360], "composite at portrait output dims");

    canvases.length = 0;
    await CB.compositePoseMap({ orientation: "square", placements: [], charPoses: {} }, 512, 512);
    eq([canvases[0].width, canvases[0].height], [512, 512], "explicit dims override orientation");

    // Cropped skeleton: composite draws the SOURCE crop region (normalized
    // cutRectN of the 100×50 stub image) at a rect whose aspect is the crop's
    // TRUE PIXEL aspect (40×30 px), not the normalized fractions (0.4×0.6) —
    // the old fractions-as-aspect convention distorted maps for non-square refs
    draws.length = 0;
    await CB.compositePoseMap({
        orientation: "portrait",
        placements: [{ characterId: "c1", x: 0.5, y: 0.5, scale: 0.5 }],
        charPoses: { c1: { poseUrl: "/p.png", cutRectN: { x: 0.1, y: 0.1, w: 0.4, h: 0.6 } } },
    });
    const cropDraw = draws.find((a) => a.length === 9);
    ok(cropDraw, "crop uses the 9-arg drawImage");
    eq(cropDraw.slice(1), [10, 5, 40, 30, 192, 536, 384, 288],
        "source crop → placed rect at TRUE pixel crop aspect");

    // No crop rects → full frame drawn at full-frame aspect (100×50)
    draws.length = 0;
    await CB.compositePoseMap({
        orientation: "portrait",
        placements: [{ characterId: "c1", x: 0.5, y: 0.5, scale: 0.5 }],
        charPoses: { c1: { poseUrl: "/p.png" } },
    });
    const fullDraw = draws.find((a) => a.length === 9);
    ok(fullDraw, "no crop still draws via the 9-arg form (full source)");
    eq(fullDraw.slice(1), [0, 0, 100, 50, 192, 584, 384, 192],
        "full-frame source → full-frame aspect placement");

    // ── regressions: exports survived the rebuild ───────────────────
    const r = CB.placementRect({ x: 0.5, y: 0.5, scale: 0.4 }, 768, 1360, 512, 1024);
    eq([r.w, r.h], [307, 614], "placementRect math unchanged");

    eq(CB.segmentPrompt({ composition: { segments: [
        { characterId: "c1", prompt: "ducking low" },
        { characterId: "c2", prompt: "casting a spell" },
    ] } }), "alice ducking low, bob casting a spell", "segmentPrompt unchanged");
    eq(CB.segmentPrompt({}), "", "segmentPrompt empty-safe");

    ok(typeof CB.open === "function" && typeof CB.close === "function", "open/close exported");

    // ── partitionByReady: arch-ready first, order preserved ─────────
    const items = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
    const readySet = { a: true, c: true };
    eq(CB.partitionByReady(items, (e) => !!readySet[e.id]).map((e) => e.id),
        ["a", "c", "b", "d"], "ready first, stable order");
    eq(CB.partitionByReady([], () => true), [], "empty list safe");
    eq(CB.partitionByReady(items, () => true).map((e) => e.id),
        ["a", "b", "c", "d"], "all ready → unchanged");

    // ── report (after the awaits) ────────────────────────────────────
    if (failures.length) {
        console.error("FAIL builderStage.test.js");
        failures.forEach(function (f) { console.error("  ✗ " + f); });
        process.exit(1);
    }
    console.log("PASS builderStage.test.js — " + passed + " assertions");
})();
