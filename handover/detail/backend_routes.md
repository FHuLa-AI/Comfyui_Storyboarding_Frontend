# Backend Routes — Detailed Reference

Documentation of every FastAPI router in `G:\StoryBoard\backend\app\routes\`. StoryBoard's backend is a thin FastAPI layer that proxies and drives a local **ComfyUI** instance for AI image/video generation. Routers load swappable ComfyUI workflow JSON graphs, inject params (prompts, seeds, dimensions, uploaded image filenames), queue them in ComfyUI, and return prompt IDs; the frontend tracks progress over a WebSocket (proxied through `ws_proxy.py`).

Each section below covers exact path, purpose, every route, every helper, workflow stages/node IDs touched, magic numbers/prefixes, seed handling, current state, and TODO/FIXME/HACK comments.

See the **Cross-cutting notes** section at the end for shared patterns (proxy, upload helpers, header conventions, seed convention, swappable-workflow/runtime-binding).

---

## `__init__.py`
**Path:** `G:\StoryBoard\backend\app\routes\__init__.py`
**Purpose:** Aggregate all API routers into a single `all_routers` list for the app to include.

- No routes/helpers. Imports each module's `router` and exposes them in a list.
- **`all_routers`** contains (in order): `config_router, run_router, queue_router, history_router, system_router, refine_router, video_router, edit_router, export_router, sam_router, proxy_router, thumbnail_router, ws_proxy_router, interrupt_router, custom_workflows_router, feature_workflows_router, media_router, preprocess_router`.
- **Note:** `export_router` and `feature_workflows_router` ARE imported and included. (18 routers total — the `export` router appears in `all_routers` even though it is imported.) `export.py` router IS in the list. No stub concerns.
- **Imports:** each `app.routes.<module>.router as <name>_router`.

---

## `config.py`
**Path:** `G:\StoryBoard\backend\app\routes\config.py`
**Purpose:** `GET /api/config` — return stage defaults (width, height) for a workflow stage.

### Routes
- **`GET /api/config`** — Query param `stage: str = "image_first"`.
  - Validates `stage in WORKFLOW_FILES` (400 `{"error": "Unknown stage '...'"}` otherwise).
  - Loads the workflow via `load_workflow(stage)`; returns 500 on `FileNotFoundError` or any other load exception.
  - Reads defaults `width`/`height` from `DEFAULTS` (768 × 1360), then overrides from **node `"99"`** if present: `width = inputs.value1`, `height = inputs.value2` (node 99 is an rgthree/math primitives node carrying the base resolution as `value1`/`value2`).
  - **Response:** `{"stage": stage, "width": int, "height": int}`.

**Imports/deps:** `WORKFLOW_FILES`, `DEFAULTS` from `app.config`; `load_workflow` from `app.workflow`.
**State:** Complete. No TODOs.

---

## `run.py`
**Path:** `G:\StoryBoard\backend\app\routes\run.py`
**Purpose:** `POST /api/run` — queue a workflow in ComfyUI and **block until images are ready** (synchronous variant of `/api/queue`).

### Routes
- **`POST /api/run`** — Body: `RunPayload` (`{stage, params: StageParams}`).
  - Validates `stage in WORKFLOW_FILES` (400 otherwise).
  - Reads ComfyUI URL, shared client id, preview method from headers.
  - `load_workflow(stage)` → `apply_param_map(graph, stage, params)`.
  - `queue_prompt(...)` then **`poll_for_images(client, comfyui_url, pid, stage)`** — blocks until ComfyUI history has outputs for the stage's `STAGE_ROOTS`.
  - **Response:** `{stage, status, outputs, prompt_id, client_id}`.
  - Errors: 502 on `httpx.HTTPError` from queue.

**Note:** No seed resolution here (unlike `/api/queue`). No arch-suffix routing. This is the simple synchronous path; the modern flow uses `/api/queue` (async, returns immediately).
**Imports/deps:** `WORKFLOW_FILES`; `RunPayload`; `load_workflow, apply_param_map`; `queue_prompt, poll_for_images`; header utils.
**State:** Complete. No TODOs.

---

## `queue.py`
**Path:** `G:\StoryBoard\backend\app\routes\queue.py`
**Purpose:** `POST /api/queue` — queue a workflow and **return immediately** (frontend tracks progress via WS). The primary image-generation entry point, with model-arch routing, control-map/mask uploads, regional prompting, and Attention Couple.

### Module constant
- **`_MODEL_ARCH_SUFFIX`** — maps `params.model_arch` → workflow-file suffix:
  - `illustrious` → `""` (default, no suffix)
  - `flux` → `_flux`, `anima` → `_anima`, `z-image` → `_zimage`, `krea2` → `_krea2`.

### Routes
- **`POST /api/queue`** — Body: `RunPayload` (`{stage, params: StageParams}`).
  1. **Arch routing:** for `stage == "image_first"` with `params.model_arch`, resolves `resolved_stage = f"image_first{suffix}"`. Validates `resolved_stage in WORKFLOW_FILES` (400 otherwise).
  2. **Latent prefix (step 1 only):** when `stage == "image_first"`, sets `latent_prefix = f"SB_latent/{uuid4().hex[:12]}"` and `params.save_latent_prefix` (so a later refine step-2 can locate the SaveLatent output). Returned in response as `latent_prefix`.
  3. **Control-map uploads:** for each of `("pose_image","SB_posecomp")`, `("depth_image","SB_depthmap")`, `("canny_image","SB_ctrlcanny")` — if the value starts with `data:`, `/view`, or `http`, uploads via `sam._upload_image_flexible(...)` and replaces the param with the resulting ComfyUI input filename. (LoadImage needs plain input filenames; builder composites arrive as data URLs, preprocess extractions as `/view` URLs.) 500 on failure.
  4. **Region masks:** for each dict in `params.regions` (a list), uploads `region["mask"]` (prefix `SB_region`) when it is a data/view/http URL. 500 on failure.
  5. **Seed:** resolves `-1`/negative explicitly with `ensure_seed(params.seed)`, echoed back. (Comment: rgthree Seed nodes tolerated -1 but plain-KSampler krea2 rejects it; unresolved -1 was never reproducible.)
  6. `apply_param_map(graph, resolved_stage, params)`.
  7. **`build_regions(graph, params)`** — splice `ConditioningSetMask`/`ConditioningCombine` onto the base positive (**node 29**); no-op when no regions. Model-agnostic masked prompting.
  8. **`strip_krea2_control(graph, params)`** — drop the optional krea2 depth Control-LoRA (facok) branch when no `depth_image`.
  9. **`strip_controlnet(graph, params)`** — drop the optional union-ControlNet branch (SDXL/Z-Image/Flux firstpass) when no control maps.
  10. **`ac_built = build_attention_couple(graph, params)`** — regional prompting via `AttentionCouplePPM` (illustrious/anima); runs AFTER the strips so the guider's positive is final. Returns bool.
  11. `queue_prompt(...)` (502 on `httpx.HTTPError`).
  - **Response:** `{stage, prompt_id, client_id, seed, attention_couple_built: bool}` plus `latent_prefix` when set.
  - `attention_couple_built` is echoed so the UI can warn on silent fallback (missing ComfyUI-ppm, stale backend, or unsupported arch).

**Prefixes:** `SB_latent/`, `SB_posecomp`, `SB_depthmap`, `SB_ctrlcanny`, `SB_region`.
**Imports/deps:** `WORKFLOW_FILES`; `RunPayload`; `load_workflow, apply_param_map, strip_krea2_control, strip_controlnet, build_regions, build_attention_couple` (from `app.workflow`); `queue_prompt`; header utils + `ensure_seed`; `app.routes.sam._upload_image_flexible` (imported lazily inside the handler).
**State:** Complete. No TODOs.

---

## `refine.py`
**Path:** `G:\StoryBoard\backend\app\routes\refine.py`
**Purpose:** Multi-step refinement (image steps 2 & 3) for a step-1 generation. Re-runs step 1 to reproduce the latent, then chains step 2 (secondpass/upscale/detail) and step 3 (thirdpass). Non-blocking — each step returns a prompt_id; the frontend polls and calls the next step.

### Helpers
- **`_resolve_seed(params)`** — resolves `-1`/negative seed via `ensure_seed` (plain-KSampler krea2 rejects negatives).
- **`_copy_output_to_input(client, comfyui_url, filename, subfolder="", file_type="output")`** — downloads a file from ComfyUI `/view` and re-uploads to `input/` via `/upload/image` (`overwrite=true`) so `LoadImage`/`LoadLatent` can find it. Returns the uploaded name.
- **`_extract_output_files(client, comfyui_url, prompt_id, node_ids)`** — reads ComfyUI `/history/{prompt_id}`, returns `{node_id: first image or latent info}` (checks both `images` and `latents` output arrays).

### Routes
- **`POST /api/refine`** — Body: `RunPayload`.
  - `refine_id = uuid4().hex[:12]`, `latent_prefix = f"SB_latent/{refine_id}"`, sets `params.save_latent_prefix`.
  - Loads `image_first`, resolves seed, `apply_param_map`, queues step 1 to regenerate + save the latent (SaveLatent **node 200**).
  - **Response:** `{refine_id, step: 1, prompt_id, client_id, latent_prefix}`. (Doc mentions polling `/api/refine/status/{refine_id}` but no such route exists — the frontend drives step2/step3 directly.)
- **`POST /api/refine/step2`** — Body: `{step1_prompt_id, params, latent_prefix}`.
  - Requires `step1_prompt_id` + `latent_prefix` (400).
  - `_extract_output_files(..., ["200"])` to find step-1's SaveLatent output; 404 if node 200 missing.
  - `_copy_output_to_input(...)` copies the latent to `input/`; sets `params.latent_filename`.
  - **Stage selection:**
    - `_ARCH_SUFFIX = {"flux":"_flux","anima":"_anima","z-image":"_zimage","krea2":"_krea2"}`.
    - If `params.detail_regions` is a non-empty list AND `params.model_arch == "illustrious"` → **`second_stage = "image_detail"`** (composition-safe: decodes the step-1 Attention Couple latent and runs ONLY per-character detailers, no global re-diffusion). Else `second_stage = "image_second" + suffix`.
  - Loads `second_stage`, resolves seed, `apply_param_map`.
  - **Detail masks:** uploads each `region["mask"]` in `params.detail_regions` (prefix `SB_detailmask`) via `sam._upload_image_flexible`, BEFORE calling `build_detailers` (which reads `region["mask"]`).
  - **`build_detailers(graph, params)`** — swaps whole-frame FaceDetailers for a per-character `DetailerForEach` chain when `detail_regions` present; no-op otherwise.
  - Queues; **Response:** `{step: 2, prompt_id, client_id}`.
- **`POST /api/refine/step3`** — Body: `{step2_prompt_id, params}`.
  - Requires `step2_prompt_id` (400).
  - `_extract_output_files(..., ["109"])` — step-2 SaveImage **node 109**; 404 if missing.
  - `_copy_output_to_input(...)`; sets `params.input_image`.
  - Loads `image_third`, resolves seed, `apply_param_map`, queues. **Response:** `{step: 3, prompt_id, client_id}`.

**Node IDs:** SaveLatent **200** (step 1), SaveImage **109** (step 2), LoadLatent **201** / LoadImage **202** (referenced in module docstring).
**Prefixes:** `SB_latent/`, `SB_detailmask`.
**Imports/deps:** `WORKFLOW_FILES`; `RunPayload, StageParams`; `load_workflow, apply_param_map, build_detailers`; `queue_prompt, poll_for_images`; header utils + `ensure_seed`; `app.routes.sam._upload_image_flexible` (lazy import).
**State:** Complete. Module docstring describes an alternative "simpler approach" (queue only step 2 or 3 individually) as an aside. No TODO/FIXME/HACK.

---

## `edit.py`
**Path:** `G:\StoryBoard\backend\app\routes\edit.py`
**Purpose:** Qwen-Image-Edit-2511 editing endpoints (inpaint, instruct, camera-angle, color-paint, outpaint) + two Ollama LLM helpers (Chinese translation, per-arch prompt drafting).

### Module constants
- **`QWEN_EDIT_DEFAULTS`** = `{"steps": 4, "cfg": 1, "denoise": 1.0}` (4-step lightning).
- **`CAMERA_DEFAULTS`** = same `{"steps": 4, "cfg": 1, "denoise": 1.0}`.

### Helpers
- **`_upload_image_to_input(client, comfyui_url, image_url, prefix="SB_edit")`** — downloads from `/view` or full URL, uploads to `input/`; picks `.jpg` when content-type/URL indicates JPEG else `.png`; filename `{prefix}_{uuid8}{ext}`. Passes plain filenames through unchanged.
- **`_upload_image_or_data(client, comfyui_url, image_input, prefix="SB_edit")`** — handles base64 `data:` URLs (decode + upload), else delegates to `_upload_image_to_input`.
- **`_upload_mask_data(client, comfyui_url, mask_data)`** — uploads a mask; data URL → `SB_mask_{uuid8}.png`, else delegates (prefix `SB_mask`).
- **`_inject_reference_images(graph, ref_filenames)`** — adds `LoadImage` nodes for up to **2** extra references and wires them as `image2`/`image3` on the positive encoder **node 112** (`TextEncodeQwenImageEditPlus`). New node IDs = `max(existing numeric ids)+1…` (fallback 200) to avoid collisions (e.g. edit_instruct already uses 113/114). References are NOT wired to the negative encoder **node 100** (Qwen negative stays source-only). `image1` is already wired to preprocessor **node 107**.
- **`_inject_camera_canvas(graph, width, height)`** — forces camera output to `width×height` by adding an `EmptyImage` node (`{width,height,batch_size:1,color:0}`) and routing it into `VAEEncode` **node 105** `inputs.pixels`. Works because the KSampler runs at denoise=1 (base latent fully re-noised; only shape matters). Source preprocessor **node 107** stays wired to encoders 112/100 so likeness conditioning is unaffected. No-op if width/height missing or node 105 absent.
- **`_resolve_seed(val)`** — random seed if None/negative: `random.randint(0, 2**53 - 1)`.

### Routes
- **`POST /api/edit/inpaint`** — Body `{image_url, mask, positive_prompt, seed?, steps?, cfg?, denoise?}`. Requires `image_url` + `mask` (400). Uploads source (prefix `SB_inpaint_src`) + mask; sets `params.source_image`, `params.mask_image`. Loads **`edit_inpaint`**, `apply_param_map`, queues. Response `{stage: "edit_inpaint", prompt_id, client_id}`. Injects both `edit_instruction` and `positive_prompt` from `positive_prompt`.
- **`POST /api/edit/instruct`** — Body `{image_url, edit_instruction, reference_images?[≤2], seed?, steps?, cfg?, denoise?}`. Requires `image_url` + `edit_instruction`. Uploads source (`SB_edit_src`) + up to 2 refs (`SB_ref{i+1}`). Loads **`edit_instruct`**, `apply_param_map`, `_inject_reference_images` if refs. Response `{stage: "edit_instruct", ...}`.
- **`POST /api/edit/camera`** — Body `{image_url, camera_prompt, reference_images?[≤2], lora_strength?=1.0, lora_name?, seed?, steps?, cfg?, denoise?, width?, height?}`. Requires `image_url` + `camera_prompt`. Uses Multiple-Angles-LoRA + Lightning-4step LoRA. Uploads source (`SB_camera_src`) + refs (`SB_camref{i+1}`). Loads **`edit_camera`**, `apply_param_map`, `_inject_reference_images`, and optionally `_inject_camera_canvas(width, height)` (used by character-views to render each view at its final crop aspect, e.g. 5:6 faces, 5:12 full body). Response `{stage: "edit_camera", ...}`.
- **`POST /api/edit/color-paint`** — Body `{composited_image, edit_instruction, reference_images?[≤2], seed?, steps?, cfg?, denoise?}`. Frontend paints solid colors onto the source to mark regions, then instructs referencing them. Routes through **`edit_instruct`** workflow. Uploads composited (`SB_colorpaint`) + refs (`SB_cpref{i+1}`). Response `{stage: "edit_color_paint", ...}`.
- **`POST /api/edit/outpaint`** — Body `{composited_image, edit_instruction, original_width?, original_height?, seed?, steps?, cfg?, denoise?}`. Expanded+filled canvas as data URL. Routes through **`edit_outpaint`** workflow (= edit_instruct WITHOUT FluxKontextImageScale, which would center-crop and destroy placement). Uploads composited (`SB_outpaint`). Response `{stage: "edit_outpaint", ...}`.
- **`POST /api/edit/translate-zh`** — Body `{text, ollama_url?, ollama_model?}`. Ollama LLM translates English edit instructions → Chinese for better Qwen results. Defaults `ollama_url="http://127.0.0.1:11434"`, `ollama_model="huihui_ai/qwen3-vl-abliterated:8b"`, `temperature: 0.3`, `stream: false`. System prompt: "You are a translator. Translate the following English text to Chinese... Output ONLY the Chinese translation, nothing else." Response `{translated, original}`. 500 on failure/empty.
- **`POST /api/draft_prompt`** — Body `{canonical, system_prompt, ollama_url?, ollama_model?, temperature?=0.7}`. Drafts an arch-specific image prompt (desc1) from an entity's arch-neutral canonical traits; frontend supplies per-arch dialect instructions as `system_prompt`. Same Ollama defaults; `timeout=60s`. Requires both `canonical` + `system_prompt` (400). Response `{text}`. 500 on empty/failure.

**Prefixes:** `SB_edit`, `SB_edit_src`, `SB_inpaint_src`, `SB_camera_src`, `SB_colorpaint`, `SB_outpaint`, `SB_mask`, `SB_ref{n}`, `SB_camref{n}`, `SB_cpref{n}`.
**Node IDs:** 112 (positive encoder), 100 (negative encoder), 107 (source preprocessor / FluxKontextImageScale), 105 (VAEEncode), 113/114 (edit_instruct loaders — collision-avoided).
**Seed:** `_resolve_seed` (0…2^53-1), model uses `EditParams`.
**Imports/deps:** `EditParams`; `load_workflow, apply_param_map`; `queue_prompt`; header utils; `uuid, random, base64` (lazy), `httpx`.
**State:** Complete. No TODO/FIXME/HACK.

---

## `video.py`
**Path:** `G:\StoryBoard\backend\app\routes\video.py`
**Purpose:** All video generation: LTX prompt-gen, single/transition LTX clips, Wan SVI chained segments, LTX sequenced chain, and the two-stage WAN character showcase.

### Module constant
- **`_SEED_MAX = 2**50 - 1`** (`1125899906842624 - 1`) — the rgthree Seed node (e.g. node 1884 in WAN graphs) rejects values above 2^50; all randomized video seeds capped here.

### Helpers
- **`_upload_image_to_input(client, comfyui_url, image_url)`** — handles `data:` URLs (decode → `SB_video_input_{uuid8}.{png|jpg}`), `/view` URLs, http URLs; passes filenames through. Uploads to `input/`. Prefix `SB_video_input_`.
- **`_upload_video_to_input(client, comfyui_url, video_url)`** — downloads a video from `/view` and uploads to `input/` (ComfyUI's `/upload/image` stores any file in `input/` regardless of extension; VHS picks it up). Filename `SB_showcase_lowres_{uuid8}.mp4`, timeouts 300s/120s.
- **`_upload_latent_to_input(client, comfyui_url, latent_ref)`** — downloads a `.latent` from `/view` and uploads to `input/` for LoadLatent. Filename `SB_svi_prev_{uuid8}.latent`, `content-type application/octet-stream`.

### Routes
- **`POST /api/video/prompt`** — Body `{image_url, keywords, ollama_url?, ollama_model?, ollama_seed?, ollama_temperature?, system_prompt?, resize_width?, resize_height?}`. Requires `image_url` + `keywords` (400). Builds `PromptGenParams` from `PROMPT_DEFAULTS` + overrides. **Seed:** if `ollama_seed` None/negative → `random.randint(0, 2**31 - 1)`; `ollama_enable_seed = True` (comment: disabling the seed is unreliable — many Ollama setups treat missing/0 seed as deterministic, making a failing prompt fail identically every time). Uploads image, loads **`video_prompt`**, `apply_param_map`, queues. Response `{stage: "video_prompt", prompt_id, client_id, output_node: "9"}` (ShowText node 9 — frontend reads `raw[prompt_id].outputs["9"].text`).
- **`POST /api/video/single`** — Body `{image_url, positive_prompt, negative_prompt?, seed?, width?, height?, length?, steps?, cfg?, frame_rate?, ltx_model?}`. Requires `image_url`. Builds `VideoParams` from `VIDEO_DEFAULTS`. Has a long **hardcoded default negative prompt** (text, subtitles, logo, low quality, distorted, bad anatomy, ... disfigured teeth). Seed: RandomNoise nodes require ≥0 → random `0…_SEED_MAX` if negative. Uploads image → `params.start_image`, loads **`video_single`**, queues. Response `{stage: "video_single", ...}`.
- **`POST /api/video/transition`** — Body `{start_image_url, end_image_url, positive_prompt, negative_prompt?, ...same as single}`. Requires both URLs. Hardcoded default negative `"blurry, low quality, still frame, frames, watermark, overlay, titles, has blurbox, has subtitles"`. Uploads both → `params.start_image`, `params.end_image`. Loads **`video_transition`**, queues. Response `{stage: "video_transition", ...}`.
- **`POST /api/video/wan-svi-chain`** — Body: `{shot_image_urls[≥1], segment_prompts[], negative_prompt?, single_shot_mode?(null|first_frame|last_frame), seed?, segment_index?=0, prev_latent?, prev_video?, uploaded_filenames?, segment_lengths?, wildcard_path?, wildcard_mapping?, lora_mapping_high?, lora_mapping_low?}` + any `WAN_BUILDER_DEFAULTS` key (megapixels, length, high_steps, low_steps, cfg, motion_latent_count, slots_to_cut, frame_rate, crf).
  - Frontend drives the chain one segment per call (segment 0, 1, 2…). Each segment saves its cut latent (SaveLatent **node 2319**); the next loads it.
  - Validation: ≥1 shot; single-shot requires `single_shot_mode ∈ {first_frame, last_frame}` and a non-empty `segment_prompts[0]`; multi-shot needs `len(shots)-1` segment prompts (truncated to that).
  - Seed random `0…_SEED_MAX` if negative. Builds `wildcard` dict (BranchingWildcardNode: per-tag high/low WAN LoRA resolution).
  - Chain segments (`segment_index >= 1`) require `prev_latent` + `prev_video` (400); re-uploaded to `input/` via `_upload_latent_to_input` and `_upload_video_to_input`.
  - Re-uses `uploaded_filenames` if given, else uploads each shot.
  - `build_segment_workflows(...)` from `app.wan_svi_builder` — segment 0 = Gen-2 base graph; segment ≥1 = Gen-3 chain graph continuing from prev_latent + prev_video. Returns `workflows[0]` = requested segment's graph.
  - `queue_prompt(..., animated_preview=True)` — VHS WrappedPreviewer flag streams every decoded frame per step.
  - **Response:** `{stage: "wan_svi_chain_segment"|"wan_svi_segment", prompt_id, client_id, segment_index, num_segments, uploaded_filenames, output_node, combined_node, latent_node: "2319", endframe_node}`.
    - `combined_node` = **"2326"** (chain, grown combined clip) or **"30"** (segment 0, own clip).
    - `endframe_node` = **"2328"** (chain) or **"2324"** (segment 0) — SaveImage of the segment's last decoded frame.
  - Referenced node IDs: SaveLatent **2319**, LoadLatent **2322**, VHS_LoadVideo **2325**, VHS_VideoCombine **2326**/**30**, endframe SaveImage **2324**/**2328**.
- **`POST /api/video/ltx-chain`** — Body `{shot_image_urls[≥1], prompt, negative_prompt?, single_shot_mode?, seed?, segment_lengths?, width?, height?, frame_rate?, cfg?, sigmas?, unet_name?, lora_1_name?, lora_1_strength?, lora_2_name?, lora_2_strength?}` + `LTX_CHAIN_DEFAULTS` keys. LTX 2.3 sequenced multi-shot (WhatDreamsCost `LTXSequencer`, single denoise pass with guide images at calculated frame positions). Validation ≥1 shot + non-empty prompt; single-shot requires mode. Seed random `0…_SEED_MAX`. Uploads all shots, `build_ltx_chain(...)` from `app.ltx_chain_builder`, queues. Response `{stage: "ltx_chain", prompt_id, client_id, num_shots, total_frames, output_node: "75"}` (SaveVideo node 75).
- **`POST /api/video/showcase/pass1`** — Body `{image_url, positive_prompt, negative_prompt?, seed?}`. Low-res 257-frame WAN pass from a multiview contact sheet. Requires image + prompt. Seed default `SHOWCASE_DEFAULTS["seed"]`; random `0…_SEED_MAX` if negative. Uploads sheet → `params["source_image"]`. Loads **`showcase_first`** (`wan_showcase_1st.json`), `apply_param_map`, `queue_prompt(..., animated_preview=True)`. Response `{stage: "showcase_first", prompt_id, client_id, seed, output_node: "96"}` (VHS_VideoCombine 96).
- **`POST /api/video/showcase/pass2`** — Body `{image_url, video_url, positive_prompt, negative_prompt?, seed?}`. Takes pass-1 low-res video + sheet → final split/upscale/refine/RIFE/RTX video. Requires image + video + prompt. Sets `chunk_frames = SHOWCASE_CHUNK_FRAMES` (64) and `chunk_length = SHOWCASE_CHUNK_LENGTH` (65) — restoring values lost when the workflow was split (see config comment: FL_VideoBatchSplitter needs the per-chunk frame count `(257-1)//4=64`, and WanImageToVideo node 489 needs `length=65`). Uploads sheet → `source_image` and pass-1 video → `input_video`. Loads **`showcase_second`** (`wan_showcase_2nd.json`), queues with `animated_preview=True`. Response `{stage: "showcase_second", prompt_id, client_id, seed, output_node: "883"}` (VHS_VideoCombine 883).

