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
                    left:  { url: "L.png", kind: "refsheet" },
                    right: { url: "R.png" },                    // legacy: no kind → counts as refsheet
                    back:  { url: "B.png", kind: "charviews" }, // wrong kind → must be ignored
                },
            },
        },
    };
    const cells = SB._buildSheetCells(entity, "refsheet");

    assert(cells.length === SB._refSheetViews.length, "one cell per ref view def (" + cells.length + ")");
    const front = cell(cells, "front");
    assert(!!front && front.isFront === true, "front cell flagged isFront");
    assert(front.url === "apose.png", "front cell url = active sheet source");
    assert(front.generatable === false, "front cell is not generatable (source/base)");
    assert(cell(cells, "left").url === "L.png", "left cell picks up stored refsheet view");
    assert(cell(cells, "left").generatable === true, "left cell is generatable");
    assert(cell(cells, "right").url === "R.png", "legacy view without kind counts as refsheet");
    assert(cell(cells, "back").url === null, "view stored under wrong kind is ignored (back empty)");
    assert(cell(cells, "above").url === null, "ungenerated cell has null url");
    assert(cells.every((c) => !c.isSource), "refsheet has no source cell");
}

// ===========================================================================
console.log("refsheet with no sheet + no A-Pose:");
{
    const cells = SB._buildSheetCells({ id: "c2", _sheets: { refsheet: null } }, "refsheet");
    const front = cell(cells, "front");
    assert(front.url === null && front.isFront === true, "front cell empty but still isFront when no sheet/A-Pose");
}

// ===========================================================================
console.log("refsheet source falls back to A-Pose when sheet has no source:");
{
    const entity = { id: "c2b", _apose: "apose.png", _sheets: { refsheet: { source: null, views: {} } } };
    const front = cell(SB._buildSheetCells(entity, "refsheet"), "front");
    assert(front.url === "apose.png", "front falls back to active A-Pose when sheet.source is null");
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
                    face_side:  { url: "FS.png", kind: "refsheet" }, // wrong kind → ignored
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
    assert(cell(cells, "face_front").url === "FF.png", "face_front picks up stored charviews view");
    assert(cell(cells, "face_front").generatable === true, "face_front is generatable");
    assert(cell(cells, "face_side").url === null, "charviews ignores a view stored under the wrong kind");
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
