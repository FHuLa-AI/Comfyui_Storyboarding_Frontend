# Handoff: SB Studio — Storyboard & Gallery Redesign

## Overview
A redesign of the storyboard / shot management interface ("SB Studio") covering:
- The **storyboard board** (polaroid-style shot cards, drag-to-reorder, multi-select, "WAN SVI Chain")
- The **shot detail overlay** with inline tool panels (Generate, Edit, Video, Details, Dialogue, Delete)
- The **radial action menu** (6-slice pie launched from a shot)
- The **library panels** (Characters, Styles, Locations, Poses) with an entity detail overlay
- A-Pose / Reference Sheet / Training mode panels inside the entity detail
- The **WAN SVI chain** drawer (chained video generation across selected shots)
- The **bottom dock** navigation, top bar, settings panel, toast, and Tweaks panel

## About the Design Files
The three files in this bundle (`Storyboard Redesign.html`, `sb-drawers.jsx`, `sb-overlays.jsx`) are **design references created in HTML+React** — a working prototype showing the intended look, layout, and interaction model. They are **not production code to ship as-is**. The task is to recreate these designs in the existing `frontend/` codebase (vanilla JS modules under `frontend/src/ui/`) using its established patterns.

## Fidelity
**High-fidelity.** Pixel-perfect mockups with final colors, typography, spacing, radii, shadows, and motion. Treat the values in the prototype's `:root` token block and the per-component CSS as authoritative. Recreate the UI in the existing vanilla-JS module structure — do **not** introduce React.

## Mapping to existing codebase
The redesign maps cleanly onto modules already present under `frontend/src/ui/`:

| Redesign surface | Target module |
|---|---|
| Board, polaroid cards, scene headers, drag-reorder, select mode, chain bar | `storyboard-panels.js` |
| Shot detail overlay + inline tool sidebar | `shot-detail.js` |
| Generate drawer / inline Generate panel | `shot-generate.js`, `quick-gen.js` |
| Edit drawer / inline Edit panel (Inpaint / Outpaint / Style) | `shot-edit.js` |
| Video drawer / inline Video panel | `shot-video.js` |
| WAN SVI Chain drawer | `shot-wan-svi.js` |
| Quick convert | `shot-quick-convert.js` |
| Library grids (Characters / Styles / Locations / Poses) | `panels.js`, `entity-panels.js` |
| Entity detail overlay (gallery, editor, A-Pose, Ref Sheet, Training) | `entity-panels.js`, `entity-tools.js`, `gallery.js`, `image-detail.js`, `training-tools.js` |
| Settings panel | `settings.js` |
| Icon set | `icons.js` |
| DOM helpers | `dom.js`, `forms.js` |
| Top bar / dock / app shell | `main.js`, `index.html`, `styles.css` |

The redesign keeps the same conceptual entities as your existing app (shots, characters, styles, locations, poses, scenes, LoRAs, video segments). Wire to the same `api.js`, `state.js`, `storage.js`, `jobs.js`, `comfy-ws.js`, `config.js`, `assets.js`, `mappings.js` you already have — only the UI layer changes.

## Design tokens

All tokens are defined in `:root` at the top of `Storyboard Redesign.html`. Move them into `frontend/styles.css`.

### Colors (warm-paper craft palette)
```css
--bg:     #f4efe8;   /* app background — warm off-white */
--surf:   #fffcf7;   /* card / chrome surface */
--surf2:  #ede7dc;   /* recessed surface, chip bg */
--surf3:  #dfd8cc;   /* hover surface */
--border: rgba(90,65,40,.11);
--text:   #2c1f0e;
--muted:  rgba(44,31,14,.4);

/* Accent hues — all OKLCH, shared chroma 0.13, varying hue */
--yellow: oklch(72% .13 78);    /* primary action, brand, Generate */
--red:    oklch(60% .15 18);    /* destructive, offline */
--green:  oklch(56% .13 148);   /* success, Details, connected */
--blue:   oklch(56% .13 240);   /* select / chain / Video */
--purple: oklch(56% .13 295);   /* Dialogue, character chip */
--orange: oklch(63% .13 52);    /* Edit */
```

### Typography
- **Heading font** (`--font-h`): `'Fredoka One', cursive` — used for titles, labels, brand, shot labels, drawer titles. One weight only.
- **Body font** (`--font-b`): `'Nunito', sans-serif` — weights used: 400, 600, 700, 800, 900. Most UI chrome is 700–900.
- Body text 12–14px, labels 10–12px uppercase with `letter-spacing: .07em–.12em`, drawer titles ~1.3rem, panel titles ~1.7rem.
- Both loaded from Google Fonts.

