# StoryBoard — Project Handover (fresh-rebuild reference)

**Purpose of this folder:** a self-contained handover so StoryBoard can be
understood and rebuilt in a fresh project WITHOUT any of the agent's session
memory. It documents the entire project — every file, every feature, every design
decision, and every unfinished/abandoned/planned thread.

**Status: IN PROGRESS (multi-session).** This is being built thoroughly over
multiple sessions per Fredrik's instruction (correctness over speed). See
`_PROGRESS.md` for exactly what is documented and what remains. Do NOT assume a
section is complete unless `_PROGRESS.md` marks it done.

## Documents in this folder

**Session continuity (read these first, in this order):**
- `SESSION.md` — how to continue seamlessly: current state, working rules,
  and instructions for updating every file here. READ FIRST.
- `PLAN.md` — the roadmap, milestone by milestone.
- `LOG.md` — everything completed each session + REJECTED approaches (append-only).
- `ARCHITECTURE.md` — the current architecture (living document).

**Full rebuild reference:**
- `00_START_HERE.md` — this file (index + how to use).
- `01_FILE_INVENTORY.md` — EVERY project file, path → purpose → state. The
  appendix. (The authoritative "every file" list.)
- `02_PROJECT_HANDOVER.md` — the main narrative: overview, tech stack,
  environment/deps, architecture & data flow, feature catalog with state, design
  decisions/conventions, the UNFINISHED/ABANDONED/NOT-STARTED section, known bugs,
  roadmap, and an index of the repo's own docs/memories.
- `GLOBAL_INSTRUCTIONS.md` — the working agreement for the fresh project: plan +
  prototype/wireframe + lock design decisions before any code, ask-by-default,
  no halfway patches (diagnose with a reproducing test, rework properly), and the
  verification/git/don'ts rules. **Set this as the new project's global/project
  instructions.**
- `_PROGRESS.md` — resume tracker: what's documented, what's TODO, per area.
- `detail/` — exhaustive per-file appendices referenced by `02_PROJECT_HANDOVER.md`:
  `backend_routes.md`, `backend_core.md`, `workflows.md`, `frontend_core.md`,
  `frontend_ui_generation.md`, `frontend_ui_video_workflows.md`, `frontend_tests.md`,
  `repo_docs_digest.md`.

## How to use for a fresh project

1. Set `GLOBAL_INSTRUCTIONS.md` as the new project's global/project instructions
   (the working agreement) before starting.
2. Read `02_PROJECT_HANDOVER.md` top to bottom for the mental model.
3. Use `01_FILE_INVENTORY.md` + `detail/*.md` to recreate each file (or copy it) with intent.
4. Work the "Environment & dependencies" section to install ComfyUI custom nodes
   + models + Ollama, and the run steps.
5. The "UNFINISHED / ABANDONED / NOT-STARTED" section is the backlog.

## Why this exists

The current project sits on a mount that serves truncated reads to the agent's
sandbox for large files, which has made iterative work unreliable. The plan is to
stand up a fresh project. This handover is the bridge.
