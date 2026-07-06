/**
 * Node test for feature-workflows.js (per-feature workflow slots):
 *   - _layoutGraph: layered auto-layout (depths, ordering, cycle safety)
 *   - _suggestBindings: builtin carryover, unique-field + class-hint matching
 *   - _missingRequired: live validation mirror
 *   - _categoryOf: node coloring categories
 *
 * Run with:  node frontend/tests/featureWorkflows.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.document = {
    getElementById: () => null,
    createElement: () => ({ appendChild() {}, style: {}, classList: { add() {}, remove() {} } }),
    querySelectorAll: () => [],
    addEventListener: () => {},
    body: { appendChild() {} },
};
window.SB = window.SB || {};
SB.escapeHtml = (s) => String(s);
SB.icon = () => "";
SB.getApiBaseUrl = () => "";
SB.customWorkflows = {
    _literalFields: (node) => Object.keys((node && node.inputs) || {})
        .filter((f) => !Array.isArray(node.inputs[f])),
};

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }
load(path.join(ROOT, "ui", "feature-workflows.js"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

const FW = SB.featureWorkflows;

// ── _layoutGraph ────────────────────────────────────────────────────
(function () {
    // Linear chain 1 → 2 → 3
    const chain = {
        "1": { class_type: "LoadImage", inputs: { image: "x.png" } },
        "2": { class_type: "SAMPreprocessor", inputs: { resolution: 1024, image: ["1", 0] } },
        "9": { class_type: "SaveImage", inputs: { filename_prefix: "p", images: ["2", 0] } },
    };
    const L = FW._layoutGraph(chain);
    const byId = {};
    L.nodes.forEach((n) => { byId[n.id] = n; });
    eq(byId["1"].depth, 0, "source node depth 0");
    eq(byId["2"].depth, 1, "middle node depth 1");
    eq(byId["9"].depth, 2, "sink node depth 2");
    ok(byId["1"].x < byId["2"].x && byId["2"].x < byId["9"].x, "x increases with depth");
    eq(L.edges.length, 2, "two edges");
    ok(L.width > 0 && L.height > 0, "positive canvas size");

    // Diamond: 1 → (2,3) → 4 — longest path drives depth
    const diamond = {
        "1": { class_type: "A", inputs: {} },
        "2": { class_type: "B", inputs: { x: ["1", 0] } },
        "3": { class_type: "C", inputs: { x: ["1", 0], y: ["2", 0] } },
        "4": { class_type: "D", inputs: { a: ["2", 0], b: ["3", 0] } },
    };
    const D = FW._layoutGraph(diamond);
    const dById = {};
    D.nodes.forEach((n) => { dById[n.id] = n; });
    eq(dById["3"].depth, 2, "longest path wins (3 is behind 2)");
    eq(dById["4"].depth, 3, "sink depth = longest path");

    // Cycle must not hang or throw
    const cyclic = {
        "1": { class_type: "A", inputs: { x: ["2", 0] } },
        "2": { class_type: "B", inputs: { x: ["1", 0] } },
    };
    const C = FW._layoutGraph(cyclic);
    eq(C.nodes.length, 2, "cycle guarded — both nodes laid out");

    // Dangling link to a nonexistent node is ignored
    const dangling = {
        "1": { class_type: "A", inputs: { x: ["99", 0] } },
    };
    eq(FW._layoutGraph(dangling).edges.length, 0, "dangling link ignored");
})();

// ── _suggestBindings ────────────────────────────────────────────────
(function () {
    const spec = {
        stage: "sam_segment",
        builder: false,
        params: [
            { key: "source_image", required: true,
              builtin: [{ node_id: "1", field: "image" }] },
        ],
        outputs: [{ root: "9" }],
    };

    // 1. Builtin carryover — same node IDs still present
    const sameGraph = {
        "1": { class_type: "LoadImage", inputs: { image: "x.png" } },
        "9": { class_type: "SaveImage", inputs: { filename_prefix: "p", images: ["1", 0] } },
    };
    let s = FW._suggestBindings(spec, sameGraph);
    eq(s.bindings.source_image, [{ node_id: "1", field: "image" }], "builtin binding carries over");
    eq(s.outputs["9"], "9", "builtin output root carries over");

    // 2. Renumbered graph — class-hint disambiguation
    //    Two nodes have an "image" field, but only one is a LoadImage.
    const renumbered = {
        "41": { class_type: "LoadImage", inputs: { image: "x.png" } },
        "42": { class_type: "SomethingElse", inputs: { image: "other" } },
        "50": { class_type: "VHS_VideoCombine", inputs: { filename_prefix: "v", images: ["41", 0] } },
    };
    s = FW._suggestBindings(spec, renumbered);
    eq(s.bindings.source_image, [{ node_id: "41", field: "image" }],
        "class hint picks the LoadImage among ambiguous 'image' fields");
    eq(s.outputs["9"], "50", "single save-like node becomes the output");

    // 3. Truly ambiguous → no guess (user binds by tap)
    const ambiguous = {
        "41": { class_type: "LoadImage", inputs: { image: "a.png" } },
        "42": { class_type: "LoadImage", inputs: { image: "b.png" } },
        "50": { class_type: "SaveImage", inputs: { filename_prefix: "p" } },
    };
    s = FW._suggestBindings(spec, ambiguous);
    ok(!s.bindings.source_image, "two LoadImages → no auto-pick");

    // 4. Seed: exact field-name match unique
    const seedSpec = {
        stage: "x", builder: false,
        params: [{ key: "seed", required: true, builtin: [{ node_id: "82", field: "seed" }] }],
        outputs: [{ root: "9" }],
    };
    const seedGraph = {
        "7": { class_type: "KSampler", inputs: { seed: 5, steps: 20 } },
        "9": { class_type: "SaveImage", inputs: { filename_prefix: "p" } },
    };
    s = FW._suggestBindings(seedSpec, seedGraph);
    eq(s.bindings.seed, [{ node_id: "7", field: "seed" }], "unique exact field match");
})();

// ── _missingRequired ────────────────────────────────────────────────
(function () {
    const spec = {
        builder: false,
        params: [
            { key: "seed", required: true },
            { key: "cfg", required: false },
        ],
        outputs: [{ root: "9" }],
    };
    eq(FW._missingRequired(spec, {}, {}), ["seed", "output:9"], "missing role + output listed");
    eq(FW._missingRequired(spec, { seed: [{ node_id: "1", field: "seed" }] }, { "9": "9" }),
        [], "all bound → nothing missing");
    // builder slots skip params
    eq(FW._missingRequired({ builder: true, params: [{ key: "seed", required: true }],
        outputs: [{ root: "9" }] }, {}, { "9": "5" }),
        [], "builder slot needs only outputs");
})();

// ── _categoryOf ─────────────────────────────────────────────────────
(function () {
    eq(FW._categoryOf("SaveImage").key, "save", "SaveImage → save");
    eq(FW._categoryOf("VHS_VideoCombine").key, "save", "VideoCombine → save");
    eq(FW._categoryOf("CheckpointLoaderSimple").key, "loader", "checkpoint → loader");
    eq(FW._categoryOf("CLIPTextEncode").key, "text", "text encode → text");
    eq(FW._categoryOf("KSampler").key, "sample", "sampler → sample");
    eq(FW._categoryOf("LoadImage").key, "media", "LoadImage → media");
    eq(FW._categoryOf("TotallyUnknownNode").key, "other", "fallback → other");
})();

// ── Report ──────────────────────────────────────────────────────────
if (failures.length) {
    console.error(`\n${failures.length} FAILURE(S):`);
    failures.forEach((f) => console.error("  ✗ " + f));
    console.log(`${passed} passed`);
    process.exit(1);
}
console.log(`All ${passed} assertions passed ✔`);