### Radii & shadows
```css
--r:    18px;       /* drawers, library cards, settings groups */
--r-sm: 12px;       /* small inputs, entity cards, tabs */
3px                 /* polaroid corners — sharp, paper-like */
99px                /* pills, chips, dots, FAB, dock */
--shadow: 0 4px 20px rgba(80,50,20,.1);
```
Polaroid cards use a 2-layer shadow: `0 3px 12px rgba(80,50,20,.18), 0 1px 3px rgba(80,50,20,.1)`. On hover, `0 12px 32px rgba(80,50,20,.28)`.

### Motion
- Entry easing: `cubic-bezier(.34, 1.56, .64, 1)` (slight overshoot — the "craft" feel).
- Card hover: `scale(1.07)` + un-rotate to 0deg.
- Cards animate in with `cardIn` keyframe, staggered by `idx * 45ms`.
- Radial slices animate in with `slicePop`, staggered by `i * 35ms`.
- Drawer slides up with `drawerUp` keyframe (380ms).
- Toast slides up from bottom (280ms).
- All transitions 120–220ms.

## Layout — App shell

```
┌─────────────────────────────────────────────┐
│ Topbar    SB Studio    [● Offline] [⚙]      │  44px, --surf
├─────────────────────────────────────────────┤
│ ProjectBar  My Storyboard  [5 shots] …pills │  40px, --surf
├─────────────────────────────────────────────┤
│                                             │
│   Board (flex-wrap, gap: 1rem)              │  flex:1, scrolls
│                                             │
├─────────────────────────────────────────────┤
│            ┌─ Dock (pill) ─┐                │  --bg
└─────────────────────────────────────────────┘
```
- `body, #root` are `height:100%; overflow:hidden`. Only the active panel scrolls.
- Top bar + project bar + dock are fixed-height; the middle region is the only flex:1 scroll surface.

## Screens / Views

### 1. Storyboard Board (`feature === 'storyboard'`)

**Purpose**: Primary working surface. User sees all shots grouped by scene, reorders by drag, opens a shot, multi-selects to chain.

**Layout**:
- Project bar: project name (Fredoka One, 1.1rem), shot count badge (pill, surf2), right-aligned pill buttons: `Select toggle`, `Export`, `Clear`.
- Board: `display:flex; flex-wrap:wrap; gap:1rem; padding:1.2rem 1.4rem; align-content:flex-start`.
- Scene headers: full-width row, uppercase 10px label centered between two 1px divider lines.
- Cards: each is a polaroid (see below). Each card has a `transform: rotate(...)` from a 10-entry array `[-2.4, 1.7, -1.1, 2.0, -0.7, 1.4, -1.8, 0.8, -2.1, 1.3]` indexed by position — gives the "scattered photos" feel. On hover the rotation goes to 0deg (un-twist).
- "Add" card at the end: dashed border, 164×185, plus icon that rotates 90° on hover.

**Polaroid card** (164px wide, ~185px tall, `#fffdf8` background, 3px radius):
- Image area: 8px outer margin, 126px tall, 1px radius, holds either a CSS gradient (representing the generated image) or a striped placeholder (45° repeating 9px stripes in `#ddd3c5` / `#e9e1d4`) with a centered image icon at 18% opacity.
- Hover on image: dark overlay (rgba(0,0,0,.2)) with a centered `⊕` glyph — signals "click for action wheel".
- Body: 7px 8px 12px, text centered. Shot label (Fredoka One, .82rem), then chips row.
- Chips: 4 colors keyed to chip type — `chip--sty` (purple bg), `chip--chr` (blue bg), `chip--pos` (green bg), `chip--loc` (yellow bg). All `font-size: .57rem; font-weight: 800; padding: 1px 5px; border-radius: 99px`.
- Dialogue (if present): 8px side margin, recessed slate (`rgba(44,31,14,.05)`), italic .6rem, left-aligned, format: `"Speaker: dialogue text…"` truncated at 48 chars.
- Delete X (top-right): red circle, 20px, only visible on hover (opacity 0 → 1).
- Drag handles: `draggable={true}` when not in select mode; drop indicator is a 4px blue shadow on the left or right edge depending on cursor X relative to card center.