**Prefixes:** `SB_video_input_`, `SB_showcase_lowres_`, `SB_svi_prev_`.
**Imports/deps:** `WORKFLOW_FILES, VIDEO_DEFAULTS, PROMPT_DEFAULTS, SHOWCASE_DEFAULTS, SHOWCASE_CHUNK_FRAMES, SHOWCASE_CHUNK_LENGTH`; `VideoParams, PromptGenParams`; `load_workflow, apply_param_map`; `queue_prompt`; header utils; `build_segment_workflows, WAN_SVI_DEFAULTS as WAN_BUILDER_DEFAULTS` (from `app.wan_svi_builder`); `build_ltx_chain, LTX_CHAIN_DEFAULTS` (from `app.ltx_chain_builder`); `uuid, random, base64, httpx`.
**State:** Complete. No TODO/FIXME/HACK.

---

## `history.py`
**Path:** `G:\StoryBoard\backend\app\routes\history.py`
**Purpose:** `GET /api/history/{prompt_id}` — proxy ComfyUI `/history`, parse output image URLs.

### Routes
- **`GET /api/history/{prompt_id}`** — Query `by_node: bool = False`.
  - GETs `{comfyui_url}/history/{prompt_id}` (502 on HTTP error, 500 on other).
  - Extracts `entry.outputs`, `status`. Builds a **flat `images` list** (all output image `/view` URLs, backward-compat) and a **`steps` dict** keyed by step number via `STEP_NODE_MAP` (`110→1, 109→2, 79→3`).
  - Output URL format: `/view?filename={fn}&subfolder={sub}&type={t}`.
  - **Response:** `{prompt_id, status, outputs: [urls], raw: <full history>}`, plus `steps: {"1":[...],...}` when `by_node` or any steps found.

