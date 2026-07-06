/**
 * composition-builder.js — visual shot composition, shelf + stage edition.
 *
 * ONE canvas: the stage IS the shot preview. The location backdrop, the
 * style chip (a per-scene choice made outside the builder), the placed
 * skeletons, and the cast bench all live on the same stage, rendered at the
 * shot's real output aspect (9:16 / 16:9 / 1:1 toggle in the header).
 *
 * Below the stage sits the SHELF: one scrolling row of tokens — cast
 * (green), places (blue), poses (purple) — ordered scene-roster → recency →
 * alphabetical, filtered live by search. Tap a token to add it; drag a
 * character token onto the stage to drop them at that exact spot (their
 * skeleton lands there once a reference is supplied and the pose extracted).
 *
 * Per-actor actions live in a popover on the bench token: drop/replace a
 * reference, fix it in the Workshop, retry extraction, remove from cast,
 * and the "what are they doing" line (drawn as a speech bubble on stage).
 *
 * There is no library-vs-reference mode toggle any more: picking a pose
 * token sets actionId, staging actors builds shot.composition — and a staged
 * composition wins (resolveShotIntent).
 *
 * All state lives in a module map (SB._compBuilder pattern), never the DOM.
 */
window.SB = window.SB || {};

SB.compositionBuilder = (function () {

    var _state = null;   // open builder state (null = closed)

    function _blank() {
        return {
            styleId: null,           // inherited from the scene (read-only here)
            characterIds: [],
            locationId: null,
            actionId: null,          // library pose (used only when nothing is staged)
            orientation: "portrait", // "portrait" | "landscape" | "square"
            // Per-character reference poses:
            //   characterId → { refPreview, poseUrl, extracting, pendingSpot }
            // pendingSpot = normalized stage {x,y} remembered from a shelf
            // drag, honoured as soon as the pose is extracted.
            charPoses: {},
            // Skeletons placed on the stage: x/y = normalized center,
            // scale = width as a fraction of the stage width.
            placements: [],          // [{ characterId, x, y, scale }]
            segments: {},            // characterId → prompt text
            activeActor: null,       // characterId whose bench popover is open
            searchQ: "",
            // Scene depth map: drop any image → depth auto-extracts → rides
            // on the shot as depth_image (drives depth-conditioned archs,
            // e.g. the krea2 Control-LoRA). { srcPreview, url, extracting }
            depthMap: null,
            // Scene canny/edge map: drop any image → canny auto-extracts →
            // rides on the shot as canny_image (union-ControlNet archs).
            // { srcPreview, url, extracting }
            cannyMap: null,
            // Per-control ControlNet apply strength (global per type). Sent to
            // the union apply nodes (222/232/242) for arches with a ControlNet
            // apply. Defaults match the baked values (pose full-strength since a
            // dedicated OpenPose CN drives it; depth lighter, canny/lineart high).
            ctrlStrength: { pose: 1.0, depth: 0.35, canny: 0.9 },
            // Per-control apply window (start/end percent) — user-overridable.
            ctrlStart: { pose: 0.0, depth: 0.0, canny: 0.0 },
            ctrlEnd: { pose: 1.0, depth: 0.5, canny: 0.85 },
            // Regional prompting: hard attention separation (illustrious/anima,
            // needs ComfyUI-ppm). On = Attention Couple, off = ConditioningSetMask.
            attentionCouple: true,
            // Per-character detail pass (refine step 2): re-detail each character
            // with ONLY its own LoRA (face+hand+body) so two strong character
            // LoRAs stop bleeding. On by default for multi-character shots.
            detailPass: true,
            // Per-part toggles (body/face/hand; absent key = on) + denoise override.
            detailParts: {},
            detailDenoise: null,
            // Identity mode for refine step 2 (M1-HAILMARY): "replace" = per-
            // character Qwen-edit replacement from a reference image (chained
            // back→front); "detailers" = the masked per-character detail pass.
            // Default "replace" while it is being live-validated.
            identityMode: "replace",
            // Per-character replacement-reference overrides:
            //   characterId → { url, label } (falls back to the stage ref
            //   photo, then the character's newest A-Pose).
            charRefs: {},
        };
    }

    /**
     * Output dimensions for the stage/composite at a given orientation.
     * Mirrors the generation path (SB.applyOrientation on the ~1MP portrait
     * base). Pure — unit tested.
     */
    function stageDims(orientation) {
        if (SB.applyOrientation) {
            var d = SB.applyOrientation(768, 1360, orientation || "portrait");
            return { W: d.width, H: d.height };
        }
        if (orientation === "landscape") return { W: 1360, H: 768 };
        if (orientation === "square") return { W: 1024, H: 1024 };
        return { W: 768, H: 1360 };
    }

    /**
     * Staged composition beats a library pose: if anything is placed on the
     * stage or any actor has a segment line, the shot is a stage shot and
     * actionId is dropped. Pure — unit tested.
     */
    function resolveShotIntent(st) {
        var segs = st.segments || {};
        var hasSegs = Object.keys(segs).some(function (k) {
            return (segs[k] || "").trim().length > 0;
        });
        var staged = (st.placements || []).length > 0 || hasSegs;
        return {
            mode: staged ? "stage" : "library",
            actionId: staged ? null : (st.actionId || null),
        };
    }

    /**
     * Pixel rect for a placement on a W×H canvas, preserving the pose map's
     * aspect ratio. Pure — unit tested.
     */
    function placementRect(p, W, H, imgW, imgH) {
        var w = Math.max(8, p.scale * W);
        var h = imgW > 0 ? w * (imgH / imgW) : w;
        return {
            x: Math.round(p.x * W - w / 2),
            y: Math.round(p.y * H - h / 2),
            w: Math.round(w),
            h: Math.round(h),
        };
    }

    // ── Control-map frame reconciliation ────────────────────────────────
    // Every control map (pose / depth / canny) is a rendering of the SAME
    // reference the SAM cutout came from, but a preprocessor may emit its map at
    // a DIFFERENT aspect (DWPose resizes/pads to its own resolution) than the SAM
    // cutout, which is the reference's untouched size. A normalized rect measured
    // in one frame is therefore NOT comparable to one measured in another — that
    // incoherence is why the mask can land much smaller than the pose. These map
    // a normalized rect between a source-map frame (aspect `srcAR = w/h`) and the
    // canonical reference frame (`refAR`), assuming the reference content sits
    // centered/letterboxed within the map (how resize-and-pad preprocessors
    // behave). Both are the identity when the aspects already match.
    function _toRefN(rn, srcAR, refAR) {
        if (!rn || !srcAR || !refAR || Math.abs(srcAR - refAR) < 1e-4) return rn;
        var o = { x: rn.x, y: rn.y, w: rn.w, h: rn.h };
        if (srcAR > refAR) {                 // map wider than the ref → ref is full-height, centered in x
            var cw = refAR / srcAR;
            o.x = (rn.x - (1 - cw) / 2) / cw; o.w = rn.w / cw;
        } else {                             // map taller than the ref → ref is full-width, centered in y
            var ch = srcAR / refAR;
            o.y = (rn.y - (1 - ch) / 2) / ch; o.h = rn.h / ch;
        }
        return o;
    }
    function _fromRefN(rn, srcAR, refAR) {
        if (!rn || !srcAR || !refAR || Math.abs(srcAR - refAR) < 1e-4) return rn;
        var o = { x: rn.x, y: rn.y, w: rn.w, h: rn.h };
        if (srcAR > refAR) {
            var cw = refAR / srcAR;
            o.x = rn.x * cw + (1 - cw) / 2; o.w = rn.w * cw;
        } else {
            var ch = srcAR / refAR;
            o.y = rn.y * ch + (1 - ch) / 2; o.h = rn.h * ch;
        }
        return o;
    }
    // Aspect ratio (w/h) of a loaded image, or null.
    function _imgAR(img) {
        return (img && img.naturalWidth && img.naturalHeight)
            ? img.naturalWidth / img.naturalHeight : null;
    }
    // One-shot diagnostic (per kind): prints the control map's real dimensions +
    // aspect against the reference (SAM) aspect, so a frame mismatch is visible in
    // the console instead of needing to be measured by hand.
    var _loggedFrames = {};
    function _logFrame(kind, img, refAR) {
        if (_loggedFrames[kind] || !img) return;
        _loggedFrames[kind] = true;
        var ar = _imgAR(img);
        var mism = ar && refAR && Math.abs(ar - refAR) > 0.01;
        console.log("[comp frame] " + kind + " map " + img.naturalWidth + "x" +
            img.naturalHeight + " (AR " + (ar ? ar.toFixed(3) : "?") +
            ") vs reference AR " + (refAR ? refAR.toFixed(3) : "?") +
            (mism ? "  <- MISMATCH, reconciled to reference frame" : "  <- match"));
    }

    // ── Vector silhouette ───────────────────────────────────────────────
    // The SAM mask is flat (1 colour), so trace it ONCE into a normalized [0,1]
    // polygon (scanline min/max edges — robust for a single subject; fills
    // concavities, which is fine for an AC region). From then on the silhouette
    // is resolution-independent: it rasterizes crisp at any size and drops into
    // any box with a single transform, so there's no per-source raster crop in a
    // possibly-mismatched pixel frame — the whole class of frame bugs disappears.
    // `px` is RGBA image data; alpha = the silhouette.
    function _maskToPolygon(px, w, h, thresh) {
        thresh = thresh || 16;
        var step = Math.max(1, Math.round(h / 96));   // ~96 vertical samples
        var right = [], left = [];
        for (var y = 0; y < h; y += step) {
            var mn = -1, mx = -1;
            for (var x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > thresh) { if (mn < 0) mn = x; mx = x; }
            if (mn >= 0) { left.push([mn / w, y / h]); right.push([(mx + 1) / w, y / h]); }
        }
        if (right.length < 2) return null;
        return right.concat(left.reverse());          // down the right edge, up the left
    }
    // Trace a normalized poly into `ctx` as a path, mapping each point from the
    // reference frame through the crop box `cn` into the destination rect `r`
    // (identical math to the raster composites, but exact). Caller fills/clips.
    function _drawPolyN(ctx, polyN, cn, r) {
        if (!polyN || polyN.length < 3) return false;
        ctx.beginPath();
        for (var i = 0; i < polyN.length; i++) {
            var rx = cn ? (polyN[i][0] - cn.x) / cn.w : polyN[i][0];
            var ry = cn ? (polyN[i][1] - cn.y) / cn.h : polyN[i][1];
            var x = r.x + rx * r.w, y = r.y + ry * r.h;
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
        return true;
    }

    // Skeletons are extracted at this resolution (matches the normalized ref
    // cap) and the composite renders at 2× the output dims — both keep the
    // pose lines crisp when the conditioning map is scaled up at generation.
    var POSE_EXTRACT_RES = 1536;
    // Composite control maps at the shot's output size (matches the generated
    // image; ComfyUI resamples control maps to the latent anyway, so 2× just
    // bloated storage/upload).
    var COMPOSITE_SCALE = 1;

    /**
     * Composite every placed skeleton onto one black pose map (the standard
     * OpenPose background) at 2× the shot's output resolution — which follows
     * the builder's orientation unless explicit dims are passed. Images load
     * through the same-origin ComfyUI proxy so the canvas stays untainted.
     * @returns {Promise<string>} PNG data URL
     */
    function compositePoseMap(st, W, H) {
        var d = stageDims(st.orientation);
        W = W || d.W * COMPOSITE_SCALE; H = H || d.H * COMPOSITE_SCALE;
        var canvas = document.createElement("canvas");
        canvas.width = W; canvas.height = H;
        var ctx = canvas.getContext("2d");
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, W, H);

        var jobs = st.placements.map(function (p) {
            var cp = st.charPoses[p.characterId];
            if (!cp || !cp.poseUrl || !_ctrlOf(cp, "pose").on) return Promise.resolve(null);
            return new Promise(function (resolve) {
                var img = new Image();
                img.onload = function () {
                    resolve({ p: p, img: img, cn: _cropN(cp),
                              strength: _ctrlOf(cp, "pose").strength });
                };
                img.onerror = function () { resolve(null); };
                img.src = SB.resolveImageUrl(cp.poseUrl);
            });
        });

        return Promise.all(jobs).then(function (loaded) {
            loaded.filter(Boolean).forEach(function (item) {
                // Crop the skeleton to the SAME subject region as depth/canny/
                // mask (_cropN) so all controls align. The placement box takes
                // the crop's TRUE PIXEL aspect (fractions × the map's pixel
                // dims) — passing the normalized fractions as if they were an
                // aspect distorted every map by the ref's AR for non-square
                // refs (fixed 2026-07-06).
                var img = item.img, cn = item.cn;
                var sx = cn ? cn.x * img.naturalWidth : 0;
                var sy = cn ? cn.y * img.naturalHeight : 0;
                var sw = cn ? cn.w * img.naturalWidth : img.naturalWidth;
                var sh = cn ? cn.h * img.naturalHeight : img.naturalHeight;
                var r = placementRect(item.p, W, H, sw, sh);
                // "lighter" merges overlapping skeletons instead of black
                // boxes covering each other (pose maps are lines on black).
                ctx.globalCompositeOperation = "lighter";
                ctx.globalAlpha = 1;
                ctx.drawImage(img, sx, sy, sw, sh, r.x, r.y, r.w, r.h);
            });
            ctx.globalAlpha = 1;
            return canvas.toDataURL("image/png");
        });
    }

    function _loadImg(url) {
        return new Promise(function (resolve) {
            if (!url) return resolve(null);
            var img = new Image();
            img.onload = function () { resolve(img); };
            img.onerror = function () { resolve(null); };
            img.src = url;
        });
    }

    // Normalized crop region for an actor's control maps: the UNION of the SAM
    // subject silhouette bounds (full subject incl. hair) and the pose skeleton
    // bounds (arms/legs may reach past the silhouette). Cropping to the union
    // means neither the hair (mask) nor the limbs (skeleton) get clipped, and
    // pose/depth/canny/mask all crop to the SAME box → aligned.
    function _cropN(cp) {
        var m = cp && cp.maskRectN, c = cp && cp.cutRectN;
        if (m && c) {
            var x = Math.min(m.x, c.x), y = Math.min(m.y, c.y);
            var x2 = Math.max(m.x + m.w, c.x + c.w), y2 = Math.max(m.y + m.h, c.y + c.h);
            return { x: x, y: y, w: x2 - x, h: y2 - y };
        }
        return m || c || null;
    }

    // One-shot per-actor stage-geometry diagnostic (console). The pose map,
    // subject mask and reference can live in DIFFERENT pixel frames (DWPose
    // resizes/pads to its own resolution; SAM returns the ref frame).
    // cutRectN is measured on the pose map, maskRectN on the mask — if their
    // aspects diverge, the union (_cropN) mixes frames and every consumer
    // (skeleton preview, mask overlay, control composites) misplaces content.
    // This prints everything needed to confirm/measure that from a live repro.
    var _geomLogged = {};
    function _logPlacedGeom(cp, who) {
        if (!cp || !cp.poseUrl || _geomLogged[who]) return;
        _geomLogged[who] = true;
        Promise.all([
            _loadImg(SB.resolveImageUrl(cp.poseUrl)),
            cp.maskCutUrl ? _loadImg(cp.maskCutUrl) : Promise.resolve(null),
            cp.refPreview ? _loadImg(cp.refPreview) : Promise.resolve(null),
        ]).then(function (im) {
            function dim(i) {
                return i ? i.naturalWidth + "x" + i.naturalHeight +
                    " (AR " + (_imgAR(i) || 0).toFixed(3) + ")" : "—";
            }
            function rect(r) {
                return r ? "{x:" + r.x.toFixed(3) + ",y:" + r.y.toFixed(3) +
                    ",w:" + r.w.toFixed(3) + ",h:" + r.h.toFixed(3) + "}" : "null";
            }
            console.log("[comp geom v41] " + who +
                (cp.poseMapW ? " (poseMap " + cp.poseMapW + "x" + cp.poseMapH + ")" : " (no poseMap dims — legacy draft)") +
                "\n  pose map " + dim(im[0]) + "  mask " + dim(im[1]) + "  ref " + dim(im[2]) +
                "\n  cutRectN " + rect(cp.cutRectN) + "  maskRectN " + rect(cp.maskRectN) +
                "\n  union " + rect(_cropN(cp)));
        });
    }

    /**
     * Preview geometry for a placed skeleton (.cb-placed). Every consumer of a
     * placement (pose/depth/canny composites, mask overlay, region masks) maps
     * the NORMALIZED crop union (_cropN) into placementRect, treating the
     * union's normalized w/h as the box aspect — drawImage then STRETCHES the
     * source crop to fill that rect, ignoring its pixel aspect. WYSIWYG
     * therefore requires the stage preview to do the exact same thing: the
     * .cb-placed box takes the normalized union aspect, and the skeleton cut
     * (poseCutUrl = the cutRectN region) is stretched — width AND height, its
     * natural aspect deliberately ignored — into its sub-rect of the box.
     * The box aspect is the union's TRUE PIXEL aspect (normalized fractions ×
     * the pose map's pixel dims, stored at extraction) — matching the
     * composites, which since 2026-07-06 place crops at their real pixel
     * aspect (the earlier normalized-fractions-as-aspect convention distorted
     * every map by the ref's AR for non-square refs). Falls back to the
     * normalized aspect for drafts predating poseMapW/H. Pure — unit tested.
     */
    function placedPreviewGeom(cp) {
        var cn = _cropN(cp), c = cp && cp.cutRectN;
        if (!cn || !c || !cp.poseCutUrl || !cn.w || !cn.h) return null;
        var boxAR = (cp.poseMapW && cp.poseMapH)
            ? (cn.w * cp.poseMapW) / (cn.h * cp.poseMapH)
            : cn.w / cn.h;
        return {
            boxAR: boxAR,
            img: {
                x: (c.x - cn.x) / cn.w, y: (c.y - cn.y) / cn.h,
                w: c.w / cn.w, h: c.h / cn.h,
            },
        };
    }

    /**
     * Composite an overall depth or canny control map from the placed actors:
     * each actor's ref-derived map (depthUrl / cannyUrl) is cut to the same
     * region as its skeleton (cutRectN), clipped to its SAM silhouette, and
     * blended at its per-actor strength — over the dropped image as an optional
     * full-frame backdrop. Returns a PNG data URL, or null when nothing
     * contributes. kind = "depth" | "canny".
     */
    function compositeControlMap(st, kind) {
        var d = stageDims(st.orientation);
        var W = d.W * COMPOSITE_SCALE, H = d.H * COMPOSITE_SCALE;
        var uk = kind + "Url";
        var dropped = kind === "depth" ? st.depthMap : st.cannyMap;
        var backdropUrl = (dropped && dropped.url) ? SB.resolveImageUrl(dropped.url) : null;

        var contributors = st.placements.filter(function (p) {
            var cp = st.charPoses[p.characterId];
            return cp && cp[uk] && _ctrlOf(cp, kind).on;
        });
        if (!contributors.length && !backdropUrl) return Promise.resolve(null);

        var jobs = contributors.map(function (p) {
            var cp = st.charPoses[p.characterId];
            return Promise.all([
                _loadImg(SB.resolveImageUrl(cp[uk])),
                cp.maskCutUrl ? _loadImg(cp.maskCutUrl) : Promise.resolve(null),
            ]).then(function (imgs) {
                if (!imgs[0]) return null;
                return { p: p, img: imgs[0], mimg: imgs[1],
                         cn: _cropN(cp), strength: _ctrlOf(cp, kind).strength };
            });
        });

        return Promise.all([_loadImg(backdropUrl), Promise.all(jobs)]).then(function (rr) {
            var canvas = document.createElement("canvas");
            canvas.width = W; canvas.height = H;
            var ctx = canvas.getContext("2d");
            ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
            if (rr[0]) ctx.drawImage(rr[0], 0, 0, W, H);
            rr[1].filter(Boolean).forEach(function (it) {
                var img = it.img, cn = it.cn;
                var sx = cn ? cn.x * img.naturalWidth : 0;
                var sy = cn ? cn.y * img.naturalHeight : 0;
                var sw = cn ? cn.w * img.naturalWidth : img.naturalWidth;
                var sh = cn ? cn.h * img.naturalHeight : img.naturalHeight;
                // True pixel aspect (see compositePoseMap) — no AR distortion.
                var r = placementRect(it.p, W, H, sw, sh);
                // Offscreen layer: draw the actor's map, then clip to its
                // silhouette (destination-in uses the cutout's alpha).
                var lc = document.createElement("canvas");
                lc.width = W; lc.height = H;
                var lctx = lc.getContext("2d");
                lctx.drawImage(img, sx, sy, sw, sh, r.x, r.y, r.w, r.h);
                if (it.mimg) {
                    var m = it.mimg;
                    lctx.globalCompositeOperation = "destination-in";
                    lctx.drawImage(m, cn ? cn.x * m.naturalWidth : 0,
                        cn ? cn.y * m.naturalHeight : 0,
                        cn ? cn.w * m.naturalWidth : m.naturalWidth,
                        cn ? cn.h * m.naturalHeight : m.naturalHeight,
                        r.x, r.y, r.w, r.h);
                }
                ctx.globalCompositeOperation = (kind === "canny") ? "lighter" : "source-over";
                ctx.globalAlpha = 1;   // clean map; the apply-node strength does the weighting
                ctx.drawImage(lc, 0, 0);
            });
            ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
            return canvas.toDataURL("image/png");
        });
    }

    /**
     * Per-actor region masks for masked / regional prompting. For every placed
     * actor that has a "what are they doing" line, paint a soft white ellipse
     * over its placement box on a black canvas → { prompt, mask } (data URL).
     * Native ConditioningSetMask on the backend — model-agnostic across every
     * arch, no ControlNet model needed. Synchronous (geometry only).
     */
    function compositeRegionMasks(st) {
        if (!st.placements || !st.placements.length) return Promise.resolve([]);
        var d = stageDims(st.orientation);
        // Match the generated image size (like the pose/control composites).
        var W = d.W, H = d.H;
        var jobs = st.placements.map(function (p) {
            // Every placed character becomes a region (its full prompt is built
            // at generation time from the arch-resolved char view).
            var cp = st.charPoses[p.characterId] || {};
            var cn = _cropN(cp);
            return _loadImg(cp.maskUrl || null).then(function (mimg) {
                // True pixel aspect of the crop (see compositePoseMap): from
                // the mask's own frame, the stored pose-map dims, or the
                // pixel cutRect — in that order.
                var iw, ih;
                if (cn && mimg) { iw = cn.w * mimg.naturalWidth; ih = cn.h * mimg.naturalHeight; }
                else if (cn && cp.poseMapW && cp.poseMapH) { iw = cn.w * cp.poseMapW; ih = cn.h * cp.poseMapH; }
                else if (cp.cutRect) { iw = cp.cutRect.w; ih = cp.cutRect.h; }
                else { iw = 2; ih = 3; }
                var r = placementRect(p, W, H, iw, ih);
                var canvas = document.createElement("canvas");
                canvas.width = W; canvas.height = H;
                var ctx = canvas.getContext("2d");
                ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
                if (mimg) {
                    ctx.drawImage(mimg, cn ? cn.x * mimg.naturalWidth : 0,
                        cn ? cn.y * mimg.naturalHeight : 0,
                        cn ? cn.w * mimg.naturalWidth : mimg.naturalWidth,
                        cn ? cn.h * mimg.naturalHeight : mimg.naturalHeight,
                        r.x, r.y, r.w, r.h);
                } else {
                    ctx.fillStyle = "#fff";
                    ctx.beginPath();
                    ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2,
                        Math.max(4, r.w / 2), Math.max(4, r.h / 2), 0, 0, Math.PI * 2);
                    ctx.fill();
                }
                return { characterId: p.characterId, mask: canvas.toDataURL("image/png") };
            });
        });
        return Promise.all(jobs).then(function (arr) {
            return arr.filter(Boolean);
        });
    }

    /**
     * Stage preview: every placed actor's SAM silhouette, cut to its region and
     * tinted, on one transparent full-stage layer — shown translucent over the
     * stage when the "masks" chip is on. Returns a data URL, or null when no
     * subject masks exist yet.
     */
    function _maskPreview(st) {
        var d = stageDims(st.orientation);
        var W = d.W, H = d.H;
        var jobs = (st.placements || []).filter(function (p) {
            var cp = st.charPoses[p.characterId];
            return cp && cp.maskCutUrl;
        }).map(function (p) {
            var cp = st.charPoses[p.characterId];
            return _loadImg(cp.maskCutUrl).then(function (m) {
                return m ? { p: p, m: m, cn: _cropN(cp) } : null;
            });
        });
        return Promise.all(jobs).then(function (items) {
            items = items.filter(Boolean);
            if (!items.length) return null;
            var canvas = document.createElement("canvas");
            canvas.width = W; canvas.height = H;
            var ctx = canvas.getContext("2d");
            items.forEach(function (it) {
                var m = it.m, cn = it.cn;
                // True pixel aspect (see compositePoseMap) — the overlay now
                // shows the silhouette at its REAL proportions.
                var r = placementRect(it.p, W, H,
                                      cn ? cn.w * m.naturalWidth : m.naturalWidth,
                                      cn ? cn.h * m.naturalHeight : m.naturalHeight);
                var lc = document.createElement("canvas");
                lc.width = W; lc.height = H;
                var lctx = lc.getContext("2d");
                lctx.drawImage(m, cn ? cn.x * m.naturalWidth : 0,
                    cn ? cn.y * m.naturalHeight : 0,
                    cn ? cn.w * m.naturalWidth : m.naturalWidth,
                    cn ? cn.h * m.naturalHeight : m.naturalHeight,
                    r.x, r.y, r.w, r.h);
                lctx.globalCompositeOperation = "source-in";
                lctx.fillStyle = "rgba(167,139,250,.6)";
                lctx.fillRect(0, 0, W, H);
                ctx.drawImage(lc, 0, 0);
            });
            return canvas.toDataURL("image/png");
        });
    }

    /**
     * Bounding box of pixels with alpha above `min` (post-keying), in source
     * pixels. Null when nothing is opaque. Pure — unit tested.
     */
    function alphaBounds(px, w, h, min) {
        min = min == null ? 16 : min;
        var minX = w, minY = h, maxX = -1, maxY = -1;
        for (var y = 0; y < h; y++) {
            for (var x = 0; x < w; x++) {
                if (px[(y * w + x) * 4 + 3] > min) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
        if (maxX < 0) return null;
        return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
    }

    /**
     * Display version of a pose map: the black OpenPose background keyed to
     * transparency (alpha = max(r,g,b) per pixel, preserving anti-aliased
     * line edges), then CROPPED to the skeleton's bounding box (+pad) so the
     * stage hit-area matches what you see. Returns { canvas, rect } where
     * rect is the source-pixel crop (null = no crop, full frame kept). The
     * crop rect is canonical: the composite draws the same region, so the
     * stage stays WYSIWYG. Pure over an injectable document — unit tested.
     */
    function poseCutCanvas(img, doc, pad) {
        var d = doc || document;
        pad = pad == null ? 6 : pad;
        var W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
        var canvas = d.createElement("canvas");
        canvas.width = W; canvas.height = H;
        var ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        var data = ctx.getImageData(0, 0, W, H);
        var px = data.data;
        for (var i = 0; i < px.length; i += 4) {
            var a = px[i] > px[i + 1] ? px[i] : px[i + 1];
            if (px[i + 2] > a) a = px[i + 2];
            px[i + 3] = a;
        }
        ctx.putImageData(data, 0, 0);

        var b = alphaBounds(px, W, H, 16);
        if (!b) return { canvas: canvas, rect: null };
        var x0 = Math.max(0, b.x - pad), y0 = Math.max(0, b.y - pad);
        var rect = {
            x: x0, y: y0,
            w: Math.min(W, b.x + b.w + pad) - x0,
            h: Math.min(H, b.y + b.h + pad) - y0,
        };
        if (rect.w >= W && rect.h >= H) return { canvas: canvas, rect: null };
        var c2 = d.createElement("canvas");
        c2.width = rect.w; c2.height = rect.h;
        c2.getContext("2d").drawImage(canvas, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
        return { canvas: c2, rect: rect };
    }

    /** Compute + cache the transparent cropped display copy of a skeleton. */
    function _ensurePoseCut(charId) {
        var cp = _state && _state.charPoses[charId];
        if (!cp || !cp.poseUrl || cp.poseCutUrl || cp._cutBusy) return;
        cp._cutBusy = true;
        var img = new Image();
        img.onload = function () {
            var cur = _state && _state.charPoses[charId];
            if (!cur) return;
            cur._cutBusy = false;
            try {
                var res = poseCutCanvas(img);
                cur.poseCutUrl = res.canvas.toDataURL("image/png");
                cur.cutRect = res.rect;
                // Pose-map pixel dims — placedPreviewGeom needs them to give
                // the preview box its TRUE pixel aspect.
                cur.poseMapW = img.naturalWidth;
                cur.poseMapH = img.naturalHeight;
                // Normalized crop (fractions of the pose image) so the same
                // real region can be cut from the ref's depth/canny/mask, which
                // may have different pixel dimensions.
                cur.cutRectN = res.rect ? {
                    x: res.rect.x / img.naturalWidth, y: res.rect.y / img.naturalHeight,
                    w: res.rect.w / img.naturalWidth, h: res.rect.h / img.naturalHeight,
                } : null;
                _render();
            } catch (e) {
                // Tainted canvas or similar — the opaque original still works.
                console.warn("[comp] pose cut failed:", e);
            }
        };
        img.onerror = function () {
            var cur = _state && _state.charPoses[charId];
            if (cur) cur._cutBusy = false;
        };
        img.src = SB.resolveImageUrl(cp.poseUrl);
    }

    function _ents(t) { return SB.loadEntities(t) || []; }

    /**
     * Shelf ordering — scales to 100+ entities: scene-roster members first,
     * then recently-generated-with, then the rest alphabetically. Combined
     * with the one-row scrolling tray + search, the shelf's footprint stays
     * constant no matter the library size.
     */
    function _sortForPalette(list, type, recencyMap, rosterIds) {
        var roster = {};
        (rosterIds || []).forEach(function (id) { roster[id] = true; });
        return list.slice().sort(function (a, b) {
            var ra = roster[a.id] ? 1 : 0, rb = roster[b.id] ? 1 : 0;
            if (ra !== rb) return rb - ra;
            var ta = recencyMap[a.id] || 0, tb = recencyMap[b.id] || 0;
            if (ta !== tb) return tb - ta;
            return (a.name || "").localeCompare(b.name || "");
        });
    }

    /** entityId → newest asset createdAt (one registry scan per render). */
    function _recencyMap() {
        var map = {};
        (SB.assets.query({ type: "image" }) || []).forEach(function (a) {
            var se = a.sourceEntity || {};
            ["style", "character", "location", "action"].forEach(function (k) {
                var ref = se[k];
                if (ref && ref.id && (a.createdAt || 0) > (map[ref.id] || 0)) {
                    map[ref.id] = a.createdAt || 0;
                }
            });
        });
        return map;
    }

    function _matches(e, q) {
        if (!q) return true;
        q = q.toLowerCase();
        return (e.tag || "").toLowerCase().indexOf(q) >= 0 ||
               (e.name || "").toLowerCase().indexOf(q) >= 0;
    }

    function _thumbFor(entityId) {
        var a = SB.assets.query({ entityId: entityId, type: "image" })[0];
        return a ? a.url : null;
    }

    function _byId(list, id) {
        return (list || []).find(function (e) { return e.id === id; }) || null;
    }

    /**
     * Stable partition: entities READY for the arch first, the rest (dimmed,
     * inert in the shelf) after — order inside each half preserved. Pure —
     * unit tested.
     */
    function partitionByReady(list, isReady) {
        var yes = [], no = [];
        (list || []).forEach(function (e) { (isReady(e) ? yes : no).push(e); });
        return yes.concat(no);
    }

    /** One-line description of the composition ("kael & lyra — sword_strike — crystal_keep"). */
    function _summary(st, chars, locs, acts) {
        var names = st.characterIds.map(function (id) {
            var c = _byId(chars, id);
            return c ? c.tag : null;
        }).filter(Boolean);
        var bits = [];
        if (names.length) bits.push(names.join(" & "));
        var intent = resolveShotIntent(st);
        if (intent.mode === "library") {
            var a = _byId(acts, st.actionId);
            if (a) bits.push(a.tag);
        } else if (st.placements && st.placements.length) {
            bits.push("posed shot");
        }
        var l = _byId(locs, st.locationId);
        if (l) bits.push(l.tag);
        return bits.join(" — ");
    }

    // ---- Draft persistence (survives refresh) ----
    // The draft is written durably (SB.db / IndexedDB, project-scoped) so a page
    // refresh — not just an accidental close — resumes the in-progress shot.

    var _persistTimer = null;

    // Debounced write: rapid renders (drags, typing) coalesce into one save.
    function _persist() {
        if (_persistTimer) return;
        _persistTimer = setTimeout(function () {
            _persistTimer = null;
            if (SB.saveCompositionDraft) SB.saveCompositionDraft(_state);
        }, 400);
    }

    // Flush any pending debounced save immediately (called on close/commit).
    function _persistNow() {
        if (_persistTimer) { clearTimeout(_persistTimer); _persistTimer = null; }
        if (SB.saveCompositionDraft) SB.saveCompositionDraft(_state);
    }

    // Strip transient UI flags from a restored draft so a snapshot taken
    // mid-extraction doesn't come back as a stuck spinner. Mutates + returns st.
    function _sanitizeDraft(st) {
        if (!st || typeof st !== "object") return st;
        st.activeActor = null;
        st.searchQ = "";
        var cps = st.charPoses || {};
        Object.keys(cps).forEach(function (k) {
            if (cps[k]) cps[k].extracting = false;
        });
        if (st.depthMap) st.depthMap.extracting = false;
        if (st.cannyMap) st.cannyMap.extracting = false;
        // Drafts saved before M1-HAILMARY lack the identity-mode fields.
        if (st.identityMode !== "detailers" && st.identityMode !== "replace") {
            st.identityMode = "replace";
        }
        if (!st.charRefs || typeof st.charRefs !== "object") st.charRefs = {};
        return st;
    }

    // ---- Open / close ----

    // The style is a per-scene choice made OUTSIDE the builder. Resolve it from
    // the current scene (or the side-form fallback). Returns a styleId or null.
    function _resolveSceneStyle() {
        var sceneEl = document.querySelector('input[name="sceneLabel"]');
        var scene = sceneEl ? sceneEl.value.trim() : "";
        var sid = (scene && SB.getSceneStyle) ? SB.getSceneStyle(scene) : null;
        if (!sid) {
            var h = document.querySelector('input[name="styleId"]');
            if (h && h.value) sid = h.value;
        }
        return sid || null;
    }

    function open() {
        // Resume the durable draft when nothing is in memory (fresh page load).
        if (!_state) {
            _state = _sanitizeDraft(SB.loadCompositionDraft && SB.loadCompositionDraft())
                || _blank();
        }
        // Style ALWAYS tracks the current scene — re-resolve on every open so a
        // resumed draft can't freeze a stale style. (The old `if (!styleId)` guard
        // meant a saved draft kept whatever style it was built with until "New",
        // which read as the picker being stuck on one style.) Scene wins; the
        // draft's styleId is only a fallback when no scene style is set.
        var sceneStyle = _resolveSceneStyle();
        if (sceneStyle) _state.styleId = sceneStyle;
        _render();
    }

    function close() {
        // Keep _state as an in-memory DRAFT AND flush it durably so an accidental
        // close (or clicking the backdrop) or a refresh doesn't lose the shot —
        // reopening resumes it. "New" clears it; committing keeps it to re-add.
        _persistNow();
        var el = document.getElementById("cbOverlay");
        if (el) el.remove();
    }

    // Discard the current draft and start a fresh shot (keeps the scene style).
    function newDraft() {
        if (_state && (_state.characterIds.length || _state.placements.length) &&
            !window.confirm("Start a new shot? This clears the current draft.")) return;
        if (_persistTimer) { clearTimeout(_persistTimer); _persistTimer = null; }
        _state = null;
        if (SB.clearCompositionDraft) SB.clearCompositionDraft();
        open();
    }

    // ---- Render (idempotent — everything reads from _state) ----

    /** Object-fit:contain for the stage inside its wrapper, at true output aspect. */
    function _fitStage() {
        if (!_state) return;
        var wrap = document.getElementById("cbStageWrap");
        var stage = document.getElementById("cbStage");
        if (!wrap || !stage) return;
        var d = stageDims(_state.orientation);
        var cw = wrap.clientWidth, ch = wrap.clientHeight;
        if (!cw || !ch) return;
        var s = Math.min(cw / d.W, ch / d.H);
        stage.style.width = Math.floor(d.W * s) + "px";
        stage.style.height = Math.floor(d.H * s) + "px";
    }
    if (window.addEventListener) window.addEventListener("resize", _fitStage);

    function _popoverHtml(st, c, cp, placed) {
        var esc = SB.escapeHtml;
        var id = c.id;
        var hint = "";
        if (cp.extracting) hint = "extracting the pose…";
        else if (cp.refPreview && !cp.poseUrl) hint = "extraction failed — retry, or fix the photo";
        else if (cp.poseUrl && !placed) hint = "drag the skeleton onto the stage";
        else if (!cp.refPreview) hint = "drop a reference photo — the pose walks out of it";
        return '<div class="cb2-pop" data-cb-pop="' + esc(id) + '">' +
            (cp.refPreview ? '<img class="cb2-pop-ref" src="' + esc(cp.refPreview) + '" alt="reference" />' : '') +
            (cp.maskUrl ? '<img class="cb2-pop-mask" src="' + esc(cp.maskUrl) + '" alt="subject mask" title="auto-detected subject mask (SAM)" />' : '') +
            '<div class="cb2-pop-row">' +
                '<button type="button" class="cb2-pop-act" data-cb-refdrop="' + esc(id) + '" title="' +
                    (cp.refPreview ? 'Replace the reference photo' : 'Drop or pick a reference photo') + '">' +
                    SB.craftIcon("image", 12) + ' ' + (cp.refPreview ? 'new ref' : 'add ref') + '</button>' +
                (cp.refPreview
                    ? '<button type="button" class="cb2-pop-act" data-cb-ws="' + esc(id) + '" title="Fix in the Workshop (re-pose, re-angle, erase…)">' +
                          SB.craftIcon("wand", 12) + ' fix</button>'
                    : '') +
                (cp.refPreview && !cp.poseUrl && !cp.extracting
                    ? '<button type="button" class="cb2-pop-act" data-cb-retry="' + esc(id) + '" title="Retry pose extraction">' +
                          SB.craftIcon("pose", 12) + ' retry</button>'
                    : '') +
                '<button type="button" class="cb2-pop-act cb2-pop-act--x" data-cb-uncast="' + esc(id) + '" title="Remove from the cast">&times;</button>' +
            '</div>' +
            '<input type="text" class="cb2-pop-line" data-cb-seg="' + esc(id) + '" ' +
                'placeholder="what is ' + esc(c.name) + ' doing?" ' +
                'value="' + esc(st.segments[id] || "") + '" />' +
            (cp.poseUrl ? _ctrlTabsHtml(st, id, cp) : '') +
            (hint ? '<div class="cb2-pop-hint">' + hint + '</div>' : '') +
        '</div>';
    }

    /**
     * Per-actor ControlNet panel: three tabs (pose / depth / canny). The active
     * tab shows an on/off toggle and a strength slider (0–1 = its opacity in the
     * composited control map). Depth/canny are pre-warmed from the ref on add.
     */
    function _ctrlTabsHtml(st, id, cp) {
        var esc = SB.escapeHtml;
        var active = cp._ctrlTab || "pose";
        var tabs = CONTROL_KINDS.map(function (k) {
            var c = _ctrlOf(cp, k);
            return '<button type="button" class="cb2-ctrl-tab' +
                (active === k ? ' cb2-ctrl-tab--sel' : '') +
                (c.on ? ' cb2-ctrl-tab--on' : '') +
                '" data-cb-ctrltab="' + esc(id + '|' + k) + '">' + esc(k) + '</button>';
        }).join('');
        var cur = _ctrlOf(cp, active);
        var ready = active === "pose" ? !!cp.poseUrl : !!cp[active + "Url"];
        var busy = active === "pose" ? cp.extracting : cp["_" + active + "Busy"];
        var note = busy ? " (extracting…)" : (ready ? "" : " (n/a)");
        var body =
            '<label class="cb2-ctrl-row"><input type="checkbox" data-cb-ctrlon="' +
                esc(id + '|' + active) + '"' + (cur.on ? ' checked' : '') +
                (ready ? '' : ' disabled') + ' /> use ' + esc(active) + note + '</label>' +
            '<div class="cb2-ctrl-strrow">' +
                '<span class="cb2-ctrl-strlbl">strength</span>' +
                '<input type="range" class="cb2-ctrl-range" min="0" max="1.5" step="0.05" value="' +
                    (st.ctrlStrength && st.ctrlStrength[active] != null ? st.ctrlStrength[active] : 1) +
                    '" data-cb-ctrlstr="' + esc(id + '|' + active) + '"' + (cur.on ? '' : ' disabled') + ' />' +
                '<span class="cb2-ctrl-val" data-cb-ctrlval>' +
                    (st.ctrlStrength && st.ctrlStrength[active] != null ? st.ctrlStrength[active] : 1).toFixed(2) +
                '</span>' +
            '</div>' +
            '<div class="cb2-ctrl-serow">' +
                '<span class="cb2-ctrl-strlbl">start</span>' +
                '<input type="number" class="cb2-ctrl-num" min="0" max="1" step="0.05" value="' +
                    (st.ctrlStart && st.ctrlStart[active] != null ? st.ctrlStart[active] : 0) +
                    '" data-cb-ctrlstart="' + esc(id + '|' + active) + '"' + (cur.on ? '' : ' disabled') + ' />' +
                '<span class="cb2-ctrl-strlbl">end</span>' +
                '<input type="number" class="cb2-ctrl-num" min="0" max="1" step="0.05" value="' +
                    (st.ctrlEnd && st.ctrlEnd[active] != null ? st.ctrlEnd[active] : 1) +
                    '" data-cb-ctrlend="' + esc(id + '|' + active) + '"' + (cur.on ? '' : ' disabled') + ' />' +
            '</div>';
        return '<div class="cb2-ctrl">' +
            '<div class="cb2-ctrl-tabs">' + tabs + '</div>' +
            '<div class="cb2-ctrl-body">' + body + '</div>' +
        '</div>';
    }

    function _tokenHtml(e, type, active, badge, na, naHint) {
        var esc = SB.escapeHtml;
        var thumb = _thumbFor(e.id);
        return '<button type="button" class="cb2-tok cb2-tok--' + type + (active ? ' cb2-tok--on' : '') +
            (na ? ' cb2-tok--na' : '') + '" ' +
            'data-cb-tok-type="' + type + '" data-cb-tok-id="' + esc(e.id) + '" ' +
            (na ? 'data-cb-na="1" ' : '') +
            (type === "cast" && !na ? 'draggable="true" ' : '') +
            'title="' + esc(na ? e.name + " — " + naHint : e.name) + '">' +
            '<span class="cb2-tok-media">' +
                (thumb
                    ? '<img src="' + esc(SB.resolveThumbUrl ? SB.resolveThumbUrl(thumb) : thumb) + '" alt="" loading="lazy" draggable="false" />'
                    : '<span class="cb2-tok-init">' + esc((e.tag || "?").slice(0, 1).toUpperCase()) + '</span>') +
            '</span>' +
            (badge ? '<span class="cb2-tok-n">' + badge + '</span>' : '') +
            '<span class="cb2-tok-tag">' + esc(e.tag) + '</span>' +
        '</button>';
    }

    function _render() {
        if (!_state) return;
        _persist();   // durable draft — any state change that re-renders is saved
        var esc = SB.escapeHtml;
        var st = _state;

        var overlay = document.getElementById("cbOverlay");
        if (!overlay) {
            overlay = document.createElement("div");
            overlay.id = "cbOverlay";
            overlay.className = "fwf-binder-overlay";
            document.body.appendChild(overlay);
        }

        // Full lists for lookups; shelf lists are roster/recency-sorted + searched.
        var allStyles = _ents("styles"), allChars = _ents("characters"),
            allLocs = _ents("locations"), allActs = _ents("actions");

        var q = (st.searchQ || "").trim();
        var recency = _recencyMap();
        var sceneEl0 = document.querySelector('input[name="sceneLabel"]');
        var roster = (sceneEl0 && sceneEl0.value && SB.getSceneRoster)
            ? (SB.getSceneRoster(sceneEl0.value.trim()) || {}) : {};

        function shelf(list, type) {
            var sorted = _sortForPalette(list, type, recency, roster[type]);
            return q ? sorted.filter(function (e) { return _matches(e, q); }) : sorted;
        }
        var chars = shelf(allChars, "characters"),
            locs = shelf(allLocs, "locations"),
            acts = shelf(allActs, "actions");

        var style = _byId(allStyles, st.styleId);
        var loc = _byId(allLocs, st.locationId);
        var act = _byId(allActs, st.actionId);

        // Style drives arch gating (mirrors the side-form pickers): entities
        // without a render profile for the scene style's arch are dimmed and
        // inert, and sort to the back of their tray.
        var arch = (style && SB.styleArch) ? SB.styleArch(style) : null;
        var archLabel = arch ? ((SB.ARCH_LABELS && SB.ARCH_LABELS[arch]) || arch) : "";
        var naHint = "no " + archLabel + " profile yet";
        function _ready(e) {
            return !arch || !SB.entityReadyForArch || SB.entityReadyForArch(e, arch);
        }
        var intent = resolveShotIntent(st);
        var dims = stageDims(st.orientation);
        var locThumb = loc ? _thumbFor(loc.id) : null;

        // Transparent display copies of the skeletons (idempotent, async)
        st.characterIds.forEach(_ensurePoseCut);

        // ── Stage: placed skeletons (+ speech bubbles) ──
        var placedHtml = st.placements.map(function (p, i) {
            var cp = st.charPoses[p.characterId] || {};
            var c = _byId(allChars, p.characterId);
            if (!cp.poseUrl) return "";
            var line = (st.segments[p.characterId] || "").trim();
            // Match the composites' geometry: the box spans the crop union;
            // the skeleton cut sits at its sub-rect inside it (see
            // placedPreviewGeom). Legacy markup when there's no divergence.
            _logPlacedGeom(cp, c ? c.tag : p.characterId);
            var g = placedPreviewGeom(cp);
            var imgAttrs = g ? 'style="position:absolute;left:' + (g.img.x * 100) +
                '%;top:' + (g.img.y * 100) + '%;width:' + (g.img.w * 100) +
                '%;height:' + (g.img.h * 100) + '%;" ' : '';
            return '<div class="cb-placed" data-cb-placed="' + i + '" style="left:' +
                    (p.x * 100) + '%;top:' + (p.y * 100) + '%;width:' + (p.scale * 100) + '%;' +
                    (g ? 'aspect-ratio:' + g.boxAR + ';' : '') + '">' +
                '<img ' + imgAttrs + 'src="' + esc(cp.poseCutUrl || SB.resolveImageUrl(cp.poseUrl)) + '" alt="" draggable="false" />' +
                (line ? '<span class="cb2-bubble">' + esc(line) + '</span>' : '') +
                '<span class="cb-placed-who">' + esc(c ? c.tag : "?") + '</span>' +
                '<button type="button" class="cb-placed-x" data-cb-unplace="' + i + '" title="Remove">&times;</button>' +
                '<span class="cb-placed-scale" data-cb-scale="' + i + '" title="Drag to resize">⤡</span>' +
            '</div>';
        }).join("");

        // ── Stage: cast bench (one token per cast member, popover on tap) ──
        var benchHtml = st.characterIds.map(function (id, i) {
            var c = _byId(allChars, id);
            if (!c) return "";
            var cp = st.charPoses[id] || {};
            var placed = st.placements.some(function (p) { return p.characterId === id; });
            var thumb = _thumbFor(id);
            var media;
            if (cp.extracting) {
                media = '<span class="cb2-actor-busy">' + SB.craftIcon("pose", 20) + '</span>';
            } else if (cp.poseUrl) {
                media = '<img class="cb2-actor-skel" draggable="true" data-cb-skel="' + esc(id) + '" ' +
                    'src="' + esc(cp.poseCutUrl || SB.resolveImageUrl(cp.poseUrl)) + '" alt="pose" title="Drag me onto the stage!" />';
            } else if (thumb) {
                media = '<img src="' + esc(SB.resolveThumbUrl ? SB.resolveThumbUrl(thumb) : thumb) + '" alt="" draggable="false" />';
            } else {
                media = '<span class="cb2-actor-init">' + esc((c.tag || "?").slice(0, 1).toUpperCase()) + '</span>';
            }
            return '<div class="cb2-actor' + (placed ? ' cb2-actor--placed' : '') +
                (st.activeActor === id ? ' cb2-actor--open' : '') + '" data-cb-actor="' + esc(id) + '">' +
                media +
                (!_ready(c) ? '<span class="cb2-actor-warn" title="' + esc(c.name + " — " + naHint) + '">!</span>' : '') +
                '<span class="cb2-actor-n">' + (i + 1) + '</span>' +
                '<span class="cb2-actor-tag">' + esc(c.tag) + '</span>' +
                (st.activeActor === id ? _popoverHtml(st, c, cp, placed) : '') +
            '</div>';
        }).join("");

        // ── Stage chips ──
        var chipsHtml =
            (style
                ? '<span class="cb-stage-chip cb-stage-chip--style">' + SB.craftIcon("palette", 11) + ' ' + esc(style.tag) + '</span>'
                : '<span class="cb-stage-chip cb-stage-chip--style cb-stage-chip--warn">' + SB.craftIcon("palette", 11) + ' no scene style</span>') +
            (intent.mode === "library" && act
                ? '<span class="cb-stage-chip cb-stage-chip--pose">' + SB.craftIcon("pose", 11) + ' ' + esc(act.tag) +
                      '<button type="button" class="cb2-chip-x" data-cb-clearpose title="Clear pose">&times;</button></span>'
                : '') +
            (loc
                ? '<span class="cb-stage-loc">' + SB.craftIcon("pin", 11) + ' ' + esc(loc.tag) +
                      '<button type="button" class="cb2-chip-x" data-cb-clearloc title="Clear location">&times;</button></span>'
                : '');

        // Depth chip (below the pose chip, top-right)
        // Top-right control stack — collected into one flex column so the chips
        // never overlap (they used to share absolute positions and stack on top
        // of each other, hiding "masks" under "attn couple").
        // ── Toolbar (rendered ABOVE the stage — chips were eating the shot) ──
        // Small helper: inline strength / start / end inputs for a SCENE
        // control (background depth / edges). Reuses the existing
        // data-cb-ctrlstr/start/end handlers ("scene|<kind>").
        function _sceneCtrlInputs(kind) {
            var sVal = st.ctrlStrength && st.ctrlStrength[kind] != null ? st.ctrlStrength[kind] : 1;
            var aVal = st.ctrlStart && st.ctrlStart[kind] != null ? st.ctrlStart[kind] : 0;
            var eVal = st.ctrlEnd && st.ctrlEnd[kind] != null ? st.ctrlEnd[kind] : 1;
            return '<input type="number" class="cb2-ctrl-num cb2-toolbar-num" min="0" max="1.5" step="0.05" value="' + sVal +
                '" data-cb-ctrlstr="scene|' + kind + '" title="Strength" />' +
                '<input type="number" class="cb2-ctrl-num cb2-toolbar-num" min="0" max="1" step="0.05" value="' + aVal +
                '" data-cb-ctrlstart="scene|' + kind + '" title="Start (fraction of sampling)" />' +
                '<input type="number" class="cb2-ctrl-num cb2-toolbar-num" min="0" max="1" step="0.05" value="' + eVal +
                '" data-cb-ctrlend="scene|' + kind + '" title="End (fraction of sampling)" />';
        }

        var ctrlChips = "";
        var dm = st.depthMap;
        if (dm && dm.extracting) {
            ctrlChips += '<span class="cb-stage-chip cb2-chip-depth cb2-chip-depth--busy">' +
                SB.craftIcon("layers", 11) + ' bg depth…</span>';
        } else if (dm && dm.url) {
            ctrlChips += '<span class="cb-stage-chip cb2-chip-depth" ' +
                'title="Background depth — locks the SCENE\'S composition (environment layout). Strength / start / end adjust the ControlNet apply.">' +
                '<img class="cb2-chip-depth-thumb" src="' + esc(SB.resolveImageUrl(dm.url)) + '" alt="" />' +
                ' bg depth ' + _sceneCtrlInputs("depth") +
                '<button type="button" class="cb2-chip-x" data-cb-cleardepth title="Clear depth map">&times;</button></span>';
        } else {
            ctrlChips += '<button type="button" class="cb-stage-chip cb2-chip-depth cb2-chip-depth--empty" ' +
                'data-cb-depthdrop title="BACKGROUND depth — drop any image; its depth locks the scene\'s composition (environment layout)">' +
                SB.craftIcon("layers", 11) + ' bg depth</button>';
        }

        // Canny/edge chip (union-ControlNet archs)
        var cm = st.cannyMap;
        if (cm && cm.extracting) {
            ctrlChips += '<span class="cb-stage-chip cb2-chip-depth cb2-chip-canny cb2-chip-depth--busy">' +
                SB.craftIcon("frame", 11) + ' bg edges…</span>';
        } else if (cm && cm.url) {
            ctrlChips += '<span class="cb-stage-chip cb2-chip-depth cb2-chip-canny" ' +
                'title="Background edges — locks the SCENE\'S linework/structure. Strength / start / end adjust the ControlNet apply.">' +
                '<img class="cb2-chip-depth-thumb" src="' + esc(SB.resolveImageUrl(cm.url)) + '" alt="" />' +
                ' bg edges ' + _sceneCtrlInputs("canny") +
                '<button type="button" class="cb2-chip-x" data-cb-clearcanny title="Clear edge map">&times;</button></span>';
        } else {
            ctrlChips += '<button type="button" class="cb-stage-chip cb2-chip-depth cb2-chip-canny cb2-chip-depth--empty" ' +
                'data-cb-cannydrop title="BACKGROUND edges — drop any image; its edges lock the scene\'s structure">' +
                SB.craftIcon("frame", 11) + ' bg edges</button>';
        }

        // Mask preview toggle — overlays the subject silhouettes on the stage.
        ctrlChips += '<button type="button" class="cb-stage-chip cb2-chip-maskprev cb2-chip-masks' +
            (st.showMasks ? ' cb2-chip-maskprev--on' : ' cb2-chip-maskprev--off') + '" data-cb-maskprev ' +
            'title="Show or hide the subject-mask overlay on the stage">' +
            SB.craftIcon("select", 11) + ' masks <b class="cb2-chip-state">' + (st.showMasks ? "on" : "off") + '</b></button>';
        // Per-character detail pass toggle (regional LoRA isolation — each
        // character re-detailed with ONLY its own LoRA in refine step 2).
        var _detailOn = st.detailPass !== false;
        ctrlChips += '<button type="button" class="cb-stage-chip cb2-chip-maskprev cb2-chip-detail' +
            (_detailOn ? ' cb2-chip-maskprev--on' : ' cb2-chip-maskprev--off') + '" data-cb-detail ' +
            'title="Detail pass — re-detail each character with ONLY its own LoRA (face + hand + body) in refine step 2. Fixes identity bleed between multiple strong character LoRAs.">' +
            SB.craftIcon("person", 11) + ' detail pass <b class="cb2-chip-state">' + (_detailOn ? "on" : "off") + '</b></button>';
        // Per-part sub-toggles + denoise (only while the detail pass is on).
        if (_detailOn) {
            var _dp = st.detailParts || {};
            // body/face/hand default ON; eyes is OPT-IN (reference
            // face→eyes→hands chain — needs the bbox/Eyes.pt detector model).
            ["body", "face", "eyes", "hand"].forEach(function (k) {
                var on = k === "eyes" ? _dp.eyes === true : _dp[k] !== false;
                ctrlChips += '<button type="button" class="cb-stage-chip cb2-chip-maskprev cb2-chip-detailpart' +
                    (on ? ' cb2-chip-maskprev--on' : ' cb2-chip-maskprev--off') + '" data-cb-detailpart="' + k + '" ' +
                    'title="' + (k === "eyes"
                        ? "Eyes detailer pass (opt-in — requires the bbox/Eyes.pt detector model in ComfyUI)."
                        : "Include the " + k + " detailer pass for each character.") + '">' +
                    k + ' <b class="cb2-chip-state">' + (on ? "on" : "off") + '</b></button>';
            });
            var _dn = st.detailDenoise != null ? st.detailDenoise : 0.65;
            ctrlChips += '<label class="cb-stage-chip cb2-chip-detaildenoise" ' +
                'title="Identity-pass body denoise. 0.65 default — high enough for the character LoRA to establish identity inside the silhouette; face repairs run at 0.4 regardless.">denoise ' +
                '<input type="number" min="0.1" max="0.9" step="0.05" value="' + _dn +
                '" data-cb-detaildenoise style="width:3.4em;background:transparent;border:0;color:inherit;font:inherit" /></label>';
        }

        // Toolbar lives OUTSIDE the stage (above it) — the old in-stage column
        // covered a third of the shot.
        var toolbarHtml = '<div class="cb2-toolbar">' + ctrlChips + '</div>';

        var emptyHtml = "";
        if (!st.characterIds.length) {
            emptyHtml = '<div class="cb-stage-empty">' + SB.craftIcon("person", 26) +
                '<span>tap your cast in the shelf below<br>— or drag them up here</span></div>';
        } else if (!st.placements.length) {
            emptyHtml = '<div class="cb-stage-empty">' + SB.craftIcon("pose", 26) +
                '<span>tap an actor for their reference &amp; line<br>drag skeletons anywhere on the shot</span></div>';
        }

        // ── Shelf (arch-ready tokens first, not-ready dimmed at the back) ──
        var castToks = partitionByReady(chars, _ready).map(function (c) {
            var idx = st.characterIds.indexOf(c.id);
            return _tokenHtml(c, "cast", idx >= 0, idx >= 0 ? String(idx + 1) : null,
                !_ready(c), naHint);
        }).join("");
        var locToks = partitionByReady(locs, _ready).map(function (l) {
            return _tokenHtml(l, "loc", st.locationId === l.id, null, !_ready(l), naHint);
        }).join("");
        var poseToks = partitionByReady(acts, _ready).map(function (a) {
            return _tokenHtml(a, "pose", st.actionId === a.id, null, !_ready(a), naHint);
        }).join("");

        var canAdd = !!st.styleId;
        var summary = _summary(st, allChars, allLocs, allActs);

        overlay.innerHTML =
            '<div class="fwf-binder cb-panel cb2-panel">' +
                '<div class="fwf-binder-head">' +
                    '<div>' +
                        '<div class="fwf-binder-title">' + SB.craftIcon("frame", 16) + ' New shot</div>' +
                        '<div class="fwf-binder-sub">Build the shot on the stage</div>' +
                    '</div>' +
                    '<div class="cb2-headright">' +
                        '<div class="cb2-aspect">' +
                            '<button type="button" class="cb2-aspect-btn' + (st.orientation === "portrait" ? ' cb2-aspect-btn--on' : '') + '" data-cb-aspect="portrait" title="Portrait">9:16</button>' +
                            '<button type="button" class="cb2-aspect-btn' + (st.orientation === "landscape" ? ' cb2-aspect-btn--on' : '') + '" data-cb-aspect="landscape" title="Landscape">16:9</button>' +
                            '<button type="button" class="cb2-aspect-btn' + (st.orientation === "square" ? ' cb2-aspect-btn--on' : '') + '" data-cb-aspect="square" title="Square">1:1</button>' +
                        '</div>' +
                        '<button type="button" class="btn btn-ghost cb2-newbtn" id="cbNew" ' +
                            'title="Start a fresh shot (clears the current draft)">' +
                            SB.craftIcon("plus", 13) + ' new</button>' +
                        '<button type="button" class="btn btn-ghost training-close-btn" id="cbClose">&times;</button>' +
                    '</div>' +
                '</div>' +
                '<div class="cb2-body">' +
                    toolbarHtml +
                    '<div class="cb2-stagewrap" id="cbStageWrap">' +
                        '<div class="cb2-stage' + (locThumb ? ' cb2-stage--bg' : '') + '" id="cbStage" ' +
                            'style="aspect-ratio:' + dims.W + ' / ' + dims.H + ';' +
                            (locThumb ? 'background-image:url(\'' + esc(SB.resolveThumbUrl ? SB.resolveThumbUrl(locThumb) : locThumb) + '\')' : '') + '">' +
                            chipsHtml +
                            placedHtml +
                            (st.showMasks && st._maskPreview
                                ? '<img class="cb2-maskpreview" src="' + esc(st._maskPreview) + '" alt="mask preview" />'
                                : '') +
                            emptyHtml +
                            '<div class="cb2-bench">' + benchHtml + '</div>' +
                        '</div>' +
                    '</div>' +
                    '<div class="cb2-shelf">' +
                        '<div class="cb-search-row cb2-search">' +
                            SB.craftIcon("search", 14) +
                            '<input type="text" id="cbSearch" class="cb-search" ' +
                                'placeholder="find anything…" ' +
                                'value="' + esc(st.searchQ || "") + '" autocomplete="off" />' +
                            (q ? '<button type="button" class="cb-search-x" id="cbSearchClear">&times;</button>' : '') +
                        '</div>' +
                        '<div class="cb2-tray">' +
                            (castToks || '<span class="cb2-tray-empty">no characters</span>') +
                            '<span class="cb2-div"></span>' +
                            (locToks || '<span class="cb2-tray-empty">no places</span>') +
                            '<span class="cb2-div"></span>' +
                            (poseToks || '<span class="cb2-tray-empty">no poses</span>') +
                        '</div>' +
                    '</div>' +
                '</div>' +
                '<div class="fwf-binder-foot">' +
                    '<span class="settings-hint">' +
                        (canAdd ? (summary || 'tap your cast, place, and pose below')
                                : 'this scene has no style yet — pick one in the Storyboard panel') + '</span>' +
                    '<button type="button" class="btn btn-primary" id="cbAddBtn"' + (canAdd ? '' : ' disabled') + '>' +
                        SB.icon("plus", 14) + ' Add to storyboard</button>' +
                '</div>' +
            '</div>';

        _wire(overlay);
        _fitStage();
    }

    // ---- Wiring ----

    function _wire(overlay) {
        var st = _state;
        overlay.querySelector("#cbClose").addEventListener("click", close);
        var cbNew = overlay.querySelector("#cbNew");
        if (cbNew) cbNew.addEventListener("click", newDraft);
        overlay.addEventListener("click", function (e) {
            if (e.target === overlay) close();
        });

        // Aspect toggle
        overlay.querySelectorAll("[data-cb-aspect]").forEach(function (b) {
            b.addEventListener("click", function () {
                st.orientation = b.dataset.cbAspect;
                _render();
            });
        });

        // Search: live filter with focus preserved across re-renders
        var searchEl = overlay.querySelector("#cbSearch");
        if (searchEl) {
            searchEl.addEventListener("input", function () {
                st.searchQ = searchEl.value;
                var pos = searchEl.selectionStart;
                _render();
                var again = document.getElementById("cbSearch");
                if (again) { again.focus(); again.setSelectionRange(pos, pos); }
            });
        }
        var searchClear = overlay.querySelector("#cbSearchClear");
        if (searchClear) {
            searchClear.addEventListener("click", function () {
                st.searchQ = "";
                _render();
            });
        }

        // ── Shelf tokens: tap toggles, cast drags onto the stage ──
        function _tapToken(type, id) {
            if (type === "cast") {
                var i = st.characterIds.indexOf(id);
                if (i >= 0) _uncast(id);
                else { st.characterIds.push(id); st.activeActor = id; }
            } else if (type === "loc") {
                st.locationId = (st.locationId === id) ? null : id;
            } else if (type === "pose") {
                st.actionId = (st.actionId === id) ? null : id;
            }
            _render();
        }

        function _uncast(id) {
            var i = st.characterIds.indexOf(id);
            if (i >= 0) st.characterIds.splice(i, 1);
            delete st.segments[id];
            delete st.charPoses[id];
            st.placements = st.placements.filter(function (p) { return p.characterId !== id; });
            if (st.activeActor === id) st.activeActor = null;
        }

        overlay.querySelectorAll("[data-cb-tok-type]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                if (btn.dataset.cbNa === "1") return;   // no profile for this arch
                _tapToken(btn.dataset.cbTokType, btn.dataset.cbTokId);
            });
            if (btn.dataset.cbTokType === "cast") {
                btn.addEventListener("dragstart", function (e) {
                    e.dataTransfer.setData("text/cb-shelf-char", btn.dataset.cbTokId);
                });
            }
        });

        // ── Bench actors: tap toggles the popover ──
        overlay.querySelectorAll("[data-cb-actor]").forEach(function (el) {
            var id = el.dataset.cbActor;
            el.addEventListener("click", function (e) {
                if (e.target.closest("[data-cb-pop]")) return;   // popover interactions
                st.activeActor = (st.activeActor === id) ? null : id;
                _render();
            });
            // Drop a photo straight onto the actor token
            el.addEventListener("dragover", function (e) {
                if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, "Files") >= 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    el.classList.add("cb2-actor--over");
                }
            });
            el.addEventListener("dragleave", function () { el.classList.remove("cb2-actor--over"); });
            el.addEventListener("drop", function (e) {
                var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
                if (!f) return;
                e.preventDefault();
                e.stopPropagation();
                el.classList.remove("cb2-actor--over");
                _readCharRef(id, f);
            });
        });

        // Popover: reference drop/pick, workshop, retry, uncast, segment line
        overlay.querySelectorAll("[data-cb-refdrop]").forEach(function (zone) {
            var charId = zone.dataset.cbRefdrop;
            zone.addEventListener("click", function () {
                var fi = document.createElement("input");
                fi.type = "file";
                fi.accept = "image/*";
                fi.addEventListener("change", function () {
                    if (fi.files && fi.files[0]) _readCharRef(charId, fi.files[0]);
                });
                fi.click();
            });
        });

        overlay.querySelectorAll("[data-cb-retry]").forEach(function (b) {
            b.addEventListener("click", function () {
                _extractPoseFor(b.dataset.cbRetry);
            });
        });

        // Workshop round-trip: fix the reference (re-pose / re-angle / erase /
        // extend), come back, pose re-extracts automatically.
        overlay.querySelectorAll("[data-cb-ws]").forEach(function (b) {
            b.addEventListener("click", function () {
                var charId = b.dataset.cbWs;
                var cp = st.charPoses[charId];
                if (!cp || !SB.workshop) return;
                SB.workshop.open(cp.refPreview || cp.poseUrl, {
                    label: "reference",
                    onUse: function (url) {
                        if (!_state) return;
                        var prev = _state.charPoses[charId] || {};
                        _state.charPoses[charId] = {
                            refPreview: url, poseUrl: null, extracting: false,
                            pendingSpot: prev.pendingSpot,
                        };
                        _extractPoseFor(charId);
                    },
                });
            });
        });

        overlay.querySelectorAll("[data-cb-uncast]").forEach(function (b) {
            b.addEventListener("click", function (e) {
                e.stopPropagation();
                _uncast(b.dataset.cbUncast);
                _render();
            });
        });

        // Segment lines: state sync on input (survives re-render); repaint on
        // change so the on-stage speech bubble updates without stealing focus.
        overlay.querySelectorAll("[data-cb-seg]").forEach(function (inp) {
            inp.addEventListener("input", function () {
                st.segments[inp.dataset.cbSeg] = inp.value;
            });
            inp.addEventListener("change", function () { _render(); });
        });

        // Per-actor ControlNet tabs (pose/depth/canny): switch / toggle / strength.
        overlay.querySelectorAll("[data-cb-ctrltab]").forEach(function (b) {
            b.addEventListener("click", function () {
                var parts = b.dataset.cbCtrltab.split("|");
                var cp = st.charPoses[parts[0]];
                if (cp) { cp._ctrlTab = parts[1]; _render(); }
            });
        });
        overlay.querySelectorAll("[data-cb-ctrlon]").forEach(function (chk) {
            chk.addEventListener("change", function () {
                var parts = chk.dataset.cbCtrlon.split("|");
                var cp = st.charPoses[parts[0]];
                if (cp) { _ctrlOf(cp, parts[1]).on = chk.checked; _render(); }
            });
        });
        overlay.querySelectorAll("[data-cb-ctrlstr]").forEach(function (rng) {
            // Global per-control apply strength (the ControlNet strength). Live
            // update on drag (no re-render — keeps the slider from resetting).
            rng.addEventListener("input", function () {
                var parts = rng.dataset.cbCtrlstr.split("|");
                if (!st.ctrlStrength) st.ctrlStrength = { pose: 1.0, depth: 0.35, canny: 0.9 };
                var v = parseFloat(rng.value);
                st.ctrlStrength[parts[1]] = v;
                var lbl = rng.parentNode && rng.parentNode.querySelector("[data-cb-ctrlval]");
                if (lbl) lbl.textContent = v.toFixed(2);
            });
        });
        overlay.querySelectorAll("[data-cb-ctrlstart]").forEach(function (inp) {
            inp.addEventListener("input", function () {
                var parts = inp.dataset.cbCtrlstart.split("|");
                if (!st.ctrlStart) st.ctrlStart = { pose: 0, depth: 0, canny: 0 };
                st.ctrlStart[parts[1]] = parseFloat(inp.value);
            });
        });
        overlay.querySelectorAll("[data-cb-ctrlend]").forEach(function (inp) {
            inp.addEventListener("input", function () {
                var parts = inp.dataset.cbCtrlend.split("|");
                if (!st.ctrlEnd) st.ctrlEnd = { pose: 1, depth: 0.5, canny: 0.85 };
                st.ctrlEnd[parts[1]] = parseFloat(inp.value);
            });
        });

        // Depth slot: pick or drop any image → depth auto-extracts
        var depthDrop = overlay.querySelector("[data-cb-depthdrop]");
        if (depthDrop) {
            depthDrop.addEventListener("click", function () {
                var fi = document.createElement("input");
                fi.type = "file";
                fi.accept = "image/*";
                fi.addEventListener("change", function () {
                    if (fi.files && fi.files[0]) _readDepthRef(fi.files[0]);
                });
                fi.click();
            });
            depthDrop.addEventListener("dragover", function (e) {
                e.preventDefault();
                e.stopPropagation();
                depthDrop.classList.add("cb2-chip-depth--over");
            });
            depthDrop.addEventListener("dragleave", function () {
                depthDrop.classList.remove("cb2-chip-depth--over");
            });
            depthDrop.addEventListener("drop", function (e) {
                var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
                if (!f) return;
                e.preventDefault();
                e.stopPropagation();
                depthDrop.classList.remove("cb2-chip-depth--over");
                _readDepthRef(f);
            });
        }
        var clearDepth = overlay.querySelector("[data-cb-cleardepth]");
        if (clearDepth) clearDepth.addEventListener("click", function () {
            st.depthMap = null;
            _render();
        });

        // Canny slot: pick or drop any image → canny edges auto-extract
        var cannyDrop = overlay.querySelector("[data-cb-cannydrop]");
        if (cannyDrop) {
            cannyDrop.addEventListener("click", function () {
                var fi = document.createElement("input");
                fi.type = "file";
                fi.accept = "image/*";
                fi.addEventListener("change", function () {
                    if (fi.files && fi.files[0]) _readCannyRef(fi.files[0]);
                });
                fi.click();
            });
            cannyDrop.addEventListener("dragover", function (e) {
                e.preventDefault();
                e.stopPropagation();
                cannyDrop.classList.add("cb2-chip-depth--over");
            });
            cannyDrop.addEventListener("dragleave", function () {
                cannyDrop.classList.remove("cb2-chip-depth--over");
            });
            cannyDrop.addEventListener("drop", function (e) {
                var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
                if (!f) return;
                e.preventDefault();
                e.stopPropagation();
                cannyDrop.classList.remove("cb2-chip-depth--over");
                _readCannyRef(f);
            });
        }
        var clearCanny = overlay.querySelector("[data-cb-clearcanny]");
        if (clearCanny) clearCanny.addEventListener("click", function () {
            st.cannyMap = null;
            _render();
        });

        // (attn-couple chip removed 2026-07-06 — the layout-base architecture
        // has no attention patch; st.attentionCouple persists inert in drafts.)

        var detailChip = overlay.querySelector("[data-cb-detail]");
        if (detailChip) detailChip.addEventListener("click", function () {
            // Treat undefined as on, so toggling a migrated draft turns it off.
            st.detailPass = (st.detailPass === false);
            _render();
        });
        overlay.querySelectorAll("[data-cb-detailpart]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                var k = btn.getAttribute("data-cb-detailpart");
                st.detailParts = st.detailParts || {};
                // body/face/hand default ON (toggle around === false);
                // eyes defaults OFF (opt-in, toggle around === true).
                st.detailParts[k] = k === "eyes"
                    ? (st.detailParts.eyes !== true)
                    : (st.detailParts[k] === false);
                _render();
            });
        });
        var dnInput = overlay.querySelector("[data-cb-detaildenoise]");
        if (dnInput) dnInput.addEventListener("change", function () {
            var v = parseFloat(dnInput.value);
            st.detailDenoise = isNaN(v) ? null : Math.min(0.9, Math.max(0.1, v));
        });

        // Mask preview toggle. The overlay is (re)computed below so it always
        // reflects the current placements (e.g. after rescaling a pose).
        var maskPrev = overlay.querySelector("[data-cb-maskprev]");
        if (maskPrev) maskPrev.addEventListener("click", function () {
            st.showMasks = !st.showMasks;
            _render();
        });
        // Recompute the silhouette overlay whenever placements/masks change
        // (keyed by a signature) so it never lags the skeletons.
        if (st.showMasks) {
            var _msig = JSON.stringify((st.placements || []).map(function (p) {
                var cp = st.charPoses[p.characterId] || {};
                return [p.characterId, p.x, p.y, p.scale, !!cp.maskCutUrl];
            }));
            if (_msig !== st._maskSig) {
                st._maskSig = _msig;
                _maskPreview(st).then(function (url) {
                    if (st.showMasks) { st._maskPreview = url; _render(); }
                });
            }
        }

        // Chip clears
        var clearLoc = overlay.querySelector("[data-cb-clearloc]");
        if (clearLoc) clearLoc.addEventListener("click", function () {
            st.locationId = null;
            _render();
        });
        var clearPose = overlay.querySelector("[data-cb-clearpose]");
        if (clearPose) clearPose.addEventListener("click", function () {
            st.actionId = null;
            _render();
        });

        // ── Stage drops: skeletons from the bench, characters from the shelf ──
        var stage = overlay.querySelector("#cbStage");
        if (stage) {
            stage.addEventListener("dragover", function (e) { e.preventDefault(); });
            stage.addEventListener("drop", function (e) {
                e.preventDefault();
                var r = stage.getBoundingClientRect();
                var x = Math.min(0.95, Math.max(0.05, (e.clientX - r.left) / r.width));
                var y = Math.min(0.95, Math.max(0.05, (e.clientY - r.top) / r.height));

                var skelChar = e.dataTransfer.getData("text/cb-char");
                if (skelChar && (st.charPoses[skelChar] || {}).poseUrl) {
                    st.placements.push({ characterId: skelChar, x: x, y: y, scale: 0.38 });
                    _render();
                    return;
                }
                var shelfChar = e.dataTransfer.getData("text/cb-shelf-char");
                if (shelfChar) {
                    if (st.characterIds.indexOf(shelfChar) < 0) st.characterIds.push(shelfChar);
                    var cp = st.charPoses[shelfChar];
                    if (cp && cp.poseUrl) {
                        st.placements.push({ characterId: shelfChar, x: x, y: y, scale: 0.38 });
                    } else {
                        // Remember the spot — the skeleton lands here as soon
                        // as a reference is dropped and its pose extracted.
                        st.charPoses[shelfChar] = cp || { refPreview: null, poseUrl: null, extracting: false };
                        st.charPoses[shelfChar].pendingSpot = { x: x, y: y };
                        st.activeActor = shelfChar;
                    }
                    _render();
                }
            });

            // Tap the empty stage → close any open popover
            stage.addEventListener("click", function (e) {
                if (e.target === stage && st.activeActor) {
                    st.activeActor = null;
                    _render();
                }
            });

            // Skeleton thumbs (bench) drag onto the stage
            overlay.querySelectorAll("[data-cb-skel]").forEach(function (img) {
                img.addEventListener("dragstart", function (e) {
                    e.dataTransfer.setData("text/cb-char", img.dataset.cbSkel);
                });
            });

            // Placed skeletons: drag to move, corner handle / wheel to resize.
            // A full _render() runs when the gesture ENDS (never mid-gesture —
            // it would tear down the element under the pointer capture): it
            // regenerates the mask overlay for the new placement (_maskSig
            // includes x/y/scale), persists the draft, and forces the browser
            // to re-rasterize the skeleton img — during the gesture the
            // filtered element is composited as a stretched cached texture,
            // which is what made a scaled-up skeleton stay blurry.
            var _wheelRenderT = null;
            function _renderAfterGesture() { _render(); }
            overlay.querySelectorAll("[data-cb-placed]").forEach(function (el) {
                var idx = parseInt(el.dataset.cbPlaced, 10);
                var p = st.placements[idx];
                if (!p) return;

                el.addEventListener("pointerdown", function (e) {
                    if (e.target.closest("[data-cb-unplace]") || e.target.closest("[data-cb-scale]")) return;
                    e.preventDefault();
                    el.setPointerCapture(e.pointerId);
                    var r = stage.getBoundingClientRect();
                    var moved = false;
                    function move(ev) {
                        moved = true;
                        p.x = Math.min(0.98, Math.max(0.02, (ev.clientX - r.left) / r.width));
                        p.y = Math.min(0.98, Math.max(0.02, (ev.clientY - r.top) / r.height));
                        el.style.left = (p.x * 100) + "%";
                        el.style.top = (p.y * 100) + "%";
                    }
                    function up() {
                        el.removeEventListener("pointermove", move);
                        el.removeEventListener("pointerup", up);
                        if (moved) _renderAfterGesture();
                    }
                    el.addEventListener("pointermove", move);
                    el.addEventListener("pointerup", up);
                });

                el.addEventListener("wheel", function (e) {
                    e.preventDefault();
                    p.scale = Math.min(1.2, Math.max(0.08, p.scale * (e.deltaY < 0 ? 1.08 : 0.92)));
                    el.style.width = (p.scale * 100) + "%";
                    // Wheel is a stream of events — settle, then re-render once.
                    clearTimeout(_wheelRenderT);
                    _wheelRenderT = setTimeout(_renderAfterGesture, 250);
                }, { passive: false });

                var handle = el.querySelector("[data-cb-scale]");
                if (handle) {
                    handle.addEventListener("pointerdown", function (e) {
                        e.preventDefault();
                        e.stopPropagation();
                        handle.setPointerCapture(e.pointerId);
                        var r = stage.getBoundingClientRect();
                        var startX = e.clientX, startScale = p.scale;
                        var moved = false;
                        function move(ev) {
                            moved = true;
                            p.scale = Math.min(1.2, Math.max(0.08,
                                startScale + (ev.clientX - startX) / r.width));
                            el.style.width = (p.scale * 100) + "%";
                        }
                        function up() {
                            handle.removeEventListener("pointermove", move);
                            handle.removeEventListener("pointerup", up);
                            if (moved) _renderAfterGesture();
                        }
                        handle.addEventListener("pointermove", move);
                        handle.addEventListener("pointerup", up);
                    });
                }
            });

            overlay.querySelectorAll("[data-cb-unplace]").forEach(function (b) {
                b.addEventListener("click", function (e) {
                    e.stopPropagation();
                    st.placements.splice(parseInt(b.dataset.cbUnplace, 10), 1);
                    _render();
                });
            });
        }

        overlay.querySelector("#cbAddBtn").addEventListener("click", _addShot);
    }

    function _readDepthRef(file) {
        SB.normalizeImageFile(file, 1536).then(function (dataUrl) {
            if (!_state || !dataUrl) return;
            _state.depthMap = { srcPreview: dataUrl, url: null, extracting: false };
            _extractDepth();
        });
    }

    function _readCannyRef(file) {
        SB.normalizeImageFile(file, 1536).then(function (dataUrl) {
            if (!_state || !dataUrl) return;
            _state.cannyMap = { srcPreview: dataUrl, url: null, extracting: false };
            _extractCanny();
        });
    }

    async function _extractCanny() {
        var st = _state;
        var cm = st && st.cannyMap;
        if (!cm || !cm.srcPreview || cm.extracting) return;
        cm.extracting = true;
        _render();
        try {
            var res = await fetch(SB.getApiBaseUrl() + "/api/preprocess/canny", {
                method: "POST",
                headers: SB.comfyHeaders(),
                body: JSON.stringify({ image_url: cm.srcPreview, resolution: POSE_EXTRACT_RES }),
            });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || "Canny extraction failed");
            SB.jobs.start({
                type: "preprocess",
                comfyUrl: SB.getComfyUrl(),
                clientId: data.client_id,
                promptId: data.prompt_id,
                meta: { _genLabel: "Canny extract" },
                onComplete: function (job, result) {
                    if (_state && _state.cannyMap) {
                        _state.cannyMap.extracting = false;
                        _state.cannyMap.url = (result.outputs && result.outputs[0]) || null;
                        _render();
                    }
                },
                onError: function (job) {
                    if (_state && _state.cannyMap) {
                        _state.cannyMap.extracting = false;
                        _render();
                    }
                    alert("Canny extraction failed: " + (job.error || "unknown error"));
                },
            });
        } catch (e) {
            cm.extracting = false;
            _render();
            alert(e.message);
        }
    }

    async function _extractDepth() {
        var st = _state;
        var dm = st && st.depthMap;
        if (!dm || !dm.srcPreview || dm.extracting) return;
        dm.extracting = true;
        _render();
        try {
            var res = await fetch(SB.getApiBaseUrl() + "/api/preprocess/depth", {
                method: "POST",
                headers: SB.comfyHeaders(),
                body: JSON.stringify({ image_url: dm.srcPreview, resolution: POSE_EXTRACT_RES }),
            });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || "Depth extraction failed");
            SB.jobs.start({
                type: "preprocess",
                comfyUrl: SB.getComfyUrl(),
                clientId: data.client_id,
                promptId: data.prompt_id,
                meta: { _genLabel: "Depth extract" },
                onComplete: function (job, result) {
                    if (_state && _state.depthMap) {
                        _state.depthMap.extracting = false;
                        _state.depthMap.url = (result.outputs && result.outputs[0]) || null;
                        _render();
                    }
                },
                onError: function (job) {
                    if (_state && _state.depthMap) {
                        _state.depthMap.extracting = false;
                        _render();
                    }
                    alert("Depth extraction failed: " + (job.error || "unknown error"));
                },
            });
        } catch (e) {
            dm.extracting = false;
            _render();
            alert(e.message);
        }
    }

    function _readCharRef(charId, file) {
        // Re-encode to a clean size-capped JPEG — exotic formats (webp/avif)
        // and giant photos can 500 in ComfyUI's upload endpoint otherwise.
        SB.normalizeImageFile(file, 1536).then(function (dataUrl) {
            if (!_state || !dataUrl) return;
            var prev = _state.charPoses[charId] || {};
            _state.charPoses[charId] = {
                refPreview: dataUrl, poseUrl: null, extracting: false,
                pendingSpot: prev.pendingSpot,
            };
            _extractPoseFor(charId);   // one drop = pose appears, no extra tap
        });
    }

    // ---- Per-character pose extraction (through the shared job system) ----

    /**
     * Flatten transparency onto black before pose extraction: ComfyUI's
     * LoadImage drops the alpha channel, and RGBA cutouts keep the FULL
     * original RGB underneath — without this, DWPose would skeletonize the
     * whole crowd behind a split cutout.
     */
    function _flattenForPose(url) {
        return new Promise(function (resolve) {
            var img = new Image();
            img.onload = function () {
                try {
                    var c = document.createElement("canvas");
                    c.width = img.naturalWidth; c.height = img.naturalHeight;
                    var ctx = c.getContext("2d");
                    ctx.fillStyle = "#000";
                    ctx.fillRect(0, 0, c.width, c.height);
                    ctx.drawImage(img, 0, 0);
                    resolve(c.toDataURL("image/png"));
                } catch (e) { resolve(url); }
            };
            img.onerror = function () { resolve(url); };
            img.src = url.indexOf("data:") === 0 ? url : SB.resolveImageUrl(url);
        });
    }

    // Per-actor control state: which of the three ControlNets this actor feeds
    // (pose = its skeleton, depth/canny = from its ref) and at what strength
    // (0–1 = its opacity in the composited control map). Lazily defaulted.
    var CONTROL_KINDS = ["pose", "depth", "canny"];
    function _ctrlOf(cp, kind) {
        if (!cp.controls) cp.controls = {};
        if (!cp.controls[kind]) {
            cp.controls[kind] = { on: kind === "pose", strength: 1 };
        }
        return cp.controls[kind];
    }

    // SAM RGBA cutout → white-on-black silhouette mask (data URL). The cutout
    // rides the same-origin proxy so the canvas stays untainted.
    function _alphaToMask(url) {
        return new Promise(function (resolve) {
            var img = new Image();
            img.onload = function () {
                var c = document.createElement("canvas");
                c.width = img.naturalWidth; c.height = img.naturalHeight;
                var ctx = c.getContext("2d");
                ctx.drawImage(img, 0, 0);
                try {
                    var d = ctx.getImageData(0, 0, c.width, c.height), px = d.data;
                    // Subject bounds (the FULL silhouette incl. hair) → the crop
                    // region for the control composites, so they don't clip to
                    // the tighter pose-skeleton bounds.
                    var b = alphaBounds(px, c.width, c.height, 16);
                    for (var i = 0; i < px.length; i += 4) {
                        var a = px[i + 3];
                        px[i] = px[i + 1] = px[i + 2] = a; px[i + 3] = 255;
                    }
                    ctx.putImageData(d, 0, 0);
                    resolve({
                        url: c.toDataURL("image/png"),
                        boundsN: b ? { x: b.x / c.width, y: b.y / c.height,
                                       w: b.w / c.width, h: b.h / c.height } : null,
                    });
                } catch (e) { resolve({ url: null, boundsN: null }); }
            };
            img.onerror = function () { resolve({ url: null, boundsN: null }); };
            img.src = url;
        });
    }

    // Depth/canny from an actor's ref (mirrors _extractPoseFor). Cheap (~1s);
    // pre-warmed on ref add so the popover tabs toggle instantly.
    async function _extractControlFor(charId, kind) {
        var st = _state;
        var cp = st && st.charPoses[charId];
        var uk = kind + "Url", bk = "_" + kind + "Busy";
        if (!cp || !cp.refPreview || cp[uk] || cp[bk]) return;
        cp[bk] = true;
        try {
            var flat = await _flattenForPose(cp.refPreview);
            var res = await fetch(SB.getApiBaseUrl() + "/api/preprocess/" + kind, {
                method: "POST", headers: SB.comfyHeaders(),
                body: JSON.stringify({ image_url: flat, resolution: POSE_EXTRACT_RES }),
            });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || (kind + " extraction failed"));
            SB.jobs.start({
                type: "preprocess", comfyUrl: SB.getComfyUrl(),
                clientId: data.client_id, promptId: data.prompt_id,
                meta: { _genLabel: kind + " extract" },
                onComplete: function (job, result) {
                    var c = _state && _state.charPoses[charId];
                    if (c) { c[bk] = false; c[uk] = (result.outputs && result.outputs[0]) || null; _render(); }
                },
                onError: function () {
                    var c = _state && _state.charPoses[charId];
                    if (c) { c[bk] = false; _render(); }
                },
            });
        } catch (e) { cp[bk] = false; }
    }

    // Subject silhouette via SAM 3.1 (auto on ref add). One combined mask.
    async function _extractMaskFor(charId) {
        var st = _state;
        var cp = st && st.charPoses[charId];
        if (!cp || !cp.refPreview || cp.maskUrl || cp._maskBusy) return;
        cp._maskBusy = true;
        try {
            var flat = await _flattenForPose(cp.refPreview);
            var res = await fetch(SB.getApiBaseUrl() + "/api/sam/segment", {
                method: "POST", headers: SB.comfyHeaders(),
                body: JSON.stringify({ image_url: flat, prompt: "person", individual_masks: false }),
            });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || "subject mask failed");
            SB.jobs.start({
                type: "sam_segment", comfyUrl: SB.getComfyUrl(),
                clientId: data.client_id, promptId: data.prompt_id,
                meta: { _genLabel: "Subject mask" },
                onComplete: function (job, result) {
                    var c = _state && _state.charPoses[charId];
                    if (!c) return;
                    c._maskBusy = false;
                    var cut = (result.outputs && result.outputs[0]) || null;
                    if (!cut) { _render(); return; }
                    // Keep the RGBA cutout (alpha = silhouette) for clipping the
                    // control composite; derive a white-on-black mask for the
                    // region prompt + preview.
                    c.maskCutUrl = SB.resolveImageUrl(cut);
                    _alphaToMask(c.maskCutUrl).then(function (r) {
                        var c2 = _state && _state.charPoses[charId];
                        if (c2) { c2.maskUrl = r.url; c2.maskRectN = r.boundsN; _render(); }
                    });
                },
                onError: function () {
                    var c = _state && _state.charPoses[charId];
                    if (c) { c._maskBusy = false; _render(); }
                },
            });
        } catch (e) { cp._maskBusy = false; }
    }

    async function _extractPoseFor(charId) {
        var st = _state;
        var cp = st && st.charPoses[charId];
        if (!cp || !cp.refPreview || cp.extracting) return;
        cp.extracting = true;
        _render();
        // Ref added → pre-warm the subject mask + depth + canny (all cheap).
        _extractMaskFor(charId);
        _extractControlFor(charId, "depth");
        _extractControlFor(charId, "canny");
        try {
            var flat = await _flattenForPose(cp.refPreview);
            var res = await fetch(SB.getApiBaseUrl() + "/api/preprocess/pose", {
                method: "POST",
                headers: SB.comfyHeaders(),
                body: JSON.stringify({ image_url: flat, resolution: POSE_EXTRACT_RES }),
            });
            var data = await res.json();
            if (!res.ok) throw new Error(data.error || "Pose extraction failed");

            SB.jobs.start({
                type: "preprocess",
                comfyUrl: SB.getComfyUrl(),
                clientId: data.client_id,
                promptId: data.prompt_id,
                meta: { _genLabel: "Pose extract" },
                onComplete: function (job, result) {
                    // State first (survives close/re-open), then repaint if open
                    if (_state && _state.charPoses[charId]) {
                        var cp2 = _state.charPoses[charId];
                        cp2.extracting = false;
                        cp2.poseUrl = (result.outputs && result.outputs[0]) || null;
                        // A shelf-drag reserved a spot on the stage — honour it.
                        if (cp2.poseUrl && cp2.pendingSpot) {
                            _state.placements.push({
                                characterId: charId,
                                x: cp2.pendingSpot.x, y: cp2.pendingSpot.y,
                                scale: 0.38,
                            });
                            delete cp2.pendingSpot;
                        }
                        _render();
                    }
                },
                onError: function (job) {
                    if (_state && _state.charPoses[charId]) {
                        _state.charPoses[charId].extracting = false;
                        _render();
                    }
                    alert("Pose extraction failed: " + (job.error || "unknown error"));
                },
            });
        } catch (e) {
            cp.extracting = false;
            _render();
            alert(e.message);
        }
    }

    // ---- Create the shot ----

    async function _addShot() {
        var st = _state;
        if (!st || !st.styleId) return;

        var sceneEl = document.querySelector('input[name="sceneLabel"]');
        var chars = _ents("characters");
        var intent = resolveShotIntent(st);

        var composition = null;
        var regionMasks = [];
        var depthComposite = null, cannyComposite = null;
        if (intent.mode === "stage") {
            var segments = st.characterIds.map(function (id) {
                return { characterId: id, prompt: (st.segments[id] || "").trim() };
            }).filter(function (s) { return s.prompt; });

            // Bake the placed skeletons into ONE pose map at shot resolution
            var poseComposite = null;
            if (st.placements.length) {
                try { poseComposite = await compositePoseMap(st); }
                catch (e) { console.warn("[comp] composite failed:", e); }
            }

            // Per-actor region masks → masked/regional prompting (native
            // ConditioningSetMask; works on every arch, no ControlNet needed).
            try { regionMasks = await compositeRegionMasks(st); }
            catch (e) { console.warn("[comp] region masks failed:", e); }

            // Overall depth/canny control maps: each actor's ref-derived map,
            // clipped to its silhouette, over the dropped image as a backdrop.
            try { depthComposite = await compositeControlMap(st, "depth"); }
            catch (e) { console.warn("[comp] depth composite failed:", e); }
            try { cannyComposite = await compositeControlMap(st, "canny"); }
            catch (e) { console.warn("[comp] canny composite failed:", e); }

            if (poseComposite || segments.length) {
                var poses = {};
                st.characterIds.forEach(function (id) {
                    var cp = st.charPoses[id];
                    if (cp && cp.poseUrl) poses[id] = cp.poseUrl;
                });
                composition = {
                    mode: "stage",
                    poseComposite: poseComposite,        // one big pose map (data URL)
                    placements: st.placements.slice(),   // re-editable layout
                    poses: poses,                        // per-character skeleton URLs
                    segments: segments,
                };
            }
        }

        var shot = {
            id: "shot_" + Date.now().toString(36),
            label: "Shot " + (SB.state.storyboardShots.length + 1),
            styleId: st.styleId,
            characterId: st.characterIds[0] || null,
            characterIds: st.characterIds.slice(),
            locationId: st.locationId,
            actionId: intent.actionId,
            composition: composition,
            depthMap: depthComposite || ((st.depthMap && st.depthMap.url) || null),
            cannyMap: cannyComposite || ((st.cannyMap && st.cannyMap.url) || null),
            regions: regionMasks.length ? regionMasks : null,
            controlStrength: {
                pose: st.ctrlStrength.pose,
                depth: st.ctrlStrength.depth,
                canny: st.ctrlStrength.canny,
            },
            controlStart: {
                pose: st.ctrlStart.pose, depth: st.ctrlStart.depth, canny: st.ctrlStart.canny,
            },
            controlEnd: {
                pose: st.ctrlEnd.pose, depth: st.ctrlEnd.depth, canny: st.ctrlEnd.canny,
            },
            attentionCouple: st.attentionCouple,
            detailPass: st.detailPass !== false,
            detailParts: st.detailParts || null,
            detailDenoise: st.detailDenoise != null ? st.detailDenoise : null,
            // M1-HAILMARY: identity mode for refine step 2 + the per-character
            // replacement references resolved NOW (override → stage ref photo).
            // The A-Pose fallback resolves at refine time (assets registry).
            identityMode: st.identityMode === "detailers" ? "detailers" : "replace",
            replaceRefs: (function () {
                var out = {};
                st.placements.forEach(function (p) {
                    var id = p.characterId;
                    var ov = st.charRefs && st.charRefs[id] && st.charRefs[id].url;
                    var cp = st.charPoses && st.charPoses[id];
                    out[id] = ov || (cp && cp.refPreview) || null;
                });
                return out;
            })(),
            notes: "",
            sceneLabel: (sceneEl && sceneEl.value.trim()) || "",
            speaker: "", dialogue: "", expression: "",
            renpyTransition: "", renderMode: "scene",
            orientation: st.orientation || "portrait",
            characterAncestors: "", locationAncestors: "", actionAncestors: "",
        };

        // First character voices the shot by default
        var prim = chars.find(function (c) { return c.id === shot.characterId; });
        if (prim) shot.speaker = prim.name;

        SB.state.storyboardShots.push(shot);
        SB.saveStoryboardShots(SB.state.storyboardShots);
        close();
        SB.renderStoryboardPreview();
        SB.toast("Shot added — tap its card to generate");
    }

    /** Segment prompts as one extra-prompt string (used at generation time). */
    function segmentPrompt(shot) {
        var c = shot && shot.composition;
        if (!c || !c.segments || !c.segments.length) return "";
        var chars = _ents("characters");
        return c.segments.map(function (s) {
            var e = chars.find(function (x) { return x.id === s.characterId; });
            return (e ? e.tag + " " : "") + s.prompt;
        }).join(", ");
    }

    return {
        open: open, close: close, segmentPrompt: segmentPrompt,
        // exposed for tests
        placementRect: placementRect,
        placedPreviewGeom: placedPreviewGeom,
        compositePoseMap: compositePoseMap,
        compositeRegionMasks: compositeRegionMasks,
        stageDims: stageDims,
        resolveShotIntent: resolveShotIntent,
        poseCutCanvas: poseCutCanvas,
        alphaBounds: alphaBounds,
        partitionByReady: partitionByReady,
        _sanitizeDraft: _sanitizeDraft,
        _resolveSceneStyle: _resolveSceneStyle,
    };
})();