**Select mode**:
- Toggling the `Select` pill in the project bar enables select mode (pill turns blue, board gets `.select-mode` class).
- Cards show a circle in their top-left on hover; click toggles selection.
- Selected card: 3px blue outline (3px offset), blue circle with a check icon top-left.
- When ≥2 shots selected, a floating "chain bar" appears just above the dock: `[N] shots selected   [🔗 WAN SVI Chain]   [Clear]`.

### 2. Radial menu (legacy entry — still supported but mostly superseded by overlay)

**Trigger**: click on a card's image area when not in select mode (current code also opens the detail overlay; the radial is reusable).

**Layout**: 280×280 SVG centered on the click point. 6 slices in a donut (inner r=46, outer r=114). Slice angles in degrees from -88 to 272 in 60° steps, with 4° gaps. Center has a small "X" cancel disc.

| Slice | Icon | Color | Action |
|---|---|---|---|
| Generate | `sparkle` | yellow `rgba(190,150,40,.82)` | open Generate drawer |
| Video | `video` | blue `rgba(50,100,190,.82)` | open Video drawer |
| Details | `search` | green `rgba(50,150,90,.82)` | open Details drawer |
| Delete | `trash` | red `rgba(190,60,40,.82)` | open Delete drawer |
| Dialogue | `bubble` | purple `rgba(120,60,190,.82)` | open Dialogue drawer |
| Edit | `pencil` | orange `rgba(190,100,30,.82)` | open Edit drawer |

Each slice has the icon centered in its band and the action label drawn outside the outer radius. Slices animate in via `slicePop` keyframe with 35ms stagger. Hover brightens with `filter: brightness(1.18) saturate(1.2)`.

### 3. Shot Detail Overlay

**Trigger**: click a card's body (not select mode).

**Layout**: full-screen `position:fixed; inset:0` with `rgba(244,239,232,.97)` backdrop and `backdrop-filter: blur(16px)`.
- Header (60px): `[← back] [Shot 01]   Scene: classroom_day               [‹] 1 / 5 [›]`
- Body: two columns
  - **Left (flex:1.8)**: image panel on `--surf2`, centered 3:4 image (max 460px wide, 14px radius, large shadow). Bottom-right hint: "Click for action wheel".
  - **Right (260px)**: tools panel on `--surf`, left border. Contains:
    - Chips (style/character/pose/location).
    - Dialogue card (if any) with purple "expression" chip prefix.
    - Divider.
    - 6 tool buttons (vertical list): Generate / Edit / Video / Dialogue / Details / Delete — each is a colored row matching the radial slice color, with emoji-sized icon on the left.
- When the user clicks a tool button, the right column transforms in place into an **inline tool panel** (see `sb-overlays.jsx`). The image panel keeps showing the shot. A back button at the top of the inline panel returns to the tool list.

**Inline tool panels** (each is the same width — 260px — and stays inside the overlay sidebar):
- **Generate**: 2×2 entity chip grid (Style/Char/Loc/Pose), Seed/Steps/CFG inputs, primary "Generate" button pinned to bottom.
- **Edit**: 3-tab segmented control (Inpaint / Outpaint / Style), then a hint card showing the mode-specific affordance, then orange "Apply" button.
- **Video**: angle/camera-move pills, slider rows (Duration, Strength), blue "Generate Video" button.
- **Dialogue**: speaker name input (Fredoka One), expression grid (8 square buttons with text labels — no emoji), textarea, purple "Save" button.
- **Details**: read-only metadata + prompt block in monospace.

### 4. Tool Drawers (alternative entry, from radial menu on board)

Bottom-sheet drawers (`position:fixed; bottom:72px; width:min(700px,96vw); centered`). Each has:
- Handle bar (36×4px pill), header (title + close X), body, footer with action buttons.
- Animation: slides up + slight scale (`drawerUp`).
- Backdrop: `rgba(44,31,14,.22)` + 2px blur.

Drawer contents — same controls as inline panels but wider (4-column entity grid for Generate, full-width angle grid for Video, two-frame "First / Last" preview for Video with sliders below, etc.). See `sb-drawers.jsx` for exact markup.

### 5. WAN SVI Chain Drawer

**Trigger**: ≥2 shots selected + click "WAN SVI Chain" in the chain bar.

**Layout**: wider drawer (`max-height: 80vh`, scrollable body). For each *pair* of consecutive selected shots, render a "segment" row:
- 80px thumbnail of shot A → arrow → 80px thumbnail of shot B.
- "Segment N" label in blue.
- Full-width prompt textarea for the inter-shot motion.
- Collapsible Settings (steps, CFG, frames).
- Final action: "Queue [N] segments" blue button.