**Imports/deps:** `comfyui_from_header`; `STEP_NODE_MAP`.
**State:** Complete. No TODOs.

---

## `interrupt.py`
**Path:** `G:\StoryBoard\backend\app\routes\interrupt.py`
**Purpose:** Interrupt the running generation, or cancel a queued (not-yet-running) prompt.

### Routes
- **`POST /api/interrupt`** — POSTs `{comfyui_url}/interrupt` (timeout 10s). Response `{status: "interrupted"}`; 502 on `httpx.HTTPError`.
- **`POST /api/queue/cancel`** — Body `{prompt_id}` (400 if missing). POSTs `{comfyui_url}/queue` with `{"delete": [prompt_id]}` (removes queued-but-not-executing prompts). Response `{status: "cancelled", prompt_id}`; 502 on error.

**Imports/deps:** `comfyui_from_header`; `httpx`.
**State:** Complete. No TODOs.

---

## `media.py`
**Path:** `G:\StoryBoard\backend\app\routes\media.py`
**Purpose:** Media service (timeline-editor foundation, "phase 2"): video probe, single-frame extraction, concat/export. Uses `app.media` (ffmpeg/ffprobe) with a per-file disk cache.

### Module constants
- `CACHE_DIR = {DATA_DIR}/media_cache`, `EXPORTS_DIR = {DATA_DIR}/exports`.
- `_SAFE_NAME = re.compile(r"^[A-Za-z0-9._-]+$")` — guards the export-file route against path traversal.
- **`CACHE_CAP_BYTES = 2 * 1024**3`** (2 GB) — cache cap. Comment: "Fredrik ran out of disk 2026-07-03".

