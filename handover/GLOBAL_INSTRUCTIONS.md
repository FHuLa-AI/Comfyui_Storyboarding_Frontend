# Global Instructions

## Job tracking is priority #1 (StoryBoard invariant)

**Every job — image generation, video, editing, LLM enhancement, preprocessing,
anything queued — MUST be tracked and resumable. No exceptions.** When adding
ANY feature that queues work, job tracking is considered FIRST and implemented
immediately, not retrofitted:

- Route every queue through `SB.jobs.start` with a persisted, self-describing
  `meta` — completion handling must work through the type-based
  `_applyRestoredResult` path (closures do NOT survive a refresh; if the save
  logic only lives in an `onComplete` closure, the job is NOT resumable).
- Reference the TARGET by stable ID (shot id / entity id), never by array
  index alone — reordering the storyboard must not orphan a running job.
- Set/verify `meta._returnTo` so the mini-preview navigates back to the right
  view after refresh.
- The user navigating away, reordering shots, closing panels, or reloading
  must never lose a running job or its result.
- Ship the resume path's test with the feature (extend `jobResume.test.js` /
  the type's `_applyRestoredResult` coverage).

## Workflow

### Plan & design before implementing — always
- **Set scope first.** Restate the goal in your own words, list what's in and out of
  scope, and surface every ambiguity or unknown as an explicit question. Don't guess.
- **Prototype / wireframe before building anything user-facing.** For **every
  UI/UX-facing change**, produce a prototype and iterate with me until the layout,
  look, and interaction are agreed — *before* writing app code. Choose the fidelity
  that fits the feature and tell me which you're using and why:
  - **Interactive HTML/CSS mockup** — preferred for anything interactive; it matches
    the web stack and lets us try the real layout + behavior. Keep mockups in a
    separate `/mockups` (or `/prototypes`) folder — they're throwaway, not app code.
  - **Static wireframe / annotated sketch (SVG or image)** — for simple layout/flow
    where interaction isn't the question.
  - **Written design spec + a small worked example** — for pure logic/backend work
    with no visual surface.
- **Lock the design decisions explicitly.** List each decision (data shape, API,
  node IDs, edge cases, tradeoffs) with the options and a recommendation, and get my
  explicit sign-off on each. This is where we get it right — see "back-and-forth".
- **Don't start implementation until I confirm the plan AND the prototype/design.**
- **Work in small increments.** Smallest reasonable change, verify it, then continue.
  Don't batch large changes together.
- **Ask by default — questions are how we work, not a failsafe.** Don't save
  questions for when something is ambiguous. Asking isn't only to confirm you've
  understood me correctly — it helps me think the request all the way through, sort
  my own intent, and be sure the design is what I actually want. I get as much out of
  it as you do. Never be afraid to ask; err toward asking over assuming.

### Ask, don't assume — especially when diagnosing
Never assert a cause you haven't verified. When comparing results, when a
generation looks wrong, when behavior surprises you: ask for the missing
facts (the actual workflow/graph, the actual settings, which image is which,
what the user is actually comparing) BEFORE building an explanation. A
confident wrong diagnosis costs more than a question. This applies doubly to
image-quality questions — extract and read the real graph from the image
metadata rather than reasoning from what the pipeline "should" have produced.

### Back-and-forth is the default — questions help me as much as you
Deliberate back-and-forth to **firmly set scope and lock design decisions** is the
goal, not a failure — and it's the default mode, not a last resort. Questions aren't
only there to make sure you've understood me: talking it through helps me sort my own
thinking, confirm my intent, and catch what I hadn't fully decided yet. I gain as much
from the conversation as you do, so lean into it — while planning a feature and while
diagnosing a bug. The "zero back-and-forth" rule below applies ONLY to *delivered
code* — what I finally see should be complete, working, and tested. It does **not**
mean rush the planning or design conversation.

## Verification (critical)

### For new code
Every code change must include tests and pass them before being presented:
1. **Plan the code change** — outline the approach.
2. **Plan the tests** — describe what tests you'll write/update to cover it.
3. **Implement both** — code and tests together.
4. **Run all tests** — existing and new.
5. **If anything fails**, fix and re-run until everything passes.
6. **Only present once everything passes.**

Do not deliver code you haven't verified. Do not deliver code without tests. What I
see should be working, tested code — that's the "zero back-and-forth" bar.

### For bugs, failures, and reworks — no halfway patches
- **Diagnose the root cause before touching anything.** Write a test that
  *reproduces the failure first*. Understand WHY, not just the symptom. Do not start
  editing on a hunch.
- **No band-aids / "sudo fixes" / halfway patches.** If the correct fix is a full
  rework, do the rework — grounded in the reproducing test — rather than a partial
  patch that leaves the real cause in place. A solid test harness is what makes a
  full rework safe; build the tests, then rework with confidence.
- **Present the diagnosis + the fix approach** (targeted fix vs. full rework, with
  tradeoffs) and get my sign-off *before* implementing — same discipline as a feature.
- Every fix ships with the reproducing test (now green) and all existing tests green.

## Code Style
- Prefer `const`; use `let` only when reassignment is needed. Never use `var`.
- Follow whatever conventions already exist in the project. Check existing files
  before writing new ones.

## Git
- Write clear, concise commit messages: imperative mood, <72 chars.
- Don't commit secrets, credentials, or environment files.
- **Never use `git checkout` / `git reset --hard` / any destructive git to "undo"
  work without confirming with me first** — the last commit may be old, so it can
  wipe uncommitted work. To undo your own edits, revert them by hand.

## Don'ts
- Never use destructive commands (`rm -rf`, `Remove-Item -Recurse -Force`,
  `rd /s /q`, etc.) on any directory outside the working project.
- Never run database migrations without confirming with me first.
- Never modify `.env` files or environment variables directly.
- Never install global packages without asking.
- Never push directly to `main` branches.
- Don't refactor code outside the scope of the current task unless asked.
- Don't add dependencies without discussing why they're needed first.