### 6. Library Panels (`feature` ∈ `characters | styles | locations | actions`)

**Purpose**: browse and create entities.

**Layout**:
- Title row (Fredoka One, 1.7rem, with icon).
- Subtitle (.8rem, muted).
- Grid: `grid-template-columns: repeat(auto-fill, minmax(105px, 1fr)); gap: .6rem`.
- Entity cards: surf bg, 18px radius, 1.5px border, 76px tall thumb area with type icon centered, label below (Fredoka One, .75rem). Hover: `scale(1.07) translateY(-3px)`, yellow border, lift shadow.
- "New" card: dashed border, plus icon.

### 7. Entity Detail Overlay

**Trigger**: click an entity card.

**Layout**: full-screen overlay, two columns.
- **Left (flex:1.6)** — gallery panel on `--surf2`:
  - Mode tabs (pills): `Gallery / A-Pose / Reference Sheet / Training`.
  - Gallery mode: 105px-min grid of 3:4 thumbnails, each with a step badge (top-right, "S3"), edit count badge (bottom-left, orange), video count badge (bottom-right, blue). Click → image detail view.
  - A-Pose mode: source thumbnail → arrow → result thumbnail, with a Generate button.
  - Reference Sheet mode: 3-column grid of 3:4 cells labeled FRONT / SIDE / BACK / 3/4 etc. Filled cells have a green-tinted border.
  - Training mode: selectable grid of 70px-min thumbnails with a blue check overlay when selected, plus action buttons (Start Training / Cancel).
- **Right (268px)** — editor panel on `--surf`:
  - Name input (mono font for IDs).
  - Description textarea.
  - LoRA list: 3-column grid header [NAME | WEIGHT | ×], each row is a small mono input + weight number + red delete circle.
  - "+ Add LoRA" pill button (green tint).

**Image detail sub-view** (replaces gallery when a thumb is clicked):
- Back pill.
- Large 3:4 image with step badge.
- Step pills row (Sketch, Lineart, Color, Final) — checked or missing state.
- "Refine →" pill (green tint).
- Variants/related thumbs row at bottom.

### 8. Bottom Dock

Pill-shaped container, centered, hugs the bottom of the viewport. Items: Story / Chars / Styles / Locs / Poses / Config. Config has a separator before it. Active item: yellow tint background, yellow text. Each button is an icon + .62rem uppercase label stacked.

### 9. Top bar

- Brand: "SB Studio" in Fredoka One yellow, 1.3rem.
- Right: connection status pill (`Connected` green dot / `Offline` red dot — click to toggle), settings gear button (36×36 surf2 with 10px radius).

### 10. Settings

Max-width 480px column of grouped cards:
- **Connection** — ComfyUI URL, API Base URL.
- **Image Generation** — Checkpoint, Resolution.
- **Video** — Video Model, Frame Rate.

Each group is `--surf` with 18px radius and 1px border. Inputs are `--surf2` with 10px radius and 1.5px border that turns yellow on focus.

### 11. Toast

Slate pill near bottom-center (84px above bottom), .78rem 700 weight. Animation `toastIn` (280ms slide+fade). Auto-dismiss at 2400ms.

### 12. Tweaks panel

Floating panel above a 40px FAB in the bottom-right. Only meaningful tweak in the prototype is `animLevel: subtle | normal | bouncy`. Uses the host `__edit_mode_*` postMessage protocol — likely safe to drop in the production app or rebuild as a debug-only overlay.

## Icon system

All icons are inline SVG strokes (no icon font), defined in `IC` (see lines ~470–510 of the main HTML). They share:
- `viewBox="0 0 20 20"`, `stroke="currentColor"`, `strokeWidth="1.4"` (or 1.5–1.6 for emphasis), `strokeLinecap="round"`, `strokeLinejoin="round"`, `fill="none"`.
- Slightly hand-drawn feel — the brush, pencil, and pose icons are intentionally a bit loose.

Names available: `film, person, palette, pin, bolt, gear, sparkle, search, trash, bubble, pencil, wand, brush, camera, video, link, export, select, check, wifi, noWifi, plus, close, back, prev, next, image, rocket, speaker, frame, layers, book, pose, mortar, copy`.

Port these into `frontend/src/ui/icons.js`. Render via a single `Icon(name, size)` helper that wraps the SVG in an inline-flex span and forwards `width`/`height`.