### Helpers
- **`_resolve_url(comfyui_url, video_url)`** — `/view` → prepend base; `http` → as-is; else raises `ValueError`.
- **`_prune_cache()`** — LRU-by-atime eviction of files in `CACHE_DIR` once total exceeds `CACHE_CAP_BYTES`; swallows OSError.
- **`_download_cached(client, url)`** — hashes URL to `sha1[:20]+ext` (ext inferred from `.webm/.mov/.gif/.mp4`, default `.mp4`); returns cached path if present, else downloads (timeout 600), writes atomically via `.tmp.{pid}` + `os.replace`, then prunes.

### Routes
- **`POST /api/media/probe`** — Body `{video_url}` (400 if missing). Downloads (cached) → `media.probe_file(path)` → `{fps, frames, duration, width, height}` + echoes `video_url`. 501 on `RuntimeError` (ffprobe missing), 500 otherwise.
- **`GET /api/media/frame`** — Query `video_url` (required), `frame?`, `seconds?`. If `seconds` absent, requires `frame`, then `seconds = media.frame_to_seconds(frame, fps)` (fps from probe, default 16). Caches output PNG at `frame_{sha1(path+seconds)[:16]}.png` via `media.extract_frame`. Returns `FileResponse` PNG. 501/500 on error.
- **`POST /api/media/concat`** — Body `{video_urls: [≥1]}`. Downloads all (cached), `media.concat_videos(paths, out_path, CACHE_DIR)` → `export_{uuid10}.mp4` in `EXPORTS_DIR`. Response `{url: "/api/media/exports/{name}", name, clips, **probe_info}`. 501/500 on error.
- **`GET /api/media/exports/{name}`** — validates `_SAFE_NAME` (400), 404 if missing, else `FileResponse` `video/mp4`.

