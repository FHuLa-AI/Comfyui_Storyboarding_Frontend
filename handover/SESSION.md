# SESSION.md — read this FIRST, every session

You are continuing development of StoryBoard for Fredrik. This file tells you
how to pick up seamlessly. Read in this order:

1. **This file** — current state + how to work.
2. **GLOBAL_INSTRUCTIONS.md** — the working agreement. Non-negotiables:
   job tracking is priority #1 for EVERY feature; ask-don't-assume (verify
   before diagnosing — extract real graphs from image metadata, ask which
   image is which); plan/design sign-off before building; small verified
   increments; every change ships with passing tests.
3. **PLAN.md** — the roadmap. Work the top unchecked item unless Fredrik says
   otherwise. Items marked ❓ need his sign-off BEFORE code.
4. **LOG.md** — what's already done. Check it before building anything —
   repeating work or re-trying an approach that already failed wastes his
   time and patience.
5. **ARCHITECTURE.md** — how the system currently fits together.
   `01_FILE_INVENTORY.md` + `detail/*.md` for per-file depth.

## Where the last session ended (2026-07-06)

- The multi-character pipeline was rebuilt three times this session (AC
  reference-exact → layout-base + identity passes). Read
  `docs/multichar-architecture-2026-07-06.md` and LOG.md's 2026-07-06 entry
  BEFORE touching anything regional — several approaches are proven dead.
- Fredrik was mid-validation of the identity passes (masks "all over the
  place" — a mask-debug preview button was added to the shot composition tab
  for exactly this).
- **Next agreed work: PLAN M1-HAILMARY** — Qwen-edit character replacement
  (base image for style, Qwen edits swap in each character from reference +
  pose). Five open design points listed in PLAN.md — ASK Fredrik those first.

## Working rules that bite (learned this session — do not relearn)

- **Mount truncation**: bash reads of files edited THIS session are truncated/
  NUL-padded and don't heal. Edit with file tools only. Verify by mirroring
  the same edits into `/tmp/sbtest` (a sandbox copy of the repo) with python
  string-patches, then run tests there. Old files read fine.
- **Backend tests**: `backend\run_tests.bat [name]` (root `.venv` python).
  Frontend: `node frontend/tests/<name>.test.js`. Give Fredrik bare commands —
  no trailing annotations (they break his paste).
- **Versions**: bump `?v=` in index.html for every changed frontend file and
  tell Fredrik hard-refresh vs backend restart vs ComfyUI restart.
- **Stable IDs**: any async completion resolves shots via `SB.shotById` /
  `meta.shotId`, never a captured index.
- Fredrik communicates tersely and tests immediately with screenshots. Own
  mistakes in one line, no flattery, no over-apology. When he pushes back,
  he's usually right — stop patching and re-examine the design.

## How to update these files (do this EVERY session, end of session minimum)

- **LOG.md**: append a dated entry: what shipped (with file names), what was
  tried and REJECTED (with why — this prevents re-treading), open threads.
  Never rewrite old entries.
- **PLAN.md**: tick/adjust milestones; add new ones at the priority Fredrik
  gives; move abandoned ideas to a note in LOG.md, don't leave zombie items.
- **ARCHITECTURE.md**: update the sections your changes touched; keep it
  CURRENT-state only (history lives in LOG.md/docs).
- **SESSION.md** (this file): rewrite "Where the last session ended" and add
  any newly-learned working rule to the list above. Keep the rest stable.
- Also update the memory files (`storyboard-*` agent memories) for durable
  cross-project knowledge, and `docs/` for design analyses.
