# ComfyUI Workflow JSONs — Handover Detail

All files live under `G:\StoryBoard\workflows\`. These are ComfyUI graphs. Most are **API format** (an object keyed by node id, each `{class_type, inputs, _meta}`). The backend loads them per generation stage and injects params by node id / meta title. The five `templates/*.sbwf.json` files are a **StoryBoard-wrapped** format (metadata + `graph` + `inputs`/`outputs` binding descriptors) used by the custom-workflow import system.

Key recurring conventions:
- Seed nodes `Seed (rgthree)` are set to `-1` in the shipped templates and resolved per call by the backend (see the seed-randomization memory). Some files have baked non-`-1` seeds left over from manual authoring.
- The image arches all resolve a single `resolved_prompt` into the positive CLIP encode node (usually node `29`) — the "direct path" post the BW-retirement refactor. LoRA stacks are injected via `CR LoRA Stack` (node `90`) → `CR Apply LoRA Stack` (node `37`).
- Two-stage image gen writes a latent (`SaveLatent`, node `200`, prefix `StoryBoard/latent`) in pass 1 and reads it (`LoadLatent`, node `201`, `StoryBoard/latent_00001_.latent`) in pass 2.
- ControlNet branches (nodes 210/220/221/222/230/231/232/240/241/242) are present in the illustrious/flux/zimage firstpass files and are **auto-removed by the backend when unused**. Their `LoadImage` inputs are placeholder `example.png` and several `control_net_name` values are placeholders flagged "VERIFY".

---

## image.json
- **Path:** `G:\StoryBoard\workflows\image.json`
- **Stage/arch:** Legacy full illustrious (SDXL) character-sheet pipeline — the original all-in-one graph (1st + 2nd + 3rd pass + wildcard branching) that the split `image_firstpass/secondpass/thirdpass` files superseded. Kept as reference/legacy.
- **Base model:** `CheckpointLoaderSimple` node `83` = `illustrious\rustoriousIL_v10.safetensors`.
- **Distinct custom-node class_types (non-core flagged):**
  - `DetailDaemonSamplerNode` (Detail Daemon)
  - `BNK_CLIPTextEncodeAdvanced` (ComfyUI_ADV_CLIP_emb / BlenderNeko)
  - `Cfg Literal`, `SeargeIntegerPair` (Searge)
  - `CR Apply LoRA Stack`, `CR Text Concatenate`, `LoRA Stack to String converter` (Comfyroll)
  - `easy loraStackApply`, `easy cleanGpuUsed` (ComfyUI-Easy-Use)
  - `Seed (rgthree)`
  - `UltralyticsDetectorProvider`, `FaceDetailer` (Impact Pack)
  - `IterativeImageUpscale`, `PixelKSampleUpscalerProvider` (Impact Pack)
  - `UpscaleModelLoader` (core)
  - `ShowText|pysssss` (pysssss custom-scripts)
  - `BranchingWildcardNode` (StoryBoard/custom wildcard node)
  - `Text Multiline` (WAS or similar)
  - core: `BasicScheduler`, `CFGGuider`, `KSamplerSelect`, `SamplerCustomAdvanced`, `RandomNoise`, `LatentUpscaleBy`, `EmptyLatentImage`, `CLIPSetLastLayer`, `VAEDecode`, `ConditioningAverage`, `SaveImage`.
- **Key node-id contract:** ckpt=`83`; CLIP set-last-layer=`34`; LoRA apply=`37`→`52`; positive encode=`29` (via concat `76`), negative=`27`/`28`; sampler=`96` (pass1) / `24` (pass2 upscale); face/hand detailers=`86`/`71`/`87`; saves=`110` (1st), `109` (2nd), `79` (3rd).
- **Placeholder/incomplete bits:** Wildcard mapping strings baked with a demo character ("1BOY, DEMON, BASKETBALL_JERSEY", cozy-home/eldorado scene lists). `ShowText` nodes hold stale demo text. Save prefixes dated `2025-12-01`.

---

## image_firstpass.json
- **Path:** `G:\StoryBoard\workflows\image_firstpass.json`
- **Stage/arch:** Illustrious (SDXL) **pass 1** (base 30-step gen → save latent). Current direct-path file.
- **Base model:** `CheckpointLoaderSimple` node `83` = `illustrious\illustrij_v13.safetensors`.
- **Distinct custom nodes:** `DetailDaemonSamplerNode`, `BNK_CLIPTextEncodeAdvanced`, `Cfg Literal`, `SeargeIntegerPair`, `CR Apply LoRA Stack`, `CR LoRA Stack`, `Seed (rgthree)`; ControlNet: `ControlNetLoader`, `SetUnionControlNetType`, `ControlNetApplyAdvanced` (core); core samplers as above; `SaveLatent`.
- **Key node-id contract:** ckpt=`83`; CLIP set-last=`34`; LoRA stack=`90`→apply `37`; positive resolved_prompt=`29` (avg node `105`), negative=`27`/`28` (avg `102`); size=`99` (`SeargeIntegerPair` 768×1360); sampler=`96`; decode=`23`; save image=`110`; **save latent=`200`**. ControlNet apply chain positive/negative flows through `222`(depth)→`232`(pose)→`242`(canny) into guider `19`.
- **ControlNet models:** union `210` = `SDXL\controlnet-union-sdxl-1.0\iffusion_pytorch_model_promax.safetensors` (note truncated/typo'd filename, meta says VERIFY); dedicated OpenPose `231` = `illustriousXL_v10_OPENPOSE.safetensors`.
- **Placeholder/incomplete:** control `LoadImage` inputs all `example.png`; union filename looks corrupted ("iffusion_pytorch..."); node `241` union type literal `"canny/lineart/anime_lineart/mlsd"` is a menu placeholder.

---

## image_firstpass_flux.json
- **Path:** `G:\StoryBoard\workflows\image_firstpass_flux.json`
- **Stage/arch:** **Flux** image **pass 1**.
- **Base model:** `UNETLoader` node `83` = `flux1-dev.safetensors`; `DualCLIPLoader` node `84` = `t5xxl_fp16.safetensors` + `clip_l.safetensors` (type flux); `VAELoader` node `85` = `ae.safetensors`.
- **Distinct custom nodes:** `CR Apply LoRA Stack`, `CR LoRA Stack`, `Seed (rgthree)`, `SeargeIntegerPair`; core: `EmptySD3LatentImage`, `BasicGuider`, `KSamplerSelect`, `BasicScheduler`, `FluxGuidance`, `ConditioningZeroOut`, `SamplerCustomAdvanced`, `RandomNoise`, `VAEDecode`, `SaveImage`, `SaveLatent`, `ControlNetLoader`, `SetUnionControlNetType`, `ControlNetApplyAdvanced`.
- **Key node-id contract:** unet=`83`; clip=`84`; vae=`85`; LoRA stack=`90`→apply `37`; positive encode=`29` (`CLIPTextEncode`) → `FluxGuidance` `86`; guider=`19` (`BasicGuider`, no negative); sampler=`96`; latent=`14` (`EmptySD3LatentImage`); save image=`110`; save latent=`200`. ControlNet path: `86`→`222`(depth)→`232`(pose)→`242`(canny); zeroed negative from `26` (`ConditioningZeroOut`).
- **ControlNet model:** `210` = `FLUX.1-dev-ControlNet-Union-Pro-2.0.safetensors` (meta VERIFY).
- **Placeholder/incomplete:** control `LoadImage` = `example.png`; `SetUnionControlNetType` for Flux flagged "VERIFY node exists".

---

## image_firstpass_anima.json
- **Path:** `G:\StoryBoard\workflows\image_firstpass_anima.json`
- **Stage/arch:** **Anima** (Lumina2-based) image **pass 1**.
- **Base model:** `UNETLoader` node `83` = `anima-base-v1.0.safetensors`; `CLIPLoader` node `84` = `qwen_3_06b_base.safetensors` (type `lumina2`); `VAELoader` node `85` = `qwen_image_vae.safetensors`.
- **Distinct custom nodes:** `CR Apply LoRA Stack`, `CR LoRA Stack`, `Seed (rgthree)`, `Cfg Literal`, `SeargeIntegerPair`; core: `CFGGuider`, `KSamplerSelect`, `BasicScheduler`, `CLIPTextEncode`, `SamplerCustomAdvanced`, `RandomNoise`, `EmptyLatentImage`, `VAEDecode`, `SaveImage`, `SaveLatent`.
- **Key node-id contract:** unet=`83`; clip=`84`; vae=`85`; LoRA stack=`90`→apply `37`; positive resolved_prompt=`29`, negative=`27`; cfg literal=`25` (4.5); guider=`19` (`CFGGuider`); sampler=`96` (euler, 30 steps, normal scheduler); save image=`110`; save latent=`200`.
- **No ControlNet branch** (anima = masked-only per composition-control plan). No placeholders beyond empty prompt text.

---

## image_firstpass_zimage.json
- **Path:** `G:\StoryBoard\workflows\image_firstpass_zimage.json`
- **Stage/arch:** **Z-Image (Turbo)** image **pass 1**.
- **Base model:** `UNETLoader` node `83` = `z_image_turbo_bf16.safetensors`; `CLIPLoader` node `84` = `qwen_3_4b.safetensors` (type `qwen_image`); `VAELoader` node `85` = `ae.safetensors`.
- **Distinct custom nodes:** `CR Apply LoRA Stack`, `CR LoRA Stack`, `Seed (rgthree)`, `SeargeIntegerPair`; core: `BasicGuider`, `KSamplerSelect`, `BasicScheduler` (8 steps, simple), `CLIPTextEncode`, `ConditioningZeroOut`, `SamplerCustomAdvanced`, `RandomNoise`, `EmptyLatentImage`, `VAEDecode`, `SaveImage`, `SaveLatent`, `ControlNetLoader`, `SetUnionControlNetType`, `ControlNetApplyAdvanced`.
- **Key node-id contract:** unet=`83`; clip=`84`; vae=`85`; LoRA stack=`90`→apply `37`; positive=`29`→guider `19` (BasicGuider); sampler=`96` (euler); save image=`110`; save latent=`200`. ControlNet path `29`→`222`(depth)→`232`(pose)→`242`(canny); note ControlNetApplyAdvanced here has **no `vae` input** wired (differs from flux/illustrious).
- **ControlNet model:** `210` = `Z-Image-ControlNet-Union.safetensors` (meta VERIFY).
- **Placeholder/incomplete:** control `LoadImage` = `example.png`; union node existence flagged VERIFY.

---

## image_firstpass_krea2.json
- **Path:** `G:\StoryBoard\workflows\image_firstpass_krea2.json`
- **Stage/arch:** **Krea 2 (Turbo)** image **pass 1** — the de-BW pattern arch, with a native depth Control-LoRA path (not union ControlNet).
- **Base model:** `UNETLoader` node `83` = `krea2_turbo_fp8_scaled.safetensors`; `CLIPLoader` node `84` = `qwen3vl_4b_fp8_scaled.safetensors` (type `krea2`); `VAELoader` node `85` = `qwen_image_vae.safetensors`.
- **Distinct custom nodes:** `CR Apply LoRA Stack`, `CR LoRA Stack`; **Krea2ControlImageEncode**, **Krea2ControlLoRALoader**, **Krea2ControlApply** (Krea2-specific custom nodes / facok depth pack); core: `EmptyLatentImage`, `CLIPTextEncode`, `KSampler`, `VAEDecode`, `SaveImage`, `SaveLatent`, `LoadImage`.
- **Key node-id contract:** unet=`83`; clip=`84`; vae=`85`; LoRA stack=`90`→apply `37`; positive=`29`, negative=`27`; **KSampler=`61`** (12 steps, cfg 1, euler/beta) — this arch uses a plain `KSampler`, not SamplerCustomAdvanced; save image=`110`; save latent=`200` (reads from `61`, not a separate latent node). Depth control: `202` LoadImage → `203` `Krea2ControlImageEncode` → LoRA `204` (`depth-control-lora.safetensors`) → `205` `Krea2ControlApply` → into sampler model. No latent-size node — width/height baked (896×1152) into `EmptyLatentImage` node `14`.
- **Placeholder/incomplete:** depth `LoadImage` `202` = `example.png` (branch auto-removed when unused).

---

## image_secondpass.json
- **Path:** `G:\StoryBoard\workflows\image_secondpass.json`
- **Stage/arch:** Illustrious (SDXL) **pass 2** — load latent → upscale-latent → 40-step refine (denoise 0.6) → hand + face detail.
- **Base model:** `CheckpointLoaderSimple` node `83` = `illustrious\rustoriousIL_v10.safetensors`.
- **Distinct custom nodes:** `DetailDaemonSamplerNode`, `BNK_CLIPTextEncodeAdvanced`, `Cfg Literal`, `SeargeIntegerPair`, `CR Apply LoRA Stack`, `CR LoRA Stack`, `Seed (rgthree)`, `easy cleanGpuUsed`, `UltralyticsDetectorProvider`, `FaceDetailer`; core: `LatentUpscaleBy`, `LoadLatent`, `BasicScheduler`, `CFGGuider`, `KSamplerSelect`, `SamplerCustomAdvanced`, `RandomNoise`, `CLIPSetLastLayer`, `VAEDecode`, `ConditioningAverage`, `SaveImage`.
- **Key node-id contract:** ckpt=`83`; **LoadLatent=`201`** (`StoryBoard/latent_00001_.latent`); upscale=`11` (1.2×); LoRA apply=`37`; positive=`29`(avg `105`), negative=`27`/`28`(avg `102`); refine sampler=`24`; detailers=`71` (hand, `hand_yolov8n.pt`) → `86` (face, `face_yolov8n_v2.pt`); save=`109`.
- **Placeholder/incomplete:** baked seed `330198705337765`.

---

## image_secondpass_flux.json
- **Path:** `G:\StoryBoard\workflows\image_secondpass_flux.json`
- **Stage/arch:** **Flux** image **pass 2** (load latent → upscale 1.5× → 20-step refine, denoise 0.45, FluxGuidance 2.5).
- **Base model:** unet `83` = `flux1-dev.safetensors`; DualCLIP `84` (t5xxl_fp16 + clip_l); vae `85` = `ae.safetensors`.
- **Distinct custom nodes:** `CR Apply LoRA Stack`, `CR LoRA Stack`, `Seed (rgthree)`; core `LatentUpscaleBy`, `LoadLatent`, `BasicGuider`, `KSamplerSelect`, `BasicScheduler`, `FluxGuidance`, `CLIPTextEncode`, `SamplerCustomAdvanced`, `RandomNoise`, `VAEDecode`, `SaveImage`.
- **Key node-id contract:** LoadLatent=`201`; upscale=`11`; LoRA apply=`37`; positive=`29`→`FluxGuidance` `86`→guider `19`; sampler=`96`; save=`109`. No detailer / no ControlNet in pass 2.

---

## image_secondpass_anima.json
- **Path:** `G:\StoryBoard\workflows\image_secondpass_anima.json`
- **Stage/arch:** **Anima** image **pass 2** (upscale 1.5× → 30-step refine, denoise 0.5, cfg 4.5).
- **Base model:** unet `83` = `anima-base-v1.0.safetensors`; clip `84` = `qwen_3_06b_base.safetensors` (lumina2); vae `85` = `qwen_image_vae.safetensors`.
- **Distinct custom nodes:** `CR Apply LoRA Stack`, `CR LoRA Stack`, `Seed (rgthree)`, `Cfg Literal`; core `LatentUpscaleBy`, `LoadLatent`, `CFGGuider`, `KSamplerSelect`, `BasicScheduler`, `CLIPTextEncode`, `SamplerCustomAdvanced`, `RandomNoise`, `VAEDecode`, `SaveImage`.
- **Key node-id contract:** LoadLatent=`201`; upscale=`11`; LoRA apply=`37`; positive=`29`, negative=`27`; cfg=`25`; guider=`19`; sampler=`96`; save=`109`.

---

## image_secondpass_zimage.json
- **Path:** `G:\StoryBoard\workflows\image_secondpass_zimage.json`
- **Stage/arch:** **Z-Image** image **pass 2** (upscale 1.5× → 10-step refine, denoise 0.5, `res_multistep` sampler).
- **Base model:** unet `83` = `z_image_turbo_bf16.safetensors`; clip `84` = `qwen_3_4b.safetensors` (qwen_image); vae `85` = `ae.safetensors`.
- **Distinct custom nodes:** `CR Apply LoRA Stack`, `CR LoRA Stack`, `Seed (rgthree)`; core `LatentUpscaleBy`, `LoadLatent`, `BasicGuider`, `KSamplerSelect` (res_multistep), `BasicScheduler`, `CLIPTextEncode`, `SamplerCustomAdvanced`, `RandomNoise`, `VAEDecode`, `SaveImage`.
- **Key node-id contract:** LoadLatent=`201`; upscale=`11`; LoRA apply=`37`; positive=`29`→guider `19` (BasicGuider); sampler=`96`; save=`109`.

---

## image_secondpass_krea2.json
- **Path:** `G:\StoryBoard\workflows\image_secondpass_krea2.json`
- **Stage/arch:** **Krea 2** image **pass 2** (load latent → upscale 1.5× → KSampler refine, 12 steps cfg 1 euler/beta, baked denoise 0.55). No depth control in pass 2.
- **Base model:** unet `83` = `krea2_turbo_fp8_scaled.safetensors`; clip `84` = `qwen3vl_4b_fp8_scaled.safetensors` (krea2); vae `85` = `qwen_image_vae.safetensors`.
- **Distinct custom nodes:** `CR Apply LoRA Stack`, `CR LoRA Stack`; core `LatentUpscaleBy`, `LoadLatent`, `CLIPTextEncode`, `KSampler`, `VAEDecode`, `SaveImage`.
- **Key node-id contract:** LoadLatent=`201`; upscale=`11`; LoRA apply=`37`; positive=`29`, negative=`27`; **KSampler=`61`** (denoise 0.55); save=`109`.

---

## image_thirdpass.json
- **Path:** `G:\StoryBoard\workflows\image_thirdpass.json`
- **Stage/arch:** Illustrious (SDXL) **pass 3** — iterative image upscale (Remacri 4×, factor 1.4, 3 steps) → face detail. Loads a pixel image (step-2 output), not a latent.
- **Base model:** `CheckpointLoaderSimple` node `83` = `illustrious\rustoriousIL_v10.safetensors`.
- **Distinct custom nodes:** `BNK_CLIPTextEncodeAdvanced`, `Cfg Literal`, `SeargeIntegerPair`, `CR Apply LoRA Stack`, `CR LoRA Stack`, `Seed (rgthree)`, `easy cleanGpuUsed`, `UltralyticsDetectorProvider`, `FaceDetailer`, `IterativeImageUpscale`, `PixelKSampleUpscalerProvider`, `UpscaleModelLoader`; core `CLIPSetLastLayer`, `ConditioningAverage`, `SaveImage`, `LoadImage`.
- **Key node-id contract:** ckpt=`83`; LoRA apply=`37`; positive=`29`(avg `105`), negative=`27`/`28`(avg `102`); upscale model `45` = `4x_foolhardy_Remacri.pth`; upscaler provider=`97`; iterative upscale=`40`; face detailer=`87` (`face_yolov8n_v2.pt`); **input `LoadImage` node `202`** = step-2 output; save=`79`.
- **Placeholder/incomplete:** input `LoadImage` `202` = `placeholder.png`; baked seeds `330198705337765`/`595511822477903`.

---

## image_detail.json
- **Path:** `G:\StoryBoard\workflows\image_detail.json`
- **Stage/arch:** Illustrious (SDXL) **detail-only pass** — loads step-1 AC-base latent (no re-diffusion), VAE-decodes, upscales 2× (ImageScaleBy), then hand + face DetailerForEach-style FaceDetailer passes. Adapted from the civitai regionalConditioningWith_v20 two-phase pattern (per the regional-LoRA-detailer memory).
- **Base model:** `CheckpointLoaderSimple` node `83` = `illustrious\rustoriousIL_v10.safetensors`.
- **Distinct custom nodes:** `BNK_CLIPTextEncodeAdvanced`, `Cfg Literal`, `CR Apply LoRA Stack`, `CR LoRA Stack`, `Seed (rgthree)`, `UltralyticsDetectorProvider`, `FaceDetailer`; core `CLIPSetLastLayer`, `ConditioningAverage`, `LoadLatent`, `VAEDecode`, `ImageScaleBy`, `SaveImage`.
- **Key node-id contract:** ckpt=`83`; LoRA apply=`37`; positive=`29`(avg `105`), negative=`27`/`28`(avg `102`); LoadLatent=`201`; decode=`69`; 2× upscale=`70`; hand detailer=`71` (`hand_yolov8n.pt`), face detailer=`86` (`face_yolov8n_v2.pt`); save=`109` (prefix `char/detail/img`).
- **Placeholder/incomplete:** seed baked `0`.

---

## video_prompt.json
- **Path:** `G:\StoryBoard\workflows\video_prompt.json`
- **Stage/arch:** **LLM prompt generation** (not a diffusion graph). Uses a local Ollama vision model to write an LTX-2.3 I2V prompt from an input image + keywords.
- **Base model:** Ollama `huihui_ai/qwen3-vl-abliterated:8b` at `http://127.0.0.1:11434`.
- **Distinct custom nodes:** `OllamaConnectivityV2`, `OllamaOptionsV2`, `OllamaGenerateV2` (ComfyUI-Ollama); `ImageResizeKJv2` (KJNodes); `Text Multiline`, `Text Concatenate` (WAS); `ShowText|pysssss`; core `LoadImage`.
- **Key node-id contract:** Ollama conn=`1`; input image=`2`→resize `3` (1080×1920); keywords `Text Multiline`=`4`→concat `5`; system prompt `Text Multiline`=`6` (full LTX-2.3 prompt-engineering system prompt embedded); options=`7` (num_ctx 16384, temp 0.8, seed 0, repeat_penalty 1.1); generate=`8`; output ShowText=`9`.
- **Notes:** `enable_seed: true, seed: 0` — the seed field here IS enabled (contrast with the seed-randomization memory note about NOT disabling the Ollama seed). Input image path empty by default.

---

## video_single.json
- **Path:** `G:\StoryBoard\workflows\video_single.json`
- **Stage/arch:** **LTX-2.3 image-to-video** single-shot generation (video + synchronized audio, 150 frames @ 30fps → RTX super-res → mp4).
- **Base model:** `UNETLoader` node `215` = `DasiwaLTX23Lightspeed_treasurechestV1.safetensors`; `DualCLIPLoader` node `146` = `gemma-3-12b-it-heretic-v2_nvfp4.safetensors` + `ltx-2.3_text_projection_bf16.safetensors` (type `ltxv`); video VAE `174` = `LTX23_video_vae_bf16.safetensors`, audio VAE `175` = `LTX23_audio_vae_bf16.safetensors`, TAE VAE `221` = `taeltx2_3.safetensors`.
- **LoRAs:** `132` = `ltx\LTX2.3_Breasts_Jiggle_Physics.safetensors` (0.8); `184` = `ltx\LTX2.3_reasoning_I2V_V3.safetensors` (0.8).
- **Distinct custom nodes:** `LTXVConditioning`, `EmptyLTXVLatentVideo`, `LTXVConcatAVLatent`, `LTXVSeparateAVLatent`, `LTXVAudioVAEDecode`, `LTXVEmptyLatentAudio`, `LTXVPreprocess`, `LTXVImgToVideoInplace`, `LTX2SamplingPreviewOverride`, `LTX2_NAG` (LTXVideo/LTX2 pack); `ManualSigmas`; `VAELoaderKJ`, `ImageResizeKJv2` (KJNodes); `RTXVideoSuperResolution` (nvidia RTX VSR node); `UnloadModel`; `GetImageSize`, `CreateVideo`, `SaveVideo`, `EmptyImage`, `PrimitiveInt`, `PrimitiveFloat`, `LoraLoaderModelOnly`, `CLIPTextEncode`, `KSamplerSelect`, `RandomNoise`, `SamplerCustomAdvanced`, `CFGGuider`, `VAEDecodeTiled`, `VAELoader` (core).
- **Key node-id contract:** input image=`195`→resize `197` (1920×1088, nvidia_rtx_vsr) → `LTXVPreprocess` `152` → `LTXVImgToVideoInplace` `153`; positive=`121`, negative=`110`; conditioning=`107`; guider=`128` (CFGGuider cfg 1); sampler=`172` (ManualSigmas `164`); NAG=`222` (nag_scale 11); preview override=`220`; decode video=`126`, audio=`127`; super-res=`209`; create video=`122`; save=`75` (prefix `video/SB_video`).
- **Notes:** manual sigmas 9-value list; frame count node `112` = 150.

---

## video_transition.json
- **Path:** `G:\StoryBoard\workflows\video_transition.json`
- **Stage/arch:** **LTX-2.3 I2V "transition"** — essentially identical graph to `video_single.json`, driven from a "Shot A" start frame. Same models, LoRAs, nodes, node ids. Differences are only meta titles ("Start Frame (Shot A)", "Img2Vid (Start Frame)") and save prefix `video/SB_trans`.
- **Base model / nodes:** same as video_single (unet `215`, clip `146`, vaes `174`/`175`/`221`, LoRAs `132`/`184`).
- **Notes:** Despite the name it is single-start-frame I2V (no end-frame conditioning wired); the true two-image sequencing lives in `ltx_chain.json`.

---

## ltx_chain.json
- **Path:** `G:\StoryBoard\workflows\ltx_chain.json`
- **Stage/arch:** **LTX-2.3 multi-image sequenced I2V** — first+last (or N-image) keyframe interpolation via `LTXSequencer` / `MultiImageLoader` into a single AV latent.
- **Base model:** unet `215` = `DasiwaLTX23Lightspeed_treasurechestV1.safetensors`; clip `146` (gemma-3-12b + ltx text projection, type ltxv); vaes `174`/`175`/`221`. LoRAs `132`/`184` same as video_single.
- **Distinct custom nodes:** `MultiImageLoader`, `LTXSequencer` (LTX pack extension); plus the same LTX/KJ/core set as video_single: `LTXVConditioning`, `EmptyLTXVLatentVideo`, `LTXVEmptyLatentAudio`, `LTXVConcatAVLatent`, `LTX2SamplingPreviewOverride`, `LTX2_NAG`, `LTXVSeparateAVLatent`, `LTXVAudioVAEDecode`, `ManualSigmas`, `VAELoaderKJ`, `UnloadModel`, `VAEDecodeTiled`, `CreateVideo`, `SaveVideo`, `LoraLoaderModelOnly`, `CLIPTextEncode`, `KSamplerSelect`, `RandomNoise`, `SamplerCustomAdvanced`, `CFGGuider`, `PrimitiveInt`/`PrimitiveFloat`.
- **Key node-id contract:** multi-image loader=`multi_image_loader` (string-keyed node, `image_paths`, 1920×1088); sequencer=`ltx_sequencer` (num_images 2, insert_frame_1 0 / insert_frame_2 149, both strength 1.0) → outputs positive/negative/video-latent; AV concat=`109`; guider=`128`; sampler=`172`; decode=`126`; save=`75` (prefix `video/SB_ltx_chain`). Frame count `112`=150.
- **Notes:** Uses string node ids (`multi_image_loader`, `ltx_sequencer`) alongside numeric ones.

---

## wan_svi_segment.json
- **Path:** `G:\StoryBoard\workflows\wan_svi_segment.json`
- **Stage/arch:** **WAN 2.2 SVI-Pro** single-segment I2V using the **WanVideoWrapper** (kijai) node ecosystem — the base segment generator for the filmstrip/SVI-extend UI. Produces a video + an endframe still.
- **Base model:** two `WanVideoModelLoader` (nodes `662` high / `663` low) = `DasiwaWAN22I2V14BTruevision_boundbiteHighV10.safetensors` / `...LowV10.safetensors`; T5 encoder `646` = `umt5-xxl-enc-bf16.safetensors`; VAE `2318` = `wan_2.1_vae.safetensors` (`WanVideoVAELoader`).
- **LoRAs (via `WanVideoLoraSelect` chain):** SVI high/low control (`WAN\control\SVI_Wan2.2-I2V-A14B_high_noise_lora_v2.0_pro.safetensors` / low), lightx2v LCM distill (`WAN\lcm\lightx2v_I2V_14B_480p_cfg_step_distill_rank256_bf16.safetensors`, `Wan21_I2V_14B_lightx2v_cfg_step_distill_lora_rank64.safetensors`), plus `bounce_test_HighNoise-000005` / `bounce_test_LowNoise-000005` (strength 0.32).
- **Distinct custom nodes (WanVideoWrapper + support):** `LoadWanVideoT5TextEncoder`, `WanVideoSetBlockSwap`, `WanVideoBlockSwap`, `WanVideoSetLoRAs`, `WanVideoLoraSelect`, `WanVideoDecode`, `WanVideoTextEncode`, `WanVideoModelLoader`, `WanVideoVAELoader`, `WanVideoEncode`, `WanVideoSVIProEmbeds`, `WanVideoSamplerv2`, `WanVideoSchedulerv2`, `WanVideoTorchCompileSettings`; `CreateCFGScheduleFloatList`, `INTConstant`, `UnloadModel`; `BranchingWildcardNode`; `easy cleanGpuUsed`; `ImageResizeKJv2`; `VHS_VideoCombine` (VideoHelperSuite); `ImageFromBatch+` (Essentials); `Text Multiline`; `Seed (rgthree)`; `SaveLatent`, `SaveImage`, `PrimitiveInt`, `LoadImage`.
- **Key node-id contract:** high model loader=`662`→blockswap `648`→setLoRAs `652`; low model loader=`663`→blockswap `2321`→setLoRAs `649`; text encode=`660` (neg baked Chinese negative); image=`2315`→resize `2320` (720×1280) → `WanVideoEncode` `2317` → `WanVideoSVIProEmbeds` `2316`; **high sampler=`2049`** (scheduler `2055`) → unload `1911` → **low sampler=`2051`** (scheduler `2054`); decode=`650`; combine=`30`; endframe: `ImageFromBatch+` `2322` (start = `2323`=81) → save `2324`. Split step=`651` (4), total steps=`664` (8).
- **Notes / gotcha:** node `2322` `ImageFromBatch+` is the base-segment endframe; the chain-segment file collides here (base uses `ImageFromBatch` vs chain uses `LoadLatent` at 2322) — see SVI end-frame memory. Anchor thumbnail via WanVideoEncode `2317`.

---

## wan_svi_chain_2shot.json
- **Path:** `G:\StoryBoard\workflows\wan_svi_chain_2shot.json`
- **Stage/arch:** **WAN 2.2 SVI-Pro FLF (First-Last-Frame) 2-shot chain** using **native ComfyUI Wan nodes** (`WanImageToVideoSVIProFLF`), NOT the wrapper. Uses string-keyed node ids (`clip_loader`, `s0_svi`, etc.). One segment ("Seg 0", 41 frames) wired A→B.
- **Base model:** two `UNETLoader` (`unet_high` / `unet_low`) = `DasiwaWAN22I2V14BTruevision_boundbiteHighV10.safetensors` / `...LowV10.safetensors`; `CLIPLoader` `clip_loader` = `t5\umt5_xxl_fp8_e4m3fn_scaled.safetensors` (type wan); `VAELoader` `vae_loader` = `wan_2.1_vae.safetensors`.
- **LoRAs (`LoraLoaderModelOnly`):** LCM 4-step high/low (`WAN\lcm\Wan_2_2_I2V_A14B_HIGH_lightx2v_4step_lora_v1030_rank_64_bf16.safetensors`, `wan2.2_i2v_A14b_low_noise_lora_rank64_lightx2v_4step_1022.safetensors`) then SVI control high/low pro.
- **Distinct custom nodes:** `WanImageToVideoSVIProFLF` (core/native Wan SVI-Pro FLF node), `WanCutLastSlot`; `KSampler Config (rgthree)`, `Seed (rgthree)`; `easy float`, `easy int`; `MathExpression|pysssss`, `ShowText|pysssss`; `CM_IntToFloat` (ComfyMath); `GetImageSize+`, `ImageResize+` (Essentials); `ImageScaleToTotalPixels` (core); `LayerUtility: PurgeVRAM` (LayerStyle); `VHS_VideoCombine`, `VHS_GetImageCount` (VideoHelperSuite); `SomethingToString`; core `CLIPLoader`, `VAELoader`, `UNETLoader`, `LoadImage`, `CLIPTextEncode`, `VAEEncode`, `KSamplerAdvanced`, `VAEDecodeTiled`.
- **Key node-id contract:** anchor image=`s0_load_anchor` (`shot_A.png`), end image=`s0_load_end` (`shot_B.png`); scale=`s0_scale_anchor`; VAE-encode anchor=`s0_vae_anchor`, end=`s0_vae_end`; **SVI FLF=`s0_svi`** (length 41, use_end_samples 1, motion_latent_count 0) → high KSampler `s0_ksamp_high` (steps 0→high_steps) → low KSampler → `WanCutLastSlot` → `VAEDecodeTiled` → `VHS_VideoCombine`. High/low steps 1/3, total 4, cfg 1, euler/simple.
- **Placeholder/incomplete:** demo prompt "A woman walks through a forest path"; images `shot_A.png`/`shot_B.png` placeholders.

---

## wan_svi_chain_3shot.json
- **Path:** `G:\StoryBoard\workflows\wan_svi_chain_3shot.json`
- **Stage/arch:** **WAN 2.2 SVI-Pro FLF 3-shot chain** — same native-node design as the 2shot file, extended to two chained `WanImageToVideoSVIProFLF` segments whose decoded outputs are `ImageBatch`-joined. Numeric node ids here.
- **Base model / LoRAs / nodes:** identical model + LoRA set as `wan_svi_chain_2shot.json` (unet high/low = Dasiwa Truevision boundbite High/Low; clip = umt5 fp8 wan; vae = wan_2.1_vae; LCM 4-step + SVI pro control LoRAs). Two `WanImageToVideoSVIProFLF`, two high+low `KSamplerAdvanced` pairs, two `WanCutLastSlot`, two `VAEDecodeTiled`.
- **Additional distinct node:** `ImageBatch` (joins the two decoded segments before `VHS_VideoCombine`).
- **Key node-id contract:** shared loaders top; seg-1 SVI=`332` line region, seg-2 SVI=`656` region; batch join=`835`; combine=`860`; count=`872`; duration math=`903`. Same `KSampler Config (rgthree)` / high-low split as 2shot.

---

## wan_svi_chain_segment.json
- **Path:** `G:\StoryBoard\workflows\wan_svi_chain_segment.json`
- **Stage/arch:** **WAN 2.2 SVI-Pro chain-resume segment** using the **WanVideoWrapper** ecosystem — same as `wan_svi_segment.json` but with resume/extend wiring: loads a prior latent (`LoadLatent` node `2322`), loads the prior showcase mp4 (`VHS_LoadVideo`), and stitches via `ImageBatchExtendWithOverlap`. This is the extend-a-chain driver.
- **Base model / LoRAs / core Wan nodes:** identical to `wan_svi_segment.json` (WanVideoModelLoader high `662` / low `663` = Dasiwa Truevision boundbite; T5 `646` = umt5-xxl-enc-bf16; VAE `2318` = wan_2.1_vae; SVI pro + lightx2v LCM + bounce_test LoRAs; WanVideoSamplerv2 high `2049`/low `2051`, schedulers `2054`/`2055`).
- **Additional distinct nodes vs base segment:** `LoadLatent` (`2322`, `0068062a9232_00001_.latent`), `ImageBatchExtendWithOverlap` (`2323`, overlap 5 linear_blend), `VHS_LoadVideo` (`2325`, `SB_showcase_lowres_*.mp4`), plus the endframe `ImageFromBatch+` (`2327`)/`SaveImage` (`2328`)/`PrimitiveInt` (`2329`=81).
- **Key node-id contract:** decode=`650`; source video `2325` + new frames `650` → overlap-extend `2323` → combine `2326`; endframe from `650` at frame `2329`.
- **Placeholder/incomplete:** baked latent/video filenames from a prior run.

---

## WanImageToVideoSVIProFLF_KSampler_(Advanced).json
- **Path:** `G:\StoryBoard\workflows\WanImageToVideoSVIProFLF_KSampler_(Advanced).json`
- **Stage/arch:** **WAN 2.2 SVI-Pro FLF single segment** using native `WanImageToVideoSVIProFLF` + `KSamplerAdvanced`, but with **GGUF** unets — appears to be the reference/source graph the chain files were built from. Group-prefixed node ids (`193:*`, `315:*`, `1381:*`).
- **Base model:** GGUF `UnetLoaderGGUF` `977` = `Wan\wan22EnhancedNSFWCameraPrompt_nsfwFASTMOVEV2Q8H.gguf` (high) and `978` = `...Q8L.gguf` (low). **Also** standard `UNETLoader` `1395`/`1397` = Dasiwa Truevision boundbite High/Low (both present — the two model sources coexist; the KSamplers reference the LoRA chain off nodes `981`/`982` which stem from `1395`/`1397`). `CLIPLoader` `84` = umt5 fp8 (wan); `VAELoader` `90` = wan_2.1_vae.
- **LoRAs (`LoraLoaderModelOnly`):** LCM 4-step high (`Wan_2_2_I2V_A14B_HIGH_lightx2v_4step...`), LCM low (`wan2.2_i2v_A14b_low_noise...lightx2v_4step_1022`), SVI control high/low pro.
- **Distinct custom nodes:** `UnetLoaderGGUF` (ComfyUI-GGUF), `WanImageToVideoSVIProFLF`, `WanCutLastSlot`, `KSampler Config (rgthree)`, `Seed (rgthree)`, `easy int`, `MathExpression|pysssss`, `ShowText|pysssss`, `CM_IntToFloat`, `GetImageSize+`, `ImageResize+`, `ImageScaleToTotalPixels`, `LayerUtility: PurgeVRAM`, `VHS_VideoCombine`, `VHS_GetImageCount`, `SomethingToString`, `easy float`, core `CLIPLoader`/`VAELoader`/`UNETLoader`/`LoadImage`/`CLIPTextEncode`/`VAEEncode`/`KSamplerAdvanced`/`VAEDecodeTiled`.
- **Key node-id contract:** anchor image=`745`, end image=`371`; SVI FLF=`193:286` (length 41, use_end_samples 1, motion_latent_count 1); high sampler=`193:340`, low sampler=`193:347`; cut=`193:207`; decode=`193:192`; combine=`1387`; duration/frames ShowText=`1376`/`1377`.
- **Placeholder/incomplete:** images `example.png`; duplicate model sources (GGUF + safetensors) is confusing — verify which path is actually driven.

---

## wan_showcase_1st.json
- **Path:** `G:\StoryBoard\workflows\wan_showcase_1st.json`
- **Stage/arch:** **WAN 2.2 I2V "showcase" pass 1** — low-res (384×576) I2V multiscene generation using native `WanImageToVideo` and a two-phase high/low `KSamplerAdvanced` split (10 steps, split at 5). Produces the low-res showcase clip.
- **Base model:** `UNETLoader` `98` (high) / `97` (low) = `DasiwaWAN22I2V14BTruevision_boundbiteHighV10.safetensors` / `...LowV10.safetensors`; `CLIPLoader` `95` = `t5\umt5_xxl_fp8_e4m3fn_scaled.safetensors` (wan); `VAELoader` `39` = `wan_2.1_vae.safetensors`.
- **LoRAs:** lightx2v LCM 480p (`WAN\lcm\lightx2v_I2V_14B_480p_cfg_step_distill_rank256_bf16.safetensors`) node `85`/`87`; `W22_Multiscene_Photoshoot_Softcore_i2v_HN` (0.75) node `99`; `SmoothMixAnimationStyle_High` node `880`.
- **Distinct custom nodes:** `WanImageToVideo` (core), `ModelSamplingSD3`, `LoraLoaderModelOnly`, `SetImageSize` (KJNodes/essentials), `SimpleMath+` / `GetImageSize+` / `ImageResize+` (Essentials), `easy int`, `ImageResizeKJv2` (KJNodes), `VHS_VideoCombine`, `PrimitiveInt`, `KSamplerAdvanced`, `LoadImage`, `CLIPTextEncode`, `VAEDecode`, `VAELoader`.
- **Key node-id contract:** positive=`6`, negative=`7`; image resize=`463`; `WanImageToVideo`=`63`; high sampler=`617` (shift model `55`), low/first sampler=`616` (shift model `54`); phase sizes `793` (384×576) / `783` (896×1344); decode=`8`; combine=`96` (prefix `wan`).
- **Placeholder/incomplete:** baked demo positive prompt (spellcasting woman in a temple); baked seed `-402755711697508`.

---

## wan_showcase_2nd.json
- **Path:** `G:\StoryBoard\workflows\wan_showcase_2nd.json`
- **Stage/arch:** **WAN 2.2 I2V "showcase" pass 2** — the heavy refine/upscale/interpolation stage: splits the pass-1 video into batches (`FL_VideoBatchSplitter`), re-samples each with `ClownsharKSampler_Beta`, sharpen/blur, RIFE frame-interpolation (`FL_RIFE`), and RTX super-res to a full-res mp4.
- **Base model:** `UNETLoader` `98` (high) / `97` (low) = Dasiwa Truevision boundbite High/Low; `CLIPLoader` `95` = umt5 fp8 (wan); `VAELoader` `39` = wan_2.1_vae.
- **LoRAs:** lightx2v LCM 480p (`85`/`87`); `W22_Multiscene_Photoshoot_Softcore_i2v_HN`/`_LN` (0.68) nodes `99`/`851`; `SmoothMixAnimationStyle_High` `880` / `SmoothMixAnimation_Low` `881` (0.68).
- **Distinct custom nodes:** `ClownsharKSampler_Beta` (RES4LYF / ClownSampler), `FL_VideoBatchSplitter`, `FL_RIFE`, `FL_ImageBatch` (ComfyUI_Fill-Nodes), `InsertImagesToBatchIndexed`, `VHS_SelectEveryNthImage`, `VHS_VideoCombine`, `VHS_LoadVideo` (VideoHelperSuite), `ImageSharpen`/`ImageBlur`/`ImageScale` (core), `ModelSamplingSD3`, `WanImageToVideo`, `RTXVideoSuperResolution`, `SetImageSize`, `GetImageSize+`, `ImageResizeKJv2`, `VAEEncode`/`VAEDecode`, `easy int`, `LoraLoaderModelOnly`, `LoadImage`, `CLIPTextEncode`.
- **Key node-id contract:** VAE-encode pass-1 video=`473`; batch splitter=`478` (4 outputs); four `ClownsharKSampler_Beta` (`552`/`589`/`626`/`663`); four `VAEDecode` (`817`/`833`/`849`/`865`); RIFE nodes `880`/`995`/`1032`/`1047`; RTX super-res `882` → final combine `883` (24fps, prefix `full`). Phase-2 size `783` (896×1344).
- **Placeholder/incomplete:** stray `LoadImage` `884` = `last ned (8).png`; a `VHS_LoadVideo` `887` with empty video path.

---

## edit_inpaint.json
- **Path:** `G:\StoryBoard\workflows\edit_inpaint.json`
- **Stage/arch:** **Qwen-Image-Edit inpaint** — masked region regeneration via a source image + mask image, using the Qwen edit model + Lightning 4-step LoRA + latent noise mask.
- **Base model:** `UNETLoader` `108` = `Qwen-Image-Edit-2511-FP8_e4m3fn.safetensors`; `CLIPLoader` `93` = `qwen_2.5_vl_7b_fp8_scaled.safetensors` (type qwen_image); `VAELoader` `95` = `qwen_image_vae.safetensors`.
- **LoRA:** `102` = `qwen\Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors`.
- **Distinct custom nodes:** `TextEncodeQwenImageEditPlus`, `FluxKontextMultiReferenceLatentMethod`, `FluxKontextImageScale`, `ModelSamplingAuraFlow`, `CFGNorm` (Qwen/Kontext edit nodes, mostly core-current); core `SetLatentNoiseMask`, `VAEEncode`, `VAEDecode`, `KSampler`, `LoadImage`, `SaveImage`.
- **Key node-id contract:** source image=`41`, mask image=`42`; scale=`107` (`FluxKontextImageScale`); positive edit encode=`112`→`97`, negative=`100`→`96`; model chain `108`→LoRA `102`→`ModelSamplingAuraFlow` `94`→`CFGNorm` `98`; VAE encode=`105`→`SetLatentNoiseMask` `110` (mask from node `42` alpha); KSampler=`106` (4 steps cfg 1 euler/simple); save=`9` (`SB_inpaint`).

---

## edit_instruct.json
- **Path:** `G:\StoryBoard\workflows\edit_instruct.json`
- **Stage/arch:** **Qwen-Image-Edit instruction edit (with LoRA stack)** — whole-image instructed edit; adds a multiple-angles LoRA and a `Qwen_Snofs` LoRA on top of Lightning.
- **Base model:** unet `108` = `Qwen-Image-Edit-2511-FP8_e4m3fn.safetensors`; clip `93` = qwen_2.5_vl_7b; vae `95` = qwen_image_vae.
- **LoRAs:** Lightning `102`; `LoraLoader` `113` = `qwen\qwen-image-edit-2511-multiple-angles-lora.safetensors`; `LoraLoader` `114` = `qwen\Qwen_Snofs_1_3.safetensors` (both model+clip).
- **Distinct custom nodes:** `TextEncodeQwenImageEditPlus`, `FluxKontextMultiReferenceLatentMethod`, `FluxKontextImageScale`, `ModelSamplingAuraFlow`, `CFGNorm`, `LoraLoader`, `LoraLoaderModelOnly`; core `VAEEncode`/`VAEDecode`/`KSampler`/`LoadImage`/`SaveImage`.
- **Key node-id contract:** image=`41`→scale `107`; LoRA stack `108`→`102`→`114`→`113`→`ModelSamplingAuraFlow` `94`→`CFGNorm` `98`; CLIP from `113` output for encodes `112`/`100`; KSampler=`106`; save=`9` (`SB_edit`). Latent directly from VAE-encode `105` (no mask — full-image edit).

---

## edit_instruct_nolora.json
- **Path:** `G:\StoryBoard\workflows\edit_instruct_nolora.json`
- **Stage/arch:** **Qwen-Image-Edit instruction edit (Lightning only)** — same as `edit_instruct.json` minus the two extra LoRAs (multiple-angles + Snofs removed).
- **Base model:** unet `108` = Qwen-Image-Edit-2511-FP8; clip `93` = qwen_2.5_vl_7b; vae `95` = qwen_image_vae; only LoRA `102` = Lightning 4-step.
- **Distinct custom nodes:** `TextEncodeQwenImageEditPlus`, `FluxKontextMultiReferenceLatentMethod`, `FluxKontextImageScale`, `ModelSamplingAuraFlow`, `CFGNorm`, `LoraLoaderModelOnly`; core VAEEncode/Decode/KSampler/LoadImage/SaveImage.
- **Key node-id contract:** image=`41`→scale `107`; model `108`→LoRA `102`→`94`→`98`; CLIP directly from `93` for encodes `112`/`100`; KSampler=`106`; save=`9` (`SB_edit`).

---

## edit_camera.json
- **Path:** `G:\StoryBoard\workflows\edit_camera.json`
- **Stage/arch:** **Qwen-Image-Edit camera / angle change** — uses the multiple-angles LoRA and a baked camera-instruction prompt (`<sks> front view eye-level shot medium shot`).
- **Base model:** unet `108` = Qwen-Image-Edit-2511-FP8; clip `93` = qwen_2.5_vl_7b; vae `95` = qwen_image_vae.
- **LoRAs:** Lightning `102`; `LoraLoaderModelOnly` `109` = `qwen\qwen-image-edit-2511-multiple-angles-lora.safetensors` (model-only here, no clip-side LoRA).
- **Distinct custom nodes:** `TextEncodeQwenImageEditPlus`, `FluxKontextMultiReferenceLatentMethod`, `FluxKontextImageScale`, `ModelSamplingAuraFlow`, `CFGNorm`, `LoraLoaderModelOnly`; core VAEEncode/Decode/KSampler/LoadImage/SaveImage.
- **Key node-id contract:** image=`41`→scale `107`; model `108`→angles LoRA `109`→Lightning `102`→`94`→`98`; positive encode=`112` (baked `<sks>` camera prompt), negative=`100`; KSampler=`106`; save=`9` (`SB_camera`).
- **Placeholder/incomplete:** camera prompt `<sks> front view eye-level shot medium shot` is a default the backend overwrites.

---

## edit_outpaint.json
- **Path:** `G:\StoryBoard\workflows\edit_outpaint.json`
- **Stage/arch:** **Qwen-Image-Edit outpaint / extend** — full multi-LoRA stack (multiple-angles + Snofs, like edit_instruct) but VAE-encodes the raw loaded image directly (no FluxKontextImageScale on the latent path — the source `41` feeds `VAEEncode` `105` and the edit encodes directly).
- **Base model:** unet `108` = Qwen-Image-Edit-2511-FP8; clip `93` = qwen_2.5_vl_7b; vae `95` = qwen_image_vae.
- **LoRAs:** Lightning `102`; `LoraLoader` `113` = multiple-angles; `LoraLoader` `114` = `Qwen_Snofs_1_3.safetensors`.
- **Distinct custom nodes:** same Qwen edit set (`TextEncodeQwenImageEditPlus`, `FluxKontextMultiReferenceLatentMethod`, `ModelSamplingAuraFlow`, `CFGNorm`, `LoraLoader`, `LoraLoaderModelOnly`) — note **no `FluxKontextImageScale` node** in this file; core VAEEncode/Decode/KSampler/LoadImage/SaveImage.
- **Key node-id contract:** image=`41`→VAE encode `105` (and `image1` of encodes = `41` directly); LoRA stack `108`→`102`→`114`→`113`→`94`→`98`; encodes `112`/`100` (clip from `113`); KSampler=`106`; save=`9` (`SB_edit`).

---

## preprocess_pose.json
- **Path:** `G:\StoryBoard\workflows\preprocess_pose.json`
- **Stage/arch:** **ControlNet preprocessor — DWPose** skeleton extraction (composition prep).
- **Base model:** none (preprocessor). Uses `yolox_l.onnx` bbox detector + `dw-ll_ucoco_384_bs5.torchscript.pt` pose estimator.
- **Distinct custom nodes:** `DWPreprocessor` (comfyui_controlnet_aux); core `LoadImage`, `SaveImage`.
- **Key node-id contract:** input `LoadImage`=`1`; `DWPreprocessor`=`2` (detect body/hand/face, resolution 1024); output `SaveImage`=`9` (prefix `SB_pose`).
- **Placeholder/incomplete:** input `example.png`.

---

## preprocess_depth.json
- **Path:** `G:\StoryBoard\workflows\preprocess_depth.json`
- **Stage/arch:** **ControlNet preprocessor — Depth Anything V2**.
- **Base model:** `depth_anything_v2_vitl.pth` (auto-downloaded by the node).
- **Distinct custom nodes:** `DepthAnythingV2Preprocessor` (comfyui_controlnet_aux); core `LoadImage`, `SaveImage`.
- **Key node-id contract:** input=`1`; preprocessor=`2` (resolution 1024); output=`9` (prefix `SB_depth`).
- **Placeholder:** input `example.png`.

---

## preprocess_lineart.json
- **Path:** `G:\StoryBoard\workflows\preprocess_lineart.json`
- **Stage/arch:** **ControlNet preprocessor — Lineart**.
- **Base model:** lineart model (bundled with node pack).
- **Distinct custom nodes:** `LineArtPreprocessor` (comfyui_controlnet_aux); core `LoadImage`, `SaveImage`.
- **Key node-id contract:** input=`1`; preprocessor=`2` (coarse disable, resolution 1024); output=`9` (prefix `SB_lineart`).
- **Placeholder:** input `example.png`.

---

## preprocess_canny.json
- **Path:** `G:\StoryBoard\workflows\preprocess_canny.json`
- **Stage/arch:** **ControlNet preprocessor — Canny edges**.
- **Base model:** none (OpenCV Canny).
- **Distinct custom nodes:** `CannyEdgePreprocessor` (comfyui_controlnet_aux); core `LoadImage`, `SaveImage`.
- **Key node-id contract:** input=`1`; preprocessor=`2` (low 100 / high 200, resolution 1024); output=`9` (prefix `SB_canny`).
- **Placeholder:** input `example.png`.

---

## sam_segment.json
- **Path:** `G:\StoryBoard\workflows\sam_segment.json`
- **Stage/arch:** **SAM 3.1 concept segmentation** — the Split verb; concept prompt + tap pins → per-instance RGBA cutouts (per SAM3 memory; auto-masking retired).
- **Base model/checkpoint:** `CheckpointLoaderSimple` `2` = `sam3.1_multiplex_fp16.safetensors`.
- **Distinct custom nodes:** `SAM3_Detect` (SAM 3.1 custom node); core `CLIPTextEncode`, `InvertMask`, `JoinImageWithAlpha`, `LoadImage`, `SaveImage`.
- **Key node-id contract:** source image=`1`; ckpt=`2`; concept prompt encode=`3` (default "person"); `SAM3_Detect`=`4` (threshold 0.5, refine_iterations 2, individual_masks true; points injected by backend when provided); invert mask=`6`; RGBA join=`5`; save=`9` (prefix `SB_sam3`).
- **Notes:** requires updated ComfyUI + sam3.1 checkpoint (per memory).

---

## bg_remove.json
- **Path:** `G:\StoryBoard\workflows\bg_remove.json`
- **Stage/arch:** **Background removal (rembg / u2net)** → transparent PNG.
- **Base model:** rembg `u2net` model.
- **Distinct custom nodes:** `Image Rembg (Remove Background)` (WAS Node Suite); core `LoadImage`, `SaveImage`.
- **Key node-id contract:** source=`1`; rembg=`2` (transparency true, model u2net, background_color none); save=`9` (prefix `SB_rmbg`).
- **Placeholder:** input `example.png`.

---

## templates/preprocess_pose.sbwf.json
- **Path:** `G:\StoryBoard\workflows\templates\preprocess_pose.sbwf.json`
- **Stage/arch:** StoryBoard **custom-workflow template** (`.sbwf`) wrapping the DWPose preprocessor for app-mode import. Format = `{name, description, category, graph, inputs[], outputs[]}`.
- **Graph:** same as `preprocess_pose.json` (`LoadImage` `1` → `DWPreprocessor` `2` → `SaveImage` `9`).
- **Required node:** comfyui_controlnet_aux (`DWPreprocessor`).
- **Binding contract:** `inputs` bind `source_image` → node `1` field `image`, `resolution` → node `2` field `resolution` (default 1024); `outputs` = node `9` kind image.
- **Notes:** description tells users to re-export in API format and rebind if their node version's widgets differ.

---

## templates/preprocess_depth.sbwf.json
- **Path:** `G:\StoryBoard\workflows\templates\preprocess_depth.sbwf.json`
- **Stage/arch:** `.sbwf` template wrapping Depth Anything V2 preprocessor.
- **Graph:** `LoadImage` `1` → `DepthAnythingV2Preprocessor` `2` (`depth_anything_v2_vitl.pth`) → `SaveImage` `9`.
- **Required node:** comfyui_controlnet_aux + `depth_anything_v2_vitl` checkpoint.
- **Binding contract:** `source_image`→`1`.image, `resolution`→`2`.resolution (1024); output node `9`.

---

## templates/preprocess_lineart.sbwf.json
- **Path:** `G:\StoryBoard\workflows\templates\preprocess_lineart.sbwf.json`
- **Stage/arch:** `.sbwf` template wrapping the Lineart preprocessor.
- **Graph:** `LoadImage` `1` → `LineArtPreprocessor` `2` (coarse disable) → `SaveImage` `9`.
- **Required node:** comfyui_controlnet_aux.
- **Binding contract:** `source_image`→`1`.image, `resolution`→`2`.resolution (1024); output node `9`.

---

## templates/preprocess_canny.sbwf.json
- **Path:** `G:\StoryBoard\workflows\templates\preprocess_canny.sbwf.json`
- **Stage/arch:** `.sbwf` template wrapping the Canny preprocessor.
- **Graph:** `LoadImage` `1` → `CannyEdgePreprocessor` `2` (low 100 / high 200) → `SaveImage` `9`.
- **Required node:** comfyui_controlnet_aux.
- **Binding contract:** `source_image`→`1`.image, `low_threshold`/`high_threshold`/`resolution`→ node `2`; output node `9`.

---

## templates/bg_remove.sbwf.json
- **Path:** `G:\StoryBoard\workflows\templates\bg_remove.sbwf.json`
- **Stage/arch:** `.sbwf` template wrapping the WAS rembg background remover.
- **Graph:** `LoadImage` `1` → `Image Rembg (Remove Background)` `2` (u2net) → `SaveImage` `9`.
- **Required node:** WAS Node Suite.
- **Binding contract:** `source_image`→`1`.image; output node `9`.
- **Notes:** description tells users to swap for RMBG/BiRefNet/InSPyReNet by re-exporting + rebinding if they use a different remover.

---

# Consolidated: Required ComfyUI custom node packs + models

## Custom node packs (non-core) required across all workflows

| Pack | Nodes used | Used by |
|------|-----------|---------|
| **ComfyUI Impact Pack** | `FaceDetailer`, `UltralyticsDetectorProvider`, `IterativeImageUpscale`, `PixelKSampleUpscalerProvider` | illustrious image.json / secondpass / thirdpass / detail |
| **Detail Daemon** (`ComfyUI-DetailDaemon`) | `DetailDaemonSamplerNode` | illustrious image.json / firstpass / secondpass |
| **ComfyUI_ADV_CLIP_emb** (BlenderNeko) | `BNK_CLIPTextEncodeAdvanced` | all illustrious image passes |
| **Comfyroll (CR)** | `CR LoRA Stack`, `CR Apply LoRA Stack`, `CR Text Concatenate`, `LoRA Stack to String converter` | every image arch (LoRA injection) + image.json |
| **ComfyUI-Easy-Use** | `easy loraStackApply`, `easy cleanGpuUsed`, `easy int`, `easy float` | illustrious passes; WAN chain files |
| **Searge-SDXL** | `SeargeIntegerPair`, `Cfg Literal` (Cfg Literal may be Searge/other) | image arches (width/height + cfg literals) |
| **rgthree-comfy** | `Seed (rgthree)`, `KSampler Config (rgthree)` | nearly all files |
| **pysssss / ComfyUI-Custom-Scripts** | `ShowText\|pysssss`, `MathExpression\|pysssss` | image.json, WAN chains, SVIProFLF |
| **WAS Node Suite** | `Text Multiline`, `Text Concatenate`, `Image Rembg (Remove Background)` | image.json, video_prompt, WAN files, bg_remove |
| **StoryBoard custom** | `BranchingWildcardNode` | image.json, WAN svi_segment / SVIProFLF |
| **comfyui_controlnet_aux** | `DWPreprocessor`, `DepthAnythingV2Preprocessor`, `LineArtPreprocessor`, `CannyEdgePreprocessor` | preprocess_* + templates |
| **SAM 3.1 node** | `SAM3_Detect` | sam_segment |
| **Krea2 pack** (facok / Krea2 control) | `Krea2ControlImageEncode`, `Krea2ControlLoRALoader`, `Krea2ControlApply` | image_firstpass_krea2 |
| **ComfyUI-Ollama** | `OllamaConnectivityV2`, `OllamaOptionsV2`, `OllamaGenerateV2` | video_prompt |
| **ComfyUI-KJNodes** | `ImageResizeKJv2`, `VAELoaderKJ`, `SetImageSize` | LTX video files, WAN showcase/segment, video_prompt |
| **ComfyUI_essentials** | `GetImageSize+`, `ImageResize+`, `ImageFromBatch+`, `SimpleMath+` | WAN files |
| **ComfyMath** | `CM_IntToFloat` | WAN chains, SVIProFLF |
| **LTXVideo / LTX2 pack** | `LTXVConditioning`, `EmptyLTXVLatentVideo`, `LTXVConcatAVLatent`, `LTXVSeparateAVLatent`, `LTXVAudioVAEDecode`, `LTXVEmptyLatentAudio`, `LTXVPreprocess`, `LTXVImgToVideoInplace`, `LTX2SamplingPreviewOverride`, `LTX2_NAG`, `ManualSigmas`, `MultiImageLoader`, `LTXSequencer` | video_single, video_transition, ltx_chain |
| **WanVideoWrapper (kijai)** | `WanVideoModelLoader`, `WanVideoVAELoader`, `LoadWanVideoT5TextEncoder`, `WanVideoTextEncode`, `WanVideoEncode`, `WanVideoDecode`, `WanVideoSamplerv2`, `WanVideoSchedulerv2`, `WanVideoSetLoRAs`, `WanVideoLoraSelect`, `WanVideoSetBlockSwap`, `WanVideoBlockSwap`, `WanVideoTorchCompileSettings`, `WanVideoSVIProEmbeds`, `CreateCFGScheduleFloatList`, `INTConstant` | wan_svi_segment, wan_svi_chain_segment |
| **Native Wan SVI-Pro nodes** | `WanImageToVideoSVIProFLF`, `WanCutLastSlot`, `WanImageToVideo` | wan_svi_chain_2shot/3shot, SVIProFLF, wan_showcase_* |
| **ComfyUI-GGUF** | `UnetLoaderGGUF` | WanImageToVideoSVIProFLF_KSampler file |
| **VideoHelperSuite (VHS)** | `VHS_VideoCombine`, `VHS_GetImageCount`, `VHS_LoadVideo`, `VHS_SelectEveryNthImage` | WAN files, showcase |
| **ComfyUI-LayerStyle** | `LayerUtility: PurgeVRAM` | WAN chain files |
| **ComfyUI_Fill-Nodes (FL)** | `FL_VideoBatchSplitter`, `FL_RIFE`, `FL_ImageBatch` | wan_showcase_2nd |
| **RES4LYF / ClownSampler** | `ClownsharKSampler_Beta` | wan_showcase_2nd |
| **RTX Video Super Resolution node** | `RTXVideoSuperResolution` | LTX video, WAN showcase |
| **UnloadModel node** | `UnloadModel` | LTX video, WAN files |
| **Qwen / Kontext edit nodes** | `TextEncodeQwenImageEditPlus`, `FluxKontextMultiReferenceLatentMethod`, `FluxKontextImageScale`, `ModelSamplingAuraFlow`, `CFGNorm` | all edit_* files |
| **Misc** | `SomethingToString`, `InsertImagesToBatchIndexed`, `ImageBatchExtendWithOverlap`, `ImageBatch`, `SetUnionControlNetType`, `ModelSamplingSD3` | WAN chains/showcase, image firstpass ControlNet branches |

Note: several nodes flagged here (`SetUnionControlNetType`, `WanImageToVideoSVIProFLF`, `ModelSamplingAuraFlow`, `CFGNorm`, `FluxKontext*`, `ManualSigmas`, `WanImageToVideo`, `ImageScaleToTotalPixels`) are shipped with recent core ComfyUI or its bundled model nodes; verify against the target install.

## Models / checkpoints / UNETs referenced

**Image checkpoints/UNETs**
- `illustrious\rustoriousIL_v10.safetensors` (illustrious image.json / secondpass / thirdpass / detail)
- `illustrious\illustrij_v13.safetensors` (illustrious firstpass)
- `flux1-dev.safetensors` + `t5xxl_fp16.safetensors` + `clip_l.safetensors` + `ae.safetensors` (flux)
- `anima-base-v1.0.safetensors` + `qwen_3_06b_base.safetensors` (lumina2) + `qwen_image_vae.safetensors` (anima)
- `z_image_turbo_bf16.safetensors` + `qwen_3_4b.safetensors` + `ae.safetensors` (z-image)
- `krea2_turbo_fp8_scaled.safetensors` + `qwen3vl_4b_fp8_scaled.safetensors` + `qwen_image_vae.safetensors` (krea2)

**Edit model**
- `Qwen-Image-Edit-2511-FP8_e4m3fn.safetensors` + `qwen_2.5_vl_7b_fp8_scaled.safetensors` + `qwen_image_vae.safetensors`

**Video (LTX-2.3)**
- `DasiwaLTX23Lightspeed_treasurechestV1.safetensors` (unet)
- `gemma-3-12b-it-heretic-v2_nvfp4.safetensors` + `ltx-2.3_text_projection_bf16.safetensors` (dual clip)
- `LTX23_video_vae_bf16.safetensors`, `LTX23_audio_vae_bf16.safetensors`, `taeltx2_3.safetensors`, `ltx-2.3-spatial-upscaler-x2-1.1.safetensors`

**Video (WAN 2.2)**
- `DasiwaWAN22I2V14BTruevision_boundbiteHighV10.safetensors` / `...LowV10.safetensors` (unets)
- `wan22EnhancedNSFWCameraPrompt_nsfwFASTMOVEV2Q8H/L.gguf` (GGUF alt in SVIProFLF file)
- `umt5_xxl_fp8_e4m3fn_scaled.safetensors` (native clip) / `umt5-xxl-enc-bf16.safetensors` (wrapper T5)
- `wan_2.1_vae.safetensors`

**Prompt-gen LLM**
- Ollama `huihui_ai/qwen3-vl-abliterated:8b`

**Upscale / detector / preprocessor models**
- `4x_foolhardy_Remacri.pth`; `bbox/hand_yolov8n.pt`, `bbox/face_yolov8n_v2.pt`; `yolox_l.onnx` + `dw-ll_ucoco_384_bs5.torchscript.pt`; `depth_anything_v2_vitl.pth`; rembg `u2net`; `sam3.1_multiplex_fp16.safetensors`

**ControlNet models (image firstpass branches — several are placeholders, meta-flagged VERIFY)**
- illustrious union `SDXL\controlnet-union-sdxl-1.0\iffusion_pytorch_model_promax.safetensors` (filename looks corrupted) + dedicated `illustriousXL_v10_OPENPOSE.safetensors`
- flux `FLUX.1-dev-ControlNet-Union-Pro-2.0.safetensors`
- z-image `Z-Image-ControlNet-Union.safetensors`
- krea2 `depth-control-lora.safetensors` (Control-LoRA, not union CN)

**Notable LoRAs**
- WAN: `SVI_Wan2.2-I2V-A14B_high/low_noise_lora_v2.0_pro`, `lightx2v_I2V_14B_480p_cfg_step_distill_rank256_bf16`, `Wan_2_2_I2V_A14B_HIGH_lightx2v_4step_lora_v1030_rank_64_bf16`, `wan2.2_i2v_A14b_low_noise_lora_rank64_lightx2v_4step_1022`, `Wan21_I2V_14B_lightx2v_cfg_step_distill_lora_rank64`, `W22_Multiscene_Photoshoot_Softcore_i2v_HN/LN`, `SmoothMixAnimationStyle_High` / `SmoothMixAnimation_Low`, `bounce_test_HighNoise/LowNoise-000005`
- LTX: `LTX2.3_Breasts_Jiggle_Physics`, `LTX2.3_reasoning_I2V_V3`
- Qwen edit: `Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16`, `qwen-image-edit-2511-multiple-angles-lora`, `Qwen_Snofs_1_3`

## Common placeholder / incomplete patterns to be aware of
- `LoadImage` inputs default to `example.png` / `placeholder.png` across all preprocessor, ControlNet-branch, and edit files — the backend injects real paths.
- ControlNet branches in the image firstpass files (illustrious/flux/zimage) carry placeholder `control_net_name` values with `_meta` titles literally saying "VERIFY filename" and "VERIFY node exists"; the illustrious union filename appears truncated (`iffusion_pytorch_model_promax`).
- `SetUnionControlNetType` type widgets sometimes hold the raw menu string `"canny/lineart/anime_lineart/mlsd"` as a placeholder.
- Several files have baked non-`-1` seeds and stale `ShowText`/prompt demo text (image.json wildcard demo, showcase spellcasting prompt, chain "forest path" prompt) left from manual authoring.
- `WanImageToVideoSVIProFLF_KSampler_(Advanced).json` loads BOTH GGUF and safetensors WAN unets — ambiguous which path drives; verify.
