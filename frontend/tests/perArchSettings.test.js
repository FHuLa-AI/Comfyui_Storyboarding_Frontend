/**
 * Node test for per-arch generation settings helpers in state.js:
 *   SB._archSettingKey, SB.archSetting, SB.ARCH_SETTING_DEFAULTS/FIELDS
 * Run with:  node frontend/tests/perArchSettings.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

global.window = global;
global.document = {
    getElementById: () => null,
    createElement: () => ({ appendChild() {}, style: {}, classList: { add() {}, remove() {} } }),
};
window.SB = window.SB || {};

const SRC = path.join(__dirname, "..", "src");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }
load(path.join(SRC, "state.js"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (a === b) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

// ---- key + fields ----
eq(SB._archSettingKey("flux", "steps"), "arch_flux_steps", "key format");
eq(SB._archSettingKey("z-image", "checkpoint"), "arch_z-image_checkpoint", "key format with hyphen arch");
eq(SB.ARCH_SETTING_FIELDS.length, 7, "seven per-arch fields");

// ---- defaults via archSetting ----
eq(SB.archSetting({}, "flux", "steps"), 20, "flux default steps");
eq(SB.archSetting({}, "z-image", "steps"), 8, "z-image default steps");
eq(SB.archSetting({}, "z-image", "width"), 896, "z-image default width (1MP portrait base)");
eq(SB.archSetting({}, "illustrious", "height"), 1216, "illustrious default height (1MP portrait base)");
eq(SB.archSetting({}, "illustrious", "cfg"), 7, "illustrious default cfg (matches workflow Cfg Literal)");
eq(SB.archSetting({}, "illustrious", "sampler"), "dpmpp_2m", "illustrious default sampler");
eq(SB.archSetting({}, "flux", "cfg"), 3.5, "flux default cfg = FluxGuidance");
ok(SB.archSetting({}, "illustrious", "negative").length > 0, "illustrious has a default negative");
eq(SB.archSetting({}, "anima", "negative"), "", "anima default negative empty (matches baked workflow)");

// ---- saved values override defaults ----
eq(SB.archSetting({ "arch_flux_steps": 12 }, "flux", "steps"), 12, "saved value used");
eq(SB.archSetting({ "arch_illustrious_negative": "x, y" }, "illustrious", "negative"), "x, y", "saved negative used");
eq(SB.archSetting({ "arch_z-image_checkpoint": "zt.safetensors" }, "z-image", "checkpoint"), "zt.safetensors", "saved checkpoint used");

// ---- blank/empty falls back to default ----
eq(SB.archSetting({ "arch_flux_steps": "" }, "flux", "steps"), 20, "blank → default");
eq(SB.archSetting({ "arch_flux_steps": null }, "flux", "steps"), 20, "null → default");

// ---- unknown arch ----
eq(SB.archSetting({}, "nope", "steps"), undefined, "unknown arch → undefined");

// ---- draft dialect prompts ----
Object.keys(SB.ARCH_LABELS).forEach(function (arch) {
    ok(typeof SB.ARCH_DRAFT_PROMPTS[arch] === "string" && SB.ARCH_DRAFT_PROMPTS[arch].length > 20,
        "draft prompt defined for " + arch);
});
ok(/tag/i.test(SB.ARCH_DRAFT_PROMPTS.illustrious), "illustrious draft prompt mentions tags");
ok(/HYBRID/.test(SB.ARCH_DRAFT_PROMPTS.anima) && /tag/i.test(SB.ARCH_DRAFT_PROMPTS.anima) && /natural/i.test(SB.ARCH_DRAFT_PROMPTS.anima),
    "anima draft prompt is hybrid (tags + natural language)");
ok(/natural/i.test(SB.ARCH_DRAFT_PROMPTS.flux), "flux draft prompt mentions natural language");

// ---- every arch has every field defined ----
Object.keys(SB.ARCH_LABELS).forEach(function (arch) {
    SB.ARCH_SETTING_FIELDS.forEach(function (f) {
        ok(SB.ARCH_SETTING_DEFAULTS[arch] && (f in SB.ARCH_SETTING_DEFAULTS[arch]),
            "default for " + arch + "." + f + " exists");
    });
});

// ---- report ----
if (failures.length) {
    console.error(`FAIL — ${failures.length} assertion(s) failed, ${passed} passed:`);
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
} else {
    console.log(`PASS — perArchSettings: ${passed} assertions passed`);
}
