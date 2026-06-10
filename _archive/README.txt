Archived 2026-06-11 — legacy pre-modular stack, superseded and unreferenced.

These three files formed the original single-file app (~Dec 2025) and reference
each other, but nothing in the current app touches them:

  app.js               old monolithic frontend; called /api/defaults
  server.py            old backend exposing /api/defaults (+ /api/run)
  storyboard_server.py old backend variant (ran on port 9100)

Current stack instead:
  frontend/index.html -> frontend/src/*   (index.html does NOT load app.js)
  backend/main.py     -> backend/app/     (run_backend.sh/.bat call main.py)

Safe to delete permanently once you're confident you don't need them.
