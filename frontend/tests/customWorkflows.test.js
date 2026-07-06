/**
 * Node test for custom-workflows.js:
 *   - SB._extractCustomOutputs (history → declared images/videos/texts)
 *   - _literalFields (bindable widget fields vs. node links)
 *
 * Run with:  node frontend/tests/customWorkflows.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.document = {
    getElementById: () => null,
    createElement: () => ({ appendChild() {}, style: {}, classList: { add() {}, remove() {} }, querySelector: () => null, querySelectorAll: () => [] }),
    addEventListener: () => {},
    body: { appendChild() {} },
};
window.SB = window.SB || {};
SB.jobs = { on() {} };                       // module wires listeners at load
SB.escapeHtml = (s) => String(s);
SB.icon = () => "";
SB.getApiBaseUrl = () => "";

const ROOT = path.join(__dirname, "..", "src");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }
load(path.join(ROOT, "ui", "custom-workflows.js"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (JSON.stringify(a) === JSON.stringify(b)) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

// ── _extractCustomOutputs ────────────────────────────────────────────
(function () {
    const histData = {
        raw: {
            pid1: {
                outputs: {
                    "9":  { images: [{ filename: "a.png", subfolder: "sub", type: "output" }] },
                    "10": { gifs:   [{ filename: "v.mp4", subfolder: "", type: "output" }] },
                    "11": { text: ["hello", "world"] },
                },
            },
        },
    };
    const bindings = [
        { node_id: "9", kind: "image" },
        { node_id: "10", kind: "video" },
        { node_id: "11", kind: "text" },
    ];
    const out = SB._extractCustomOutputs(histData, "pid1", bindings);
    eq(out.images, ["/view?filename=a.png&subfolder=sub&type=output"], "image extracted");
    eq(out.videos, ["/view?filename=v.mp4&subfolder=&type=output"], "video (gifs key) extracted");
    eq(out.texts, ["hello", "world"], "texts extracted");

    // Missing prompt / node — safe empties
    const empty = SB._extractCustomOutputs(histData, "nope", bindings);
    eq(empty, { images: [], videos: [], texts: [] }, "missing prompt is safe");
    const noBind = SB._extractCustomOutputs(histData, "pid1", []);
    eq(noBind, { images: [], videos: [], texts: [] }, "no bindings → nothing collected");

    // SaveVideo-style 'videos' key + string text
    const hist2 = { raw: { p: { outputs: {
        "5": { videos: [{ filename: "x.mp4", subfolder: "", type: "output" }] },
        "6": { string: "single" },
    } } } };
    const out2 = SB._extractCustomOutputs(hist2, "p", [
        { node_id: "5", kind: "video" }, { node_id: "6", kind: "text" }]);
    eq(out2.videos.length, 1, "'videos' key handled");
    eq(out2.texts, ["single"], "string text handled");

    // Filenames get URL-encoded
    const hist3 = { raw: { p: { outputs: {
        "9": { images: [{ filename: "a b.png", subfolder: "s&f", type: "output" }] },
    } } } };
    const out3 = SB._extractCustomOutputs(hist3, "p", [{ node_id: "9", kind: "image" }]);
    ok(out3.images[0].indexOf("a%20b.png") >= 0, "filename URL-encoded");
    ok(out3.images[0].indexOf("s%26f") >= 0, "subfolder URL-encoded");
})();

// ── _literalFields ──────────────────────────────────────────────────
(function () {
    const node = {
        class_type: "KSampler",
        inputs: {
            seed: 42, steps: 20, cfg: 7.0, sampler_name: "euler",
            model: ["4", 0], positive: ["6", 0], latent_image: ["5", 0],
        },
    };
    const fields = SB.customWorkflows._literalFields(node).sort();
    eq(fields, ["cfg", "sampler_name", "seed", "steps"],
        "only literal (non-link) fields are bindable");
    eq(SB.customWorkflows._literalFields({}), [], "empty node is safe");
    eq(SB.customWorkflows._literalFields(null), [], "null node is safe");
})();

// ── _nodeLabel ──────────────────────────────────────────────────────
(function () {
    eq(SB.customWorkflows._nodeLabel("2", { class_type: "KSampler", _meta: { title: "Main sampler" } }),
        "2 — KSampler (Main sampler)", "label with title");
    eq(SB.customWorkflows._nodeLabel("2", { class_type: "KSampler" }),
        "2 — KSampler", "label without title");
})();

// ── Report ──────────────────────────────────────────────────────────
if (failures.length) {
    console.error(`\n${failures.length} FAILURE(S):`);
    failures.forEach((f) => console.error("  ✗ " + f));
    console.log(`${passed} passed`);
    process.exit(1);
}
console.log(`All ${passed} assertions passed ✔`);