## Interactions & behavior

- **Card click → overlay**, **image click → radial** (in the prototype both currently open the overlay; wire image clicks to radial if you prefer).
- **Drag-reorder**: HTML5 drag-and-drop. Compute drop side from `clientX vs rect.left + width/2`. Drop indicator is a 4px blue side-shadow.
- **Select mode**: toggle clears `selectedIds` on exit. Selecting ≥2 shows the chain bar.
- **Chain bar**: appears with `chainBarIn` keyframe (300ms overshoot). Opens WAN SVI drawer; closing it clears selection.
- **Drawer / overlay close**: backdrop click, X button, or Esc (recommended addition — prototype only handles backdrop and X).
- **Toast**: any state-changing action that doesn't open a follow-up surface shows a toast: "Shot added!", "Shot removed", "Generating Shot 01…", etc.
- **Tab persistence**: active feature persisted to `localStorage.sb_feat`.
- **Animation level tweak**: should scale `cubic-bezier` overshoot — `subtle` = ease, `normal` = current (.34, 1.56), `bouncy` = stronger (.34, 1.8).

## State to wire

Existing modules already carry this state — recreate the UI bindings, don't reinvent:
- `shots[]` — id, label, scene, style, character, location, pose, dialogue, speaker, expression, hasImage, image refs.
- `selectedIds: Set` — for chain mode.
- `feature: 'storyboard' | 'characters' | 'styles' | 'locations' | 'actions' | 'settings'`.
- `shotDetail`, `entityDetail`, `radial {x, y, shot}`, `drawer {type, shot}`, `wanOpen`, `newShotOpen`, `toast`, `connected`, `showTweaks`, `tweaks`.

## What to lift verbatim

- **All CSS in `:root` and the component styles in `Storyboard Redesign.html`** — copy into `styles.css`, keep selectors stable.
- **All icon SVG paths** — copy into `icons.js`.
- **Radial-menu geometry** (`slicePath`, `midPoint`, `SLICES` array) — copy into the radial module.
- **Card rotation array** `[-2.4, 1.7, -1.1, 2.0, -0.7, 1.4, -1.8, 0.8, -2.1, 1.3]` — keep exact.
- **Demo data shapes** in the prototype (DEMO_SHOTS, LIBRARY) — match your real entity shapes to these field names where possible.

## What NOT to lift

- React, ReactDOM, Babel script tags — your codebase is vanilla JS.
- The Tweaks `__edit_mode_*` postMessage protocol — drop unless you want a debug panel.
- `localStorage.sb_feat` — use your existing tab persistence if any.

## Assets

No bitmap assets in the design. The "image" content is rendered with CSS gradients (placeholders) or striped SVG-like backgrounds. Real shot thumbnails come from your existing image pipeline (ComfyUI).

Fonts: Google Fonts — `Fredoka One` (400) and `Nunito` (400/600/700/800/900). Either keep the Google Fonts `<link>` or self-host.

## Files in this bundle

- `Storyboard Redesign.html` — full prototype (shell, board, radial, drawers, library, settings, tweaks, toast). Tokens + most CSS live here.
- `sb-drawers.jsx` — drawer components (Generate / Edit / Video / Details / Dialogue / Delete / NewShot).
- `sb-overlays.jsx` — ShotDetailOverlay, EntityDetailOverlay, WanSviChainDrawer, and the inline tool panels used inside the shot overlay.

## Recommended order of implementation

1. **Tokens + base** — move `:root`, fonts, `*` resets, scrollbar styles into `styles.css`.
2. **Icon set** — port `IC` into `icons.js`. Confirm rendering.
3. **App shell** — topbar, project bar, dock in `main.js` / `index.html`.
4. **Board + polaroid cards + scene headers** — `storyboard-panels.js`. Drag-reorder last.
5. **Select mode + chain bar** — add to the same module.
6. **Radial menu** — standalone module, reusable from board and image clicks.
7. **Drawers** — one module per drawer type (already split this way in your codebase).
8. **Shot detail overlay + inline tool panels** — `shot-detail.js`.
9. **Library panels** — `panels.js`.
10. **Entity detail overlay** (gallery + editor + A-Pose + Ref Sheet + Training modes) — `entity-panels.js` + `entity-tools.js` + `gallery.js` + `image-detail.js` + `training-tools.js`.
11. **WAN SVI chain drawer** — `shot-wan-svi.js`.
12. **Settings**, **toast**, polish, motion tuning.
