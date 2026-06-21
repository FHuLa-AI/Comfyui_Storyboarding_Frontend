/**
 * Node test for the WAN single-shot video helpers in shot-video.js:
 *   SB._snapWanFrames     — snaps a frame count to a valid 4n+1 value.
 *   SB._buildWanSingleBody — pure builder for the /api/video/wan-svi-chain
 *                            single-shot request body (wan_svi_segment).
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

// ───────────── _buildWanSingleBody ─────────────
const vs = {
    wanSeed: -1, wanHighNoiseUnet: "", wanLowNoiseUnet: "",
    wanFrameRate: 16, wanCrf: 19,
};
const dims = { width: 1280, height: 720 };
const wildcard = {
    path: "Styles/noir/Full/side/ada",
    mapping: "ada:a detective",
    loraHigh: "ada:ada_high.safetensors@1.0",
    loraLow: "ada:ada_low.safetensors@1.0",
};
const body = SB._buildWanSingleBody("/view?filename=img.png", "a cat walking", 81, dims, vs, wildcard);
eq(body.shot_image_urls, ["/view?filename=img.png"], "single image url");
eq(body.segment_prompts, ["a cat walking"], "single prompt");
eq(body.single_shot_mode, "first_frame", "single_shot_mode is first_frame");
eq(body.segment_index, 0, "segment_index 0");
eq(body.length, 81, "length defaults/uses 81");
eq(body.width, 1280, "width from dims");
eq(body.height, 720, "height from dims (1280x720 cap)");
eq(body.frame_rate, 16, "frame_rate pulled from settings");
ok(!("megapixels" in body), "megapixels no longer sent (resolution is explicit)");

// Wildcard inputs threaded into the body
eq(body.wildcard_path, "Styles/noir/Full/side/ada", "wildcard_path passed through");
eq(body.wildcard_mapping, "ada:a detective", "wildcard_mapping passed through");
eq(body.lora_mapping_high, "ada:ada_high.safetensors@1.0", "high lora mapping passed through");
eq(body.lora_mapping_low, "ada:ada_low.safetensors@1.0", "low lora mapping passed through");

// Missing wildcard → empty strings (never undefined)
const bodyNoWc = SB._buildWanSingleBody("/v", "p", 81, dims, vs);
eq(bodyNoWc.wildcard_path, "", "wildcard_path defaults to empty");
eq(bodyNoWc.lora_mapping_high, "", "high lora mapping defaults to empty");

// Default 81 when frames invalid/empty
eq(SB._buildWanSingleBody("/v", "p", 0, dims, vs).length, 81, "invalid frames -> 81 default");
eq(SB._buildWanSingleBody("/v", "p", 80, dims, vs).length, 81, "80 frames -> snapped 81");

// UNET keys only present when configured
ok(!("high_noise_unet" in body), "no high_noise_unet key when unset");
ok(!("low_noise_unet" in body), "no low_noise_unet key when unset");
const body2 = SB._buildWanSingleBody("/v", "p", 81, dims,
    Object.assign({}, vs, { wanHighNoiseUnet: "H.safetensors", wanLowNoiseUnet: "L.safetensors" }), wildcard);
eq(body2.high_noise_unet, "H.safetensors", "high_noise_unet included when set");
eq(body2.low_noise_unet, "L.safetensors", "low_noise_unet included when set");

// ───────────── _buildVideoPrompt (desc2 base prompt) ─────────────
const shot = { styleId: "s1", characterId: "c1", actionId: "a1", locationId: "l1" };
eq(SB._buildVideoPrompt(shot),
   "high-contrast noir lighting, a determined detective, walking slowly forward, a rain-soaked alley",
   "base prompt joins entity desc2 values in style,character,action,location order");

// ───────────── report ─────────────
console.log(`\nshotWanVideo: ${passed} passed, ${failures.length} failed`);
failures.forEach((f) => console.log("  ✗ " + f));
process.exit(failures.length ? 1 : 0);