**Imports/deps:** `app.media`; `DATA_DIR`; `comfyui_from_header`; `os, re, uuid, hashlib, httpx`.
**State:** Complete ("foundation for the timeline editor"). No TODO/FIXME/HACK; the 501 codes signal "ffmpeg/ffprobe not installed".

---

## `export.py`
**Path:** `G:\StoryBoard\backend\app\routes\export.py`
**Purpose:** Export renders to Ren'Py project structure, and package training data as a captioned ZIP.

### Module constant
- `EXPORT_DIR = {PROJECT_DIR}/exports`.

### Routes
- **`POST /api/export/renpy`** — Body `{project_name?="storyboard", assets: [{url, filename}], rpy_content}`. Creates `exports/{project_name}/game/images/{bg,characters,cg}/`, writes `{project_name}.rpy`, and downloads each asset from ComfyUI (`/view` → prepend base, `http` → as-is, else `/view?filename={url}&type=output`) into `game/images/{filename}` (follow_redirects, timeout 60). Response `{path, rpy_file, downloaded: count, errors: [{filename,error}], total}`.
- **`POST /api/export/training-data`** — Body `{entity_name?="training", images: [{url, caption, filename?}], trigger_word?, format?="zip"}`. Requires `images` (400). Builds an in-memory ZIP: each image downloaded (same URL-resolution logic), extension from content-type (`.png/.jpg/.webp`), written as `{fname_base}{ext}` + a caption `{fname_base}.txt` (`"{trigger_word} {caption}".strip()`). Filenames default `{entity_name}_{i+1:04d}`. Failed downloads write `{fname_base}_ERROR.txt`. Adds `manifest.txt` (entity, trigger word, total). Returns `StreamingResponse` `application/zip`, filename `{safe_name}_training.zip` (safe_name = spaces/slashes → `_`, truncated to 50 chars).

**Note:** `zipfile`, `io`, and `StreamingResponse` are imported mid-file (line 88+), not at top.
**Imports/deps:** `PROJECT_DIR`; `comfyui_from_header`; `os, httpx, zipfile, io`.
**State:** Complete. `format` param only supports "zip". No TODO/FIXME/HACK.

---

## `sam.py`
**Path:** `G:\StoryBoard\backend\app\routes\sam.py`
**Purpose:** SAM 3.1 promptable segmentation (`/api/sam/segment`) and background removal (`/api/edit/remove-bg`), both via swappable workflow JSONs. Also hosts **`_upload_image_flexible`**, the shared upload helper imported by `queue.py`, `refine.py`, and `preprocess.py`.

### Helpers
- **`_upload_image_flexible(client, comfyui_url, image_input, prefix)`** — the canonical flexible uploader. Handles:
  - `data:` URLs — honors the ACTUAL mime type (`ext_map` for jpeg/jpg/png/webp/avif/gif); comment: mislabeling webp/avif as PNG can make ComfyUI upload validation fail with a 500. Filename `{prefix}_{uuid8}{ext}`.
  - `/view` URLs — prepend base; `http` URLs — as-is; else pass through as an existing filename.
  - Uploads to `/upload/image` with `overwrite=true`; returns `name`.
- **`build_sam_params(body, source_name)`** — pure, unit-tested. Builds `{source_image}` plus optional `prompt`, `positive_coords`/`negative_coords` (from `positive_points`/`negative_points`, rounded ints serialized as JSON string for SAM3_Detect), `threshold` (float), `individual_masks` (bool). Absent values stay absent so workflow defaults apply.
- **`strip_conditioning_for_points(graph, params)`** — pure, unit-tested. SAM3_Detect runs text and point prompts as SEPARATE union'd paths; when the request has points but no prompt, deletes the `conditioning` input from every `SAM3_Detect` node so the baked-in prompt ("person") doesn't re-add everyone. Returns bool.

### Routes
- **`POST /api/sam/segment`** — Body `{image_url, prompt?, positive_points?[{x,y}], negative_points?[{x,y}], threshold?=0.5, individual_masks?=true}`. Requires `image_url`. Uploads (prefix `SB_sam_src`), loads **`sam_segment`** (404 with a helpful message if the JSON is missing), `build_sam_params`, `apply_param_map`, `strip_conditioning_for_points`, queues. Response `{stage: "sam_segment", prompt_id, client_id}`. Bundled workflow node chain (from docstring): LoadImage 1 → ckpt 2 → CLIPTextEncode 3 → SAM3_Detect 4 → JoinImageWithAlpha 5 → SaveImage 9. Requires up-to-date ComfyUI with native SAM 3.1 and `sam3.1_multiplex_fp16.safetensors`.
- **`POST /api/edit/remove-bg`** — Body `{image_url}`. Uploads (prefix `SB_rmbg_src`), loads **`bg_remove`** (404 if missing), `apply_param_map({source_image})`, queues. Response `{stage: "bg_remove", prompt_id, client_id}`. Workflow: LoadImage → RMBG/BiRefNet/InSPyReNet → SaveImage.

