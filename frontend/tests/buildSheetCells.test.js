/**
 * Node test for SB._buildSheetCells (pure cell-model builder for the inline
 * Ref / Views per-cell panel). No test framework — run with `node`:
 *
 *   node frontend/tests/buildSheetCells.test.js
 *
 * Views/source now live on the ACTIVE sheet object (media.refSheets[idx] /
 * media.charViewsSheets[idx]); _buildSheetCells reads them via SB._activeSheet.
 * We load the real source files for the def lists + _sheetSpec + _buildSheetCells
 * and stub the two runtime helpers the pure path touches (_activeSheet,
 * _activeAPoseUrl) so the test stays a focused unit test of the cell model.
 *
 * Current contract (merged sheet):
 *  - refsheet defs = a dedicated "apose" cell (isApose, its own generation
 *    path, never camera-redoable) + SB._refSheetViews + SB._charViewDefs
 *    (the multiview angles appear in Ref Sheet and Multiview alike).
 *  - A view cell shows any stored url for its def key REGARDLESS of which
 *    view generated it (no per-kind filtering).
 *  - charviews = SB._charViewDefs + a read-only "_source" reference cell
 *    spliced into the bottom-left slot (index 2).
 */
"use strict";
const fs = require("fs");
const path = require("path");

// ---- minimal browser globals so the source files load under node ----
global.window = global;
global.document = {
    getElementById: () => null,
    createElement: () => ({ appendChild() {}, style: {}, classList: { add() {}, remove() {} } }),
};
window.SB = window.SB || {};

const SRC = path.join(__dirname, "..", "src", "ui");
const indirectEval = eval; // indirect eval → runs in global scope
function load(file) { indirectEval(fs.readFileSync(file, "utf8")); }

load(path.join(SRC, "character-views.js")); // defines SB._charViewDefs
load(path.join(SRC, "entity-tools.js"));    // defines _sheetSpec, _refSheetViews, _buildSheetCells

// Stub the runtime helpers _buildSheetCells / _sheetSpec depend on. A fixture
// entity carries `_sheets[kind]` = the active sheet ({ source, views }) | null.
SB._activeSheet = function (e, kind) { return (e && e._sheets && e._sheets[kind]) || null; };
SB._activeAPoseUrl = function (e) { return (e && e._apose) || null; };

// ---- tiny assert harness ----
let failures = 0;
function assert(cond, msg) {
    if (cond) { console.log("  ok  - " + msg); }
    else { failures++; console.error("  FAIL - " + msg); }
}
function cell(cells, key) { return cells.find((c) => c.key === key); }

// ===========================================================================
console.log("refsheet (active sheet with views):");
{
    const entity = {
        id: "c1",
        _apose: "apose.png",
        _sheets: {
            refsheet: {
                source: "apose.png",
                views: {
                    left:       { url: "L.png", kind: "refsheet" },
                    right:      { url: "R.png" },                    // legacy: no kind → still shown
                    back:       { url: "B.png", kind: "charviews" }, // merged sheet: shown regardless of kind
                    full_body:  { url: "FB.png", kind: "charviews", urlNoBg: "FB-nobg.png" },
                },
            },
        },
    };
    const cells = SB._buildSheetCells(entity, "refsheet");

    const expected = 1 + SB._refSheetViews.length + SB._charViewDefs.length;
    assert(cells.length === expected, "apose cell + ref views + multiview angles (" + cells.length + "/" + expected + ")");

    const ap = cell(cells, "apose");
    assert(!!ap && ap.isApose === true, "dedicated apose cell flagged isApose");
    assert(cells[0] === ap, "apose cell sits first (def position)");
    assert(ap.url === "apose.png", "apose cell url = active A-Pose");
    assert(ap.generatable === true, "apose cell is generatable (its own path)");
    assert(cells.every((c) => !c.isFront && !c.isSource), "refsheet has no isFront/isSource cells");

    const front = cell(cells, "front");
    assert(!!front && front.generatable === true, "front is a regular generatable view cell");
    assert(front.url === null, "front is empty until generated (no source fallback)");
    assert(cell(cells, "left").url === "L.png", "left cell picks up stored view");
    assert(cell(cells, "left").generatable === true, "left cell is generatable");
    assert(cell(cells, "right").url === "R.png", "legacy view without kind is shown");
    assert(cell(cells, "back").url === "B.png", "merged sheet: view stored under other kind is shown");
    assert(cell(cells, "above").url === null, "ungenerated cell has null url");
    assert(!!cell(cells, "face_front") && cell(cells, "face_front").generatable === true,
        "multiview angle (face_front) present + generatable in refsheet");
    assert(cell(cells, "full_body").url === "FB.png", "multiview angle picks up stored view");
    assert(cell(cells, "full_body").urlNoBg === "FB-nobg.png", "cell carries urlNoBg variant");
}

// ===========================================================================
console.log("refsheet with no sheet + no A-Pose:");
{
    const cells = SB._buildSheetCells({ id: "c2", _sheets: { refsheet: null } }, "refsheet");
    const ap = cell(cells, "apose");
    assert(ap.url === null && ap.isApose === true, "apose cell empty but still isApose when no A-Pose");
    assert(cell(cells, "front").url === null, "view cells empty with no sheet");
}

// ===========================================================================
console.log("refsheet spec.source (shared multiview source, A-Pose fallback):");
{
    const spec = SB._sheetSpec("refsheet");
    const withCv = { id: "c2b", _apose: "apose.png", _sheets: { charviews: { source: "cv-src.png", views: {} } } };
    assert(spec.source(withCv) === "cv-src.png", "source prefers the selected multiview sheet's source");
    const noCv = { id: "c2c", _apose: "apose.png", _sheets: {} };
    assert(spec.source(noCv) === "apose.png", "source falls back to the active A-Pose");
    assert(spec.redoable("apose") === false, "apose is not camera-redoable (own generation path)");
    assert(spec.redoable("left") === true, "ref views are redoable");
}

// ===========================================================================
console.log("charviews (active sheet):");
{
    const entity = {
        id: "c3",
        _sheets: {
            charviews: {
                source: "src.png",
                views: {
                    face_front: { url: "FF.png", kind: "charviews" },
                    face_side:  { url: "FS.png", kind: "refsheet" }, // merged sheet: shown regardless of kind
                },
            },
        },
    };
    const cells = SB._buildSheetCells(entity, "charviews");

    assert(cells.length === SB._charViewDefs.length + 1, "one cell per view def plus a source cell (" + cells.length + ")");
    const src = cell(cells, "_source");
    assert(!!src && src.isSource === true, "source cell flagged isSource");
    assert(src.url === "src.png", "source cell url = active sheet source");
    assert(src.generatable === false, "source cell is not generatable");
    assert(cells[2].key === "_source", "source/reference cell sits in the bottom-left slot (index 2)");
    assert(cells[3].key === "full_body", "full body follows the reference (bottom-right)");
    assert(cell(cells, "face_front").url === "FF.png", "face_front picks up stored view");
    assert(cell(cells, "face_front").generatable === true, "face_front is generatable");
    assert(cell(cells, "face_side").url === "FS.png", "merged sheet: view stored under other kind is shown");
}

// ===========================================================================
console.log("charviews without source:");
{
    const cells = SB._buildSheetCells({ id: "c4", _sheets: { charviews: { source: null, views: {} } } }, "charviews");
    assert(cell(cells, "_source").url === null, "source cell url null when no reference chosen");
}

console.log("");
if (failures) { console.error(failures + " assertion(s) failed"); process.exit(1); }
console.log("All assertions passed.");
