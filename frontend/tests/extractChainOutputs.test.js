/**
 * Node test for the WAN SVI extend-chain output extractors in shot-video.js:
 *   SB._viewUrlForFile          — build a /view URL from a history file entry.
 *   SB._extractVideoUrlFromNode — read a video from ONE specific node
 *                                 (2326 = grown combined clip, 30 = own clip).
 *   SB._extractLatentUrl        — read the SaveLatent (node 2319) /view URL,
 *                                 fed back as prev_latent for the next segment.
 *
 * Run with:  node frontend/tests/extractChainOutputs.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
window.SB = window.SB || {};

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

// Synthetic ComfyUI history for a chain segment: own clip (30), grown combined
// clip (2326), and the saved latent (2319). VHS writes the prefix's last path
// segment into `subfolder` and the leaf into `filename`.
const hist = { raw: { "pid": { outputs: {
    "30":   { gifs:    [{ filename: "segment_001_00001.mp4",  subfolder: "SB_svi",  type: "output" }] },
    "2326": { gifs:    [{ filename: "combined_001_00001.mp4", subfolder: "SB_svi",  type: "output" }] },
    "2319": { latents: [{ filename: "ComfyUI_00007_.latent",  subfolder: "latents", type: "output" }] },
} } } };

// ── _viewUrlForFile ──
eq(SB._viewUrlForFile({ filename: "a.mp4" }),
   "/view?filename=a.mp4&subfolder=&type=output", "view url with defaults");
eq(SB._viewUrlForFile({ filename: "x.latent", subfolder: "latents", type: "output" }),
   "/view?filename=x.latent&subfolder=latents&type=output", "view url with subfolder");
eq(SB._viewUrlForFile(null), null, "null entry -> null");
eq(SB._viewUrlForFile({}), null, "no filename -> null");

// ── _extractVideoUrlFromNode ── targets the requested node, not "any" video
eq(SB._extractVideoUrlFromNode(hist, "pid", "2326"),
   "/view?filename=combined_001_00001.mp4&subfolder=SB_svi&type=output",
   "combined clip from node 2326");
eq(SB._extractVideoUrlFromNode(hist, "pid", "30"),
   "/view?filename=segment_001_00001.mp4&subfolder=SB_svi&type=output",
   "own clip from node 30 (distinct from 2326)");
ok(SB._extractVideoUrlFromNode(hist, "pid", "2326") !== SB._extractVideoUrlFromNode(hist, "pid", "30"),
   "combined and own clip resolve to different URLs");
eq(SB._extractVideoUrlFromNode(hist, "pid", "9999"), null, "missing node -> null");
eq(SB._extractVideoUrlFromNode({ raw: {} }, "pid", "2326"), null, "missing promptId -> null");
eq(SB._extractVideoUrlFromNode(null, "pid", "2326"), null, "null histData -> null");

// numeric nodeId is coerced to string
eq(SB._extractVideoUrlFromNode(hist, "pid", 2326),
   "/view?filename=combined_001_00001.mp4&subfolder=SB_svi&type=output",
   "numeric node id works");

// images-key fallback (some VHS configs report videos under "images")
const histImgs = { raw: { "p": { outputs: { "2326": { images: [{ filename: "c.mp4", subfolder: "", type: "output" }] } } } } };
eq(SB._extractVideoUrlFromNode(histImgs, "p", "2326"),
   "/view?filename=c.mp4&subfolder=&type=output", "video via images-key fallback");

// a node with no video output -> null
const histNoVid = { raw: { "p": { outputs: { "2326": { text: ["nope"] } } } } };
eq(SB._extractVideoUrlFromNode(histNoVid, "p", "2326"), null, "node without video -> null");

// ── _extractLatentUrl ──
eq(SB._extractLatentUrl(hist, "pid"),
   "/view?filename=ComfyUI_00007_.latent&subfolder=latents&type=output",
   "latent url from node 2319 (default node id)");
eq(SB._extractLatentUrl(hist, "pid", "2319"),
   "/view?filename=ComfyUI_00007_.latent&subfolder=latents&type=output",
   "latent url from explicit node id");
eq(SB._extractLatentUrl({ raw: { "pid": { outputs: {} } } }, "pid"), null, "no latent node -> null");
eq(SB._extractLatentUrl(null, "pid"), null, "null histData -> null");

// latent fallback: a generic output key holding a .latent file
const histLatFallback = { raw: { "p": { outputs: { "2319": { result: [{ filename: "z_00001_.latent", subfolder: "latents", type: "output" }] } } } } };
eq(SB._extractLatentUrl(histLatFallback, "p"),
   "/view?filename=z_00001_.latent&subfolder=latents&type=output", "latent via generic-key fallback");

// ── _extractImageUrlFromNode ── (endframe SaveImage: 2324 seg0 / 2328 chain)
const histImg = { raw: { "pid": { outputs: {
    "2324": { images: [{ filename: "endframe_00001_.png", subfolder: "", type: "output" }] },
    "2328": { images: [{ filename: "endframe_00007_.png", subfolder: "", type: "output" }] },
} } } };
eq(SB._extractImageUrlFromNode(histImg, "pid", "2324"),
   "/view?filename=endframe_00001_.png&subfolder=&type=output", "endframe still from node 2324");
eq(SB._extractImageUrlFromNode(histImg, "pid", "2328"),
   "/view?filename=endframe_00007_.png&subfolder=&type=output", "endframe still from node 2328 (chain)");
eq(SB._extractImageUrlFromNode(histImg, "pid", 2324),
   "/view?filename=endframe_00001_.png&subfolder=&type=output", "numeric node id works");
eq(SB._extractImageUrlFromNode(histImg, "pid", "9999"), null, "missing node -> null");
eq(SB._extractImageUrlFromNode(null, "pid", "2324"), null, "null histData -> null");
// fallback: an image under a generic key with an image extension
const histImgFb = { raw: { "p": { outputs: { "2324": { result: [{ filename: "e.jpg", subfolder: "", type: "output" }] } } } } };
eq(SB._extractImageUrlFromNode(histImgFb, "p", "2324"),
   "/view?filename=e.jpg&subfolder=&type=output", "endframe via generic-key fallback");
// a node with no image output -> null
eq(SB._extractImageUrlFromNode({ raw: { "p": { outputs: { "2324": { text: ["nope"] } } } } }, "p", "2324"),
   null, "node without image -> null");

// ── report ──
console.log(`\nextractChainOutputs: ${passed} passed, ${failures.length} failed`);
failures.forEach((f) => console.log("  ✗ " + f));
process.exit(failures.length ? 1 : 0);
