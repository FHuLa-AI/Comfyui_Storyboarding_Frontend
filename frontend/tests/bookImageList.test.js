/**
 * Node test for SB._bookImageList (entity-tools.js) — flattens a gallery book
 * into a deduped, ordered pick list (base → step 2 → step 3 → edits/views).
 * Run with:  node frontend/tests/bookImageList.test.js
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

const SRC = path.join(__dirname, "..", "src", "ui");
const indirectEval = eval;
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }
load(path.join(SRC, "character-views.js"));
load(path.join(SRC, "entity-tools.js"));

let passed = 0;
const failures = [];
function eq(a, b, msg) {
    if (a === b) passed++;
    else failures.push((msg || "") + ` (expected ${JSON.stringify(b)}, got ${JSON.stringify(a)})`);
}
function ok(cond, msg) { if (cond) passed++; else failures.push(msg || "assertion failed"); }

// ---- full book: base + steps + edits, with a duplicate URL ----
(function () {
    const book = {
        url: "base.png",
        steps: { "2": "s2.png", "3": ["s3.png"] },
        edits: [
            { url: "front.png", type: "face_front" },
            { url: "pose.png", type: "apose" },
            { url: "base.png", type: "instruct" },   // duplicate of base → dropped
        ],
    };
    const list = SB._bookImageList(book);
    eq(list.length, 5, "deduped to 5 images");
    eq(list[0].url, "base.png", "base first");
    eq(list[0].label, "Base", "base label");
    eq(list[1].url, "s2.png", "step 2 second");
    eq(list[1].label, "Step 2", "step 2 label");
    eq(list[2].url, "s3.png", "step 3 (array form) third");
    eq(list[2].label, "Step 3", "step 3 label");
    eq(list[3].url, "front.png", "first edit fourth");
    eq(list[3].label, "face_front", "edit keeps its editType as label");
    eq(list[4].url, "pose.png", "apose fifth");
    eq(list[4].label, "A-Pose", "apose label");
    // duplicate base from edits was dropped
    eq(list.filter(function (i) { return i.url === "base.png"; }).length, 1, "base appears once");
})();

// ---- sparse / empty books ----
(function () {
    eq(SB._bookImageList({ url: "only.png" }).length, 1, "base-only book → 1");
    eq(SB._bookImageList({}).length, 0, "empty book → 0");
    eq(SB._bookImageList(null).length, 0, "null → 0");
    const noBase = SB._bookImageList({ edits: [{ url: "e.png", type: "instruct" }] });
    eq(noBase.length, 1, "edits-only book still lists the edit");
    eq(noBase[0].label, "Edit", "instruct edit labelled Edit");
})();

// ---- report ----
if (failures.length) {
    console.error(`FAIL — ${failures.length} assertion(s) failed, ${passed} passed:`);
    failures.forEach((f) => console.error("  ✗ " + f));
    process.exit(1);
} else {
    console.log(`PASS — bookImageList: ${passed} assertions passed`);
}