**Prefixes:** `SB_sam_src`, `SB_rmbg_src` (and `_upload_image_flexible`'s callers use `SB_posecomp`/`SB_depthmap`/`SB_ctrlcanny`/`SB_region`/`SB_detailmask`/`SB_prep_{kind}`).
**Imports/deps:** `load_workflow, apply_param_map`; `queue_prompt`; header utils; `uuid, httpx, base64, json` (lazy).
**State:** Complete. Docstring note on `sam_segment` node id 9 is "adjust to match your workflow." No TODO/FIXME/HACK.

---

## `preprocess.py`
**Path:** `G:\StoryBoard\backend\app\routes\preprocess.py`
**Purpose:** Reference preprocessing (pose/depth/lineart/canny extraction, "phase 4") and vid2vid restyle ("phase 6"), both via swappable workflows.

### Module constant
- `PREPROCESS_KINDS = {"pose", "depth", "lineart", "canny"}`.

### Routes
- **`POST /api/preprocess/{kind}`** — Path `kind ∈ PREPROCESS_KINDS` (400 with available list otherwise). Body `{image_url, resolution?, low_threshold?, high_threshold?}`. `stage = f"preprocess_{kind}"`. Uploads via `sam._upload_image_flexible` (prefix `SB_prep_{kind}`). Loads `stage` (404 with a message about needing `comfyui_controlnet_aux` or binding your own via the feature slot). Params `{source_image}` + any of `resolution/low_threshold/high_threshold` present. `apply_param_map`, queues. Response `{stage, prompt_id, client_id}`.
- **`POST /api/video/vid2vid`** — Body `{video_url, positive_prompt?, negative_prompt?, seed?, denoise?}`. Requires `video_url`. Uploads via `custom_workflows._upload_media_flexible(..., is_video=True)` (prefix `SB_v2v`). Loads **`vid2vid`** (404 if not configured — engine-specific; user must build + bind or drop `workflows/vid2vid.json`). **Seed ALWAYS resolved** explicitly via `ensure_seed(body.get("seed"))` and echoed back. Params `{source_video, seed}` + optional `positive_prompt/negative_prompt/denoise`. `apply_param_map`, queues. Response `{stage: "vid2vid", prompt_id, client_id, seed}`.

**Prefixes:** `SB_prep_{kind}`, `SB_v2v`.
**Imports/deps:** `load_workflow, apply_param_map`; `queue_prompt`; header utils + `ensure_seed`; `app.routes.sam._upload_image_flexible`; `app.routes.custom_workflows._upload_media_flexible`; `httpx`.
**State:** Complete. Bundled preprocess starters require `comfyui_controlnet_aux`; vid2vid is user-supplied. No TODO/FIXME/HACK. Runtime-switch note: a bound feature slot replaces the bundled file automatically (via `workflow.py`).

---

## `system.py`
**Path:** `G:\StoryBoard\backend\app\routes\system.py`
**Purpose:** Backend liveness, ComfyUI health-check, and an image `/view` proxy.

### Routes
- **`GET /api/health`** — backend-only liveness, no ComfyUI needed. Response `{status: "ok"}`.
- **`GET /api/system-ping`** — health-checks ComfyUI via `/system_stats` (timeout 10). Comment: "This route previously hit `/system`, which doesn't exist, so the ping ALWAYS failed with 502 even when ComfyUI was fine." Response `{ok: true, comfyui_version, os, device, vram_total, vram_free}`. 502 on `httpx.HTTPError`, 500 otherwise.
- **`GET /api/view`** — proxy to ComfyUI `/view` (loads images without CORS). Passes all query params through. **Accepts ComfyUI URL from query param `x-comfyui-url` OR the header** — needed for `<img>` tags which can't send custom headers. Timeout 60. Returns `Response` with the upstream content-type and `Cache-Control: public, max-age=3600`. 502/500 on error.

**Imports/deps:** `comfyui_from_header`; `httpx`.
**State:** Complete. The `/system` → `/system_stats` fix is documented in-code.

---

## `proxy.py`
**Path:** `G:\StoryBoard\backend\app\routes\proxy.py`
**Purpose:** `GET /api/comfyui/view` — a **streaming, Range-aware** proxy to ComfyUI `/view` (used for large images/videos so `<video>` seeking/looping fetches partial content instead of re-downloading the whole clip).

### Module constants
- **`_FORWARD_HEADERS`** = `(content-length, content-range, accept-ranges, content-disposition, last-modified, etag)` — headers forwarded from ComfyUI to the browser (range/length ones make partial-content playback work).
- **`_TIMEOUT`** = `httpx.Timeout(connect=15.0, read=None, write=30.0, pool=15.0)` — no read timeout (streamed media legitimately has long gaps while ComfyUI is busy), but a connect timeout so a down ComfyUI fails fast.

### Routes
- **`GET /api/comfyui/view`** — forwards all query params + the client's `Range` header to ComfyUI (so ComfyUI answers 206 partial content). Streams the response body in 64 KiB chunks. Rebuilds outgoing headers from `_FORWARD_HEADERS` + `accept-ranges: bytes` default + `Cache-Control: public, max-age=86400`. Returns `StreamingResponse` with the upstream `status_code` (206 or 200) and media type. Swallows `httpx.HTTPError` mid-stream (normal for video seek/loop aborts). 502 on connect failure.

**Imports/deps:** `comfyui_from_header`; `httpx`.
**State:** Complete. No TODO/FIXME/HACK. (Note: this is distinct from `system.py`'s `/api/view`, which is a simple non-streaming proxy.)

---

## `thumbnail.py`
**Path:** `G:\StoryBoard\backend\app\routes\thumbnail.py`
**Purpose:** `GET /api/comfyui/thumb` — serve small JPEG thumbnails for entity-picker cards, with an in-memory LRU cache.

### Module constants
- **`MAX_ENTRIES = 512`** — LRU cache capacity (`_cache: OrderedDict[str, bytes]`).
- **`THUMB_SIZE = 200`** (max dimension px), **`JPEG_QUALITY = 60`**.

### Helpers
- **`_make_thumb(raw_bytes)`** — opens via PIL, `thumbnail((200,200), LANCZOS)`, converts RGBA/P → RGB, saves JPEG q60 optimized.

### Routes
- **`GET /api/comfyui/thumb`** — cache key is the raw query string (stable identifier for a ComfyUI image). Cache hit → serve bytes with `Cache-Control: public, max-age=604800` (7 days). Miss → fetch `{comfyui_url}/view?{qs}` (timeout 30), resize, store (evict oldest when over `MAX_ENTRIES`). 502 if ComfyUI unreachable; 500 if thumbnail gen fails.

**Imports/deps:** `comfyui_from_header`; `httpx`, `PIL.Image`, `io`, `collections.OrderedDict`.
**State:** Complete. No TODOs.

---

## `ws_proxy.py`
**Path:** `G:\StoryBoard\backend\app\routes\ws_proxy.py`
**Purpose:** WebSocket proxy `/ws/comfyui` → ComfyUI `/ws`. Relays frames both ways so the browser never connects directly to ComfyUI (avoids the Origin-mismatch 403 ComfyUI returns for cross-port frontends).

### Module setup
- Picks a WS client library at import time: prefers **aiohttp**, falls back to **websockets**; logs a warning (`_ws_client is None`) if neither is installed.
- Max message size **50 MiB** (`50 * 1024 * 1024`).

### Helpers
- **`_proxy_with_aiohttp(browser, target, comfy_origin)`** — opens `aiohttp` WS to `target` with `origin=comfy_origin`, spins two tasks (`browser_to_comfy`, `comfy_to_browser`) shuttling text/binary frames, waits FIRST_COMPLETED, cancels the pending task.
- **`_proxy_with_websockets(browser, target, comfy_origin)`** — same relay using the `websockets` library (`additional_headers={"Origin": comfy_origin}`, `open_timeout=10`).

### Routes
- **`@router.websocket("/ws/comfyui")`** — Query `clientId` (required), `comfyUrl` (default ""). Accepts the browser socket, computes `comfy_base = (comfyUrl or ENV_COMFYUI_URL).rstrip("/")`, converts http→ws / https→wss, targets `{comfy_ws_url}/ws?clientId={clientId}`. Uses whichever client lib is available; closes with code 1011 if none. Wraps the relay in try/except and closes 1011 on error.

**Imports/deps:** `ENV_COMFYUI_URL`; `asyncio, logging`; `aiohttp` OR `websockets` (optional).
**State:** Complete. Degrades gracefully (closes with a clear reason) when no WS client library is installed.

---

## `custom_workflows.py`
**Path:** `G:\StoryBoard\backend\app\routes\custom_workflows.py`
**Purpose:** Custom-workflow import system — CRUD for user-imported ComfyUI graphs with declared input/output bindings, plus a run endpoint that patches bindings and queues. Also hosts **`_upload_media_flexible`** (shared, imported by `preprocess.py`).

### Helpers
- **`_upload_media_flexible(client, comfyui_url, media_input, prefix, is_video=False)`** — uploads media from data/`/view`/http URL or passes through an existing input filename. Inner `_ext_from` picks extension from `.mp4/.webm/.mov/.png/.jpg/.jpeg/.webp` (jpeg→jpg), default `.mp4` (video) or `.png` (image). Filename `{prefix}_{uuid8}{ext}`. Timeouts 300s.

### Routes (CRUD)
- **`GET /api/custom-workflows`** — `{workflows: cwf.load_all(CUSTOM_WORKFLOWS_FILE)}`.
- **`GET /api/custom-workflows/templates`** — `{templates: cwf.list_templates(CUSTOM_WORKFLOW_TEMPLATES_DIR)}` (bundled `*.sbwf.json`).
- **`GET /api/custom-workflows/{wf_id}`** — one definition; 404 if not found.
- **`POST /api/custom-workflows`** — body is a definition; `cwf.validate_definition` (400 with `details` on errors); `cwf.upsert` → returns saved record.
- **`DELETE /api/custom-workflows/{wf_id}`** — `cwf.delete`; 404 if not found, else `{deleted: wf_id}`.

### Routes (Run)
- **`POST /api/custom-workflows/{wf_id}/run`** — Body `{values: {<input key>: value}}`. Loads the definition (404 if missing). For each `defn.inputs` binding of type `image`/`video` whose value is a non-empty string, uploads via `_upload_media_flexible` (prefix `SB_cwf_{type}`), replacing `values[key]` with the input filename. `cwf.apply_bindings(defn, values)` returns `(graph, resolved)` — text/number/boolean/seed injected directly; **seed -1 resolved to a real random seed** (resolved value returned in `resolved`). `queue_prompt`, then Response `{stage: "custom", workflow_id, workflow_name, prompt_id, client_id, outputs, seed_nodes: cwf.seed_node_ids(defn), resolved}`.

**Prefix:** `SB_cwf_{image|video}`.
**Imports/deps:** `app.custom_workflows as cwf`; `CUSTOM_WORKFLOWS_FILE, CUSTOM_WORKFLOW_TEMPLATES_DIR`; `queue_prompt`; header utils; `uuid, httpx`.
**State:** Complete. Seed convention handled inside `cwf.apply_bindings`. No TODO/FIXME/HACK.

---

## `feature_workflows.py`
**Path:** `G:\StoryBoard\backend\app\routes\feature_workflows.py`
**Purpose:** Per-feature workflow slot API — bind a user-exported ComfyUI graph to one of the app's feature "slots" (roles) so it can replace the built-in workflow for that stage.

### Routes
- **`GET /api/feature-workflows/spec`** — `{slots: fwf.slot_spec()}` (role spec for every slot, generated from `PARAM_MAP`/`STAGE_ROOTS`).
- **`GET /api/feature-workflows`** — `{bindings: fwf.summaries()}` (summaries of bound slots).
- **`GET /api/feature-workflows/{stage}`** — full bound record incl. graph; 404 if none bound.
- **`POST /api/feature-workflows/{stage}`** — body `{name?, graph, bindings: {role: [{node_id, field},...]}, outputs: {root: node_id}}`. `fwf.validate_binding` (400 with `details` on errors); `fwf.save_binding`; stored with status "ready". Returns `{stage, status, name, updatedAt}` (does NOT echo the whole graph back).
- **`DELETE /api/feature-workflows/{stage}`** — `fwf.delete_binding`; 404 if none, else `{stage, status: "default"}` (reverts slot to built-in).

**Imports/deps:** `app.feature_workflows as fwf`.
**State:** **Partial/foundation.** Module docstring: *"Bound slots are validated and stored with status 'ready'; runtime routing (generation actually using the bound workflow) is the next integration step."* So bindings persist and validate, but the generation path wiring them in is only partially realized — `preprocess.py`/`sam.py` docstrings reference the "runtime switch (`workflow.py`)" as the mechanism, so `load_workflow` is where a bound slot would supersede the bundled file. No literal TODO/FIXME/HACK comment tokens, but the "next integration step" note flags the gap.

---

## Cross-cutting notes

### Header conventions (`app/utils.py`)
Every ComfyUI-driving route reads three optional request headers (frontend sends them, falling back to env):
- **`x-comfyui-url`** → `comfyui_from_header(req)` (falls back to `ENV_COMFYUI_URL`, default `http://127.0.0.1:8188`). `system.py`'s `/api/view` also accepts it as a query param for `<img>` tags.
- **`x-comfyui-client-id`** → `client_id_from_header(req)` (optional shared WS client id; when present all prompts share one WS channel for concurrent job tracking).
- **`x-comfyui-preview-method`** → `preview_method_from_header(req)` (validated against `{latent2rgb, taesd, auto, none}`; passed to ComfyUI via `extra_data` so latent previews stream over the WS).

### The queue/run cycle
Standard generation shape (queue.py, run.py, edit.py, video.py, sam.py, preprocess.py, custom_workflows.py):
1. `comfyui_from_header` / `client_id_from_header` / `preview_method_from_header`.
2. Upload any input images/videos/masks/latents to ComfyUI `input/` (flexible uploaders).
3. `load_workflow(stage)` → returns a mutable graph dict (`{node_id: {inputs, class_type, _meta}}`).
4. `apply_param_map(graph, stage, params)` (or `cwf.apply_bindings` / builder functions) injects values into specific node inputs per the stage's `PARAM_MAP`.
5. Optional graph mutations: `build_regions`, `strip_krea2_control`, `strip_controlnet`, `build_attention_couple`, `build_detailers`, `_inject_reference_images`, `_inject_camera_canvas`, `strip_conditioning_for_points`.
6. `queue_prompt(client, comfyui_url, graph, client_id=..., preview_method=..., animated_preview=?)` → `{prompt_id, client_id}`.
7. Return immediately (frontend tracks via WS) — EXCEPT `/api/run` which blocks on `poll_for_images`.

### Swappable-workflow / runtime-binding pattern
- Workflows are exported from ComfyUI in **API format** and stored as JSON under `workflows/` (mapped by stage in `WORKFLOW_FILES`). Some are bundled (image/edit/video), some are user-supplied swappable starters (`sam_segment`, `bg_remove`, `preprocess_*`, `vid2vid`), some are editable builder templates (`wan_svi_segment`, `wan_svi_chain_segment`, `ltx_chain`, `wan_showcase_1st/2nd`).
- `load_workflow(stage)` is the runtime switch: a workflow bound via the **feature-workflow slot** (feature_workflows.py) is intended to supersede the bundled file automatically. Missing swappable files return a 404 with a message telling the user to export from ComfyUI + drop the JSON in `workflows/` (or bind a slot). Feature-slot **runtime routing is still the "next integration step"** per feature_workflows.py.
- `custom_workflows.py` is a parallel, fuller system: user imports an entire graph + declares input/output bindings (persisted in `data/custom_workflows.json`), then runs it generically.

### ComfyUI proxying
- **`system.py` `/api/view`** — simple buffered image proxy (CORS bypass), accepts URL via header or query.
- **`proxy.py` `/api/comfyui/view`** — streaming, Range-aware proxy for large images/video (206 partial content, no read timeout).
- **`thumbnail.py` `/api/comfyui/thumb`** — fetch + PIL-resize to a cached 200px JPEG.
- **`ws_proxy.py` `/ws/comfyui`** — WebSocket relay (avoids Origin-mismatch 403).
- **`history.py`, `interrupt.py`** — thin proxies to ComfyUI `/history`, `/interrupt`, `/queue`.

### Upload helpers (three near-duplicate flexible uploaders)
All download from `/view`/http (or decode `data:` URLs) and POST to ComfyUI `/upload/image` with `overwrite=true`, returning the stored input filename; bare filenames pass through:
- **`sam._upload_image_flexible`** — canonical; honors real mime type (jpg/png/webp/avif/gif). Reused by `queue.py`, `refine.py`, `preprocess.py`.
- **`edit._upload_image_or_data` / `_upload_image_to_input` / `_upload_mask_data`** — edit-specific.
- **`video._upload_image_to_input` / `_upload_video_to_input` / `_upload_latent_to_input`** — video/latent-specific (note: ComfyUI's `/upload/image` stores any file — including `.mp4`/`.latent` — in `input/` regardless of extension).
- **`custom_workflows._upload_media_flexible`** — image OR video; reused by `preprocess.py` vid2vid.

### `SB_*` upload prefixes (uploaded filenames = `{prefix}_{uuid.hex[:8]}{ext}`, or `SB_latent/{uuid}` for the latent subfolder)
| Prefix | Used by | Purpose |
|---|---|---|
| `SB_latent/` | queue.py, refine.py | SaveLatent output subfolder for step-1→step-2 handoff |
| `SB_posecomp`, `SB_depthmap`, `SB_ctrlcanny` | queue.py | control-map uploads (pose/depth/canny) |
| `SB_region` | queue.py | regional-prompt masks |
| `SB_detailmask` | refine.py | per-character detail-pass masks |
| `SB_edit`, `SB_edit_src`, `SB_inpaint_src`, `SB_camera_src`, `SB_colorpaint`, `SB_outpaint` | edit.py | edit source images |
| `SB_mask`, `SB_mask_` | edit.py | edit masks |
| `SB_ref{n}`, `SB_camref{n}`, `SB_cpref{n}` | edit.py | reference images |
| `SB_sam_src`, `SB_rmbg_src` | sam.py | SAM / bg-remove source |
| `SB_prep_{kind}` | preprocess.py | preprocessor source (pose/depth/lineart/canny) |
| `SB_v2v` | preprocess.py | vid2vid source video |
| `SB_video_input_`, `SB_showcase_lowres_`, `SB_svi_prev_` | video.py | video shot images / showcase low-res video / SVI prev latent |
| `SB_cwf_{image|video}` | custom_workflows.py | custom-workflow media inputs |

### Seed convention (critical — see MEMORY.md "Seed randomization convention")
- **`-1` (or negative/None) means "random," and MUST be resolved EXPLICITLY per call** and echoed back. An unresolved -1 is never reproducible, and plain-KSampler archs (krea2) reject negative seeds (only rgthree Seed nodes tolerated -1).
- **Resolvers vary by route:**
  - `queue.py`, `refine.py`, `preprocess.py` → `utils.ensure_seed(seed)` (`time.time_ns() & 0x7FFFFFFF`, i.e. 31-bit).
  - `edit.py` → `_resolve_seed` (`random.randint(0, 2**53 - 1)`).
  - `video.py` → `random.randint(0, _SEED_MAX)` where `_SEED_MAX = 2**50 - 1` (rgthree Seed node caps at 2^50). The Ollama prompt path (`/api/video/prompt`) uses `random.randint(0, 2**31 - 1)` and keeps `ollama_enable_seed=True` (disabling the seed made a failing prompt fail identically every time — MEMORY.md "Seed randomization convention").
  - `custom_workflows.py` → resolution happens inside `cwf.apply_bindings`; resolved values returned in `resolved` and node ids in `seed_nodes`.
- `run.py` does NOT resolve seeds (legacy synchronous path).

### Model-arch routing (image gen)
`queue.py` `_MODEL_ARCH_SUFFIX` and `refine.py` `_ARCH_SUFFIX` map `params.model_arch` → workflow suffix: `illustrious`→"" (default), `flux`→`_flux`, `anima`→`_anima`, `z-image`→`_zimage`, `krea2`→`_krea2`. Selects `image_first{suffix}` / `image_second{suffix}`. `refine.py` additionally routes illustrious + `detail_regions` to the composition-safe `image_detail` stage.

### Key config constants (`app/config.py`) referenced by these routes
- `WORKFLOW_FILES` (stage→JSON path), `STAGE_ROOTS` (stage→SaveImage node ids), `STEP_NODE_MAP` (`110→1, 109→2, 79→3`).
- `DEFAULTS` (seed -1, 768×1360), `VIDEO_DEFAULTS` (1080×1920, length 300, cfg 1, fps 30), `PROMPT_DEFAULTS` (ollama_num_ctx 16384), `WAN_SVI_DEFAULTS`, `SHOWCASE_DEFAULTS`.
- `SHOWCASE_FRAME_COUNT=257`, `SHOWCASE_CHUNK_OUTPUTS=4`, `SHOWCASE_CHUNK_FRAMES=64`, `SHOWCASE_CHUNK_LENGTH=65` (restored per-chunk values lost in a workflow split; see video.py `showcase/pass2`).
- `DATA_DIR`, `PROJECT_DIR`, `CUSTOM_WORKFLOWS_FILE`, `CUSTOM_WORKFLOW_TEMPLATES_DIR`, `ENV_COMFYUI_URL`.

### Error-code conventions
- **400** — bad/missing request params.
- **404** — missing workflow JSON (swappable), or missing definition/binding/history node.
- **500** — upload/render/load failures (backend-side).
- **501** — ffmpeg/ffprobe not installed (media.py only).
- **502** — ComfyUI unreachable / `httpx.HTTPError` talking to ComfyUI.
