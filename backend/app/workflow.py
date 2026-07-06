"""
Workflow loading and parameter-injection helpers.

RUNTIME SWITCH (phase 7): when the user has bound their own workflow to a
feature slot (Settings → workflow badge → visual binder → status "ready"),
`load_workflow` returns THEIR graph and `apply_param_map` injects through
THEIR bindings instead of the static PARAM_MAP. Unbound stages keep the
bundled workflow + param_maps.py exactly as before — zero behavior change.

Builder stages (ltx_chain, wan_svi_*) are excluded: their graphs are patched
node-by-node by dedicated builders, so substituting an arbitrary user graph
would break the chain logic. Their slots stay store-only for now.
"""
import copy
import json
import os
from typing import Any, Dict, Optional

from app.config import WORKFLOW_FILES
from app.param_maps import PARAM_MAP
from app.models import StageParams

# Stages whose graphs are programmatically rebuilt by chain builders —
# never substituted at runtime (see module docstring).
BUILDER_STAGES = {"ltx_chain", "wan_svi_segment", "wan_svi_chain_segment"}


def get_active_binding(stage: str) -> Optional[Dict[str, Any]]:
    """The user's bound workflow record for *stage*, if one is active."""
    if stage in BUILDER_STAGES:
        return None
    try:
        from app import feature_workflows as fwf
        rec = fwf.get_binding(stage)
    except Exception:
        return None
    if rec and rec.get("status") == "ready" and isinstance(rec.get("graph"), dict):
        return rec
    return None


def load_workflow(stage: str) -> Dict[str, Any]:
    """Load the workflow graph for *stage* — the user's bound workflow when
    one is active, otherwise the bundled JSON file."""
    rec = get_active_binding(stage)
    if rec:
        return copy.deepcopy(rec["graph"])

    path = WORKFLOW_FILES.get(stage)
    if not path:
        raise ValueError(f"No workflow configured for stage '{stage}'")
    if not os.path.exists(path):
        raise FileNotFoundError(path)
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _binding_param_map(rec: Dict[str, Any]) -> Dict[str, Any]:
    """Convert a stored binding ({key: [{node_id, field}]}) into the
    (node_id, section, field) tuple format apply_param_map walks."""
    mapping = {}
    for key, targets in (rec.get("bindings") or {}).items():
        mapping[key] = [(str(t["node_id"]), "inputs", t["field"]) for t in targets
                        if t.get("node_id") and t.get("field")]
    return mapping


def fill_lora_stack_node(node: Dict[str, Any], loras) -> int:
    """Fill a literal LoRA-stack node (CR LoRA Stack layout: lora_name_N /
    model_weight_N / clip_weight_N / switch_N) with up to N LoRAs. Unused
    slots are switched Off. Returns how many LoRAs were placed."""
    inputs = node.get("inputs") or {}
    slots = sorted(int(k.split("_")[-1]) for k in inputs if k.startswith("lora_name_"))
    placed = 0
    for slot in slots:
        if placed < len(loras or []):
            l = loras[placed]
            path = l.get("path") if isinstance(l, dict) else None
            strength = l.get("strength", 1.0) if isinstance(l, dict) else 1.0
            if path:
                inputs[f"lora_name_{slot}"] = path
                if f"model_weight_{slot}" in inputs:
                    inputs[f"model_weight_{slot}"] = strength
                if f"clip_weight_{slot}" in inputs:
                    inputs[f"clip_weight_{slot}"] = strength
                if f"switch_{slot}" in inputs:
                    inputs[f"switch_{slot}"] = "On"
                placed += 1
                continue
        if f"switch_{slot}" in inputs:
            inputs[f"switch_{slot}"] = "Off"
    return placed


_KREA2_CONTROL_CLASSES = ("Krea2ControlApply", "Krea2ControlLoRALoader",
                          "Krea2ControlImageEncode")


def strip_krea2_control(graph: Dict[str, Any], p) -> bool:
    """
    The bundled krea2 firstpass carries an OPTIONAL depth-control branch
    (facok comfyui-krea2-controlnet nodes). When the request has no
    depth_image, remove the branch and rewire consumers back to the
    pre-control MODEL — so the bundled workflow runs on installs WITHOUT the
    node pack, and control engages exactly when a depth map is supplied.
    Pure — unit tested. Returns True when the branch was removed.
    """
    depth = p.get("depth_image") if isinstance(p, dict) else getattr(p, "depth_image", None)
    if depth:
        return False
    apply_ids = [nid for nid, n in graph.items()
                 if isinstance(n, dict) and n.get("class_type") == "Krea2ControlApply"]
    if not apply_ids:
        return False

    for aid in apply_ids:
        # Trace apply.model → (loader).model → the pre-control MODEL link
        base_ref = graph[aid].get("inputs", {}).get("model")
        if isinstance(base_ref, list) and len(base_ref) == 2:
            src = graph.get(base_ref[0])
            if src and src.get("class_type") == "Krea2ControlLoRALoader":
                base_ref = src.get("inputs", {}).get("model")
        # Rewire everything that consumed the apply node's output
        for n in graph.values():
            if not isinstance(n, dict):
                continue
            for field, val in list((n.get("inputs") or {}).items()):
                if isinstance(val, list) and len(val) == 2 and val[0] == aid:
                    n["inputs"][field] = base_ref

    # Remember the control images feeding the encode nodes, drop the branch
    image_srcs = []
    for nid, n in list(graph.items()):
        if not isinstance(n, dict):
            continue
        if n.get("class_type") == "Krea2ControlImageEncode":
            ref = n.get("inputs", {}).get("control_image")
            if isinstance(ref, list) and len(ref) == 2:
                image_srcs.append(ref[0])
        if n.get("class_type") in _KREA2_CONTROL_CLASSES:
            del graph[nid]

    # Orphaned LoadImage feeders would fail validation (example.png) — drop
    # them unless something else still consumes their output.
    for src_id in image_srcs:
        src = graph.get(src_id)
        if not src or src.get("class_type") != "LoadImage":
            continue
        still_used = any(
            isinstance(v, list) and len(v) == 2 and v[0] == src_id
            for n in graph.values() if isinstance(n, dict)
            for v in (n.get("inputs") or {}).values()
        )
        if not still_used:
            del graph[src_id]
    return True


_CONTROLNET_FEEDER_CLASSES = ("SetUnionControlNetType", "ControlNetLoader",
                              "LoadImage")
_CONTROL_PARAM_BY_TYPE = {"depth": "depth_image", "pose": "pose_image",
                          "canny": "canny_image"}


def _pval(p, key):
    """Read a param off a dict or a Pydantic model uniformly."""
    return p.get(key) if isinstance(p, dict) else getattr(p, key, None)


def _refs_node(graph: Dict[str, Any], nid) -> bool:
    """True if any node's inputs still reference [nid, *]."""
    for n in graph.values():
        if not isinstance(n, dict):
            continue
        for v in (n.get("inputs") or {}).values():
            if isinstance(v, list) and len(v) == 2 and v[0] == nid:
                return True
    return False


def strip_controlnet(graph: Dict[str, Any], p) -> bool:
    """
    Conditioning-path union-ControlNet branch used by the SDXL/Z-Image/Flux
    arches (the counterpart to the model-path strip_krea2_control). Each
    ControlNetApplyAdvanced node is tagged _meta.sb_control = depth|pose|canny
    and spliced into the positive/negative conditioning chain between the text
    encoders (29/27) and the guider. When the request lacks the matching
    control map, remove that apply node — rewiring its consumers back to its
    own upstream conditioning — and prune its now-orphaned feeders
    (SetUnionControlNetType / ControlNetLoader / LoadImage). So the bundled
    workflow runs on installs WITHOUT the ControlNet model, and each control
    engages exactly when its map is supplied. Pure — unit tested
    (test_controlnet.py). Returns True when at least one branch was removed.
    """
    applies = [(nid, n) for nid, n in graph.items()
               if isinstance(n, dict)
               and n.get("class_type") == "ControlNetApplyAdvanced"
               and (n.get("_meta") or {}).get("sb_control") in _CONTROL_PARAM_BY_TYPE
               # build_regional_pass rewired this branch to preprocess the
               # approved base image in-graph — always kept.
               and not (n.get("_meta") or {}).get("sb_regional")]
    if not applies:
        return False

    feeder_ids = set()
    removed = False
    for aid, node in applies:
        ctype = (node.get("_meta") or {}).get("sb_control")
        param = _CONTROL_PARAM_BY_TYPE.get(ctype)
        if param and _pval(p, param):
            continue  # map supplied → keep this control
        inputs = node.get("inputs", {})
        up_pos = inputs.get("positive")
        up_neg = inputs.get("negative")
        cn = inputs.get("control_net")
        if isinstance(cn, list) and len(cn) == 2:
            feeder_ids.add(cn[0])
        img = inputs.get("image")
        if isinstance(img, list) and len(img) == 2:
            feeder_ids.add(img[0])
        # Splice out: redirect consumers of this apply's outputs to its
        # upstream conditioning (resolves transitively across chained applies).
        for n in graph.values():
            if not isinstance(n, dict):
                continue
            for f, v in list((n.get("inputs") or {}).items()):
                if isinstance(v, list) and len(v) == 2 and v[0] == aid:
                    n["inputs"][f] = up_pos if v[1] == 0 else up_neg
        del graph[aid]
        removed = True

    if not removed:
        return False

    # A SetUnionControlNetType feeder traces back to a ControlNetLoader — add
    # those to the prune candidates too.
    for fid in list(feeder_ids):
        node = graph.get(fid)
        if node and node.get("class_type") == "SetUnionControlNetType":
            cn = node.get("inputs", {}).get("control_net")
            if isinstance(cn, list) and len(cn) == 2:
                feeder_ids.add(cn[0])

    # Prune orphaned feeders. Several passes so a loader shared by now-removed
    # SetUnion nodes is caught after those are gone (a kept control chain keeps
    # its whole feeder chain alive).
    for _ in range(3):
        for fid in list(feeder_ids):
            node = graph.get(fid)
            if not node or node.get("class_type") not in _CONTROLNET_FEEDER_CLASSES:
                continue
            if not _refs_node(graph, fid):
                del graph[fid]
    return True


def build_regional_pass(graph: Dict[str, Any], p) -> bool:
    """
    Phase 2 of the two-phase multi-character pipeline (reference:
    regionalConditioningWith_v20 "Phase2_Generating image", screenshot 03-5).
    Given ``p.base_image`` (the APPROVED phase-1 base image, already uploaded
    to ComfyUI input/):

      - the pose ControlNet branch's image becomes ``DWPreprocessor(base)``
        (reference: OpenPose from the pasted base, strength 0.90) and the
        depth branch's image becomes ``DepthAnythingV2Preprocessor(base)``
        (reference strength 0.45) — structure is locked to the base the user
        approved, not to the stage sketch that produced it;
      - the sampler's empty latent is swapped for ``VAEEncode(base)`` — the
        reference runs denoise 1.0, so this is a size template (none of the
        base's pixels survive);
      - reference strengths are DEFAULTS: an explicit ``pose_strength`` /
        ``depth_strength`` param (already injected by apply_param_map) wins;
      - the rewired branches are tagged ``_meta.sb_regional`` so
        strip_controlnet keeps them (their *_image params are absent on a
        phase-2 call); the canny branch is untouched and strips as usual.

    Runs BEFORE the strips and build_regions. Pure — unit tested
    (test_regional_pass.py). Node ids 980+. Returns True when built.
    """
    base = _pval(p, "base_image")
    if not base:
        return False

    nid = [980]

    def nx():
        s = str(nid[0]); nid[0] += 1
        return s

    load = nx()
    graph[load] = {"class_type": "LoadImage",
                   "inputs": {"image": base, "upload": "image"},
                   "_meta": {"title": "Approved base image (phase 1)",
                             "sb_regional": True}}

    # Reference preprocessor settings (mirrors workflows/preprocess_*.json).
    # POSE is deliberately NOT extracted from the base: DWPose fails on dark /
    # stylized base renders (live-confirmed 2026-07-06; the reference's own
    # OpenPose preview on their base was black too) — and the stage skeletons
    # are user-authored ground truth anyway, so the pose branch keeps the
    # normal pose_image param (the stage composite), sent by the frontend on
    # the regional call. Only DEPTH comes from the approved base (environment
    # + figure volume, robust on dark images).
    _PRE = {
        "depth": ("DepthAnythingV2Preprocessor",
                  {"ckpt_name": "depth_anything_v2_vitl.pth", "resolution": 1024},
                  "depth_strength", 0.45),
    }

    built = False
    for aid, n in list(graph.items()):
        if not isinstance(n, dict) or n.get("class_type") != "ControlNetApplyAdvanced":
            continue
        ctype = (n.get("_meta") or {}).get("sb_control")
        if ctype not in _PRE:
            continue
        cls, defaults, strength_param, ref_strength = _PRE[ctype]
        pre = nx()
        graph[pre] = {"class_type": cls,
                      "inputs": dict(defaults, image=[load, 0]),
                      "_meta": {"title": ctype + " from approved base",
                                "sb_regional": True}}
        old_img = n["inputs"].get("image")
        n["inputs"]["image"] = [pre, 0]
        # Reference strength as the default; an explicit param wins (it was
        # already injected into this node by apply_param_map).
        if _pval(p, strength_param) is None:
            n["inputs"]["strength"] = ref_strength
        n.setdefault("_meta", {})["sb_regional"] = True
        # Prune the now-orphaned stage-map LoadImage feeder.
        if isinstance(old_img, list) and not _refs_node(graph, old_img[0]):
            feeder = graph.get(old_img[0])
            if feeder and feeder.get("class_type") == "LoadImage":
                del graph[old_img[0]]
        built = True

    if not built:
        # No control branches to rewire (arch without the union-CN chain) —
        # phase 2 without structural lock would lose the composition entirely;
        # leave the graph untouched.
        graph.pop(load, None)
        return False

    # The LATENT stays EMPTY (clean noise). We initially VAEEncode'd the base
    # as a "size template" (reference parity, denoise 1.0), but at full sigmas
    # the encoded base still leaves a low-frequency residue under the sample —
    # live-confirmed as ghosting/mud vs an EmptyLatent benchmark with
    # otherwise identical sampler settings (2026-07-06). Structure is already
    # fully enforced by the pose + depth ControlNets; dims come from
    # params.width/height like any firstpass.
    return True


def _region_anchor(graph: Dict[str, Any], base_positive: str) -> str:
    """Anchor after a ConditioningAverage that consumes the base positive
    (illustrious 105) so regional structure isn't averaged away; otherwise the
    base positive itself."""
    for aid, an in graph.items():
        if isinstance(an, dict) and an.get("class_type") == "ConditioningAverage":
            ct = an.get("inputs", {}).get("conditioning_to")
            if isinstance(ct, list) and len(ct) == 2 and ct[0] == base_positive:
                return aid
    return base_positive


def build_regions(graph: Dict[str, Any], p, base_positive: str = "29",
                  force: bool = False, out=None, include_base: bool = True,
                  include_background: bool = True,
                  cond_area: str = "mask bounds") -> bool:
    """
    Masked / regional prompting with optional per-region LoRA. Given ``p.regions``
    = ``[{"prompt", "mask", "loras"?, "weight"?}, ...]`` (mask = uploaded
    white-on-black region image; loras = ``[{path, strength}]`` for that region
    only):

      - each region prompt → a CLIPTextEncode. When the region carries LoRAs,
        they are attached as HOOKS (``CreateHookLora`` chained via prev_hooks →
        ``SetClipHooks`` apply_to_conds) so the LoRA rides the region's masked
        CONDITIONING instead of the whole model — i.e. it only affects that
        character's silhouette (native ComfyUI masked-LoRA, Dec-2024+; compatible
        with all models — ComfyUI core applies cond-attached hooks during
        sampling on EVERY arch). Regions without loras use the base CLIP.
      - each region mask is FEATHERED (``ImpactGaussianBlurMask`` 10/10, like the
        reference regional workflow) so region transitions don't seam.
      - regions combine onto the base positive via
        ``ConditioningSetPropertiesAndCombine`` (mask + hook-aware combine).

    Node 29 (the anchor) is STYLE only, added as a whole-frame (unmasked) layer
    so the style applies everywhere once (not duplicated per region). The
    background prompt (``p.background_prompt`` = location) is masked to the
    INVERTED union of the (blurred) character masks. Regions combine with
    ``ConditioningSetProperties`` (first) / ``ConditioningSetPropertiesAndCombine``
    (rest).

    Anchors via ``_region_anchor``. Composes with the union-ControlNet branch:
    build_regions runs BEFORE the strips, so the combined conditioning flows into
    the control chain (or straight to the guider once stripped).

    ``force=True`` runs the assembly even when the attention_couple flag is set
    (build_attention_couple calls it that way and layers the A8R8 model patch on
    top — the regions must stay IN the positive for the LoRA hooks to apply).
    ``out`` (list) collects ``{"cond", "mask", "weight"}`` per built region for
    that patch.

    Pure — unit tested (test_regions.py). Node ids 900+. Returns True when a
    region was built.
    """
    regions = _pval(p, "regions")
    if not regions or (_pval(p, "attention_couple") and not force):
        return False   # AC path drives this via build_attention_couple(force=True)
    text_node = graph.get(base_positive)
    if not isinstance(text_node, dict):
        return False
    clip_ref = text_node.get("inputs", {}).get("clip")

    anchor = _region_anchor(graph, base_positive)

    nid = [900]

    def nx():
        s = str(nid[0]); nid[0] += 1
        return s

    new_ids = set()
    mask_ids = []                       # blurred region mask ids (for the bg union)
    prepped = []                        # {enc, blur, weight} per region (pass 1)
    for region in regions:
        if not isinstance(region, dict):
            continue
        prompt = region.get("prompt")
        mask = region.get("mask")
        if not prompt or not mask:
            continue

        # Per-region LoRA → hook chain + hooked CLIP (apply_to_conds attaches the
        # hook to the region's conditioning).
        region_clip = clip_ref
        prev = None
        for l in (region.get("loras") or []):
            if not isinstance(l, dict) or not l.get("path"):
                continue
            strength = l.get("strength", 1.0)
            hid = nx()
            inp = {"lora_name": l["path"], "strength_model": strength, "strength_clip": strength}
            if prev is not None:
                inp["prev_hooks"] = [prev, 0]
            graph[hid] = {"class_type": "CreateHookLora", "inputs": inp,
                          "_meta": {"title": "Region LoRA hook", "sb_region": True}}
            new_ids.add(hid)
            prev = hid
        if prev is not None:
            sid = nx()
            graph[sid] = {"class_type": "SetClipHooks",
                          "inputs": {"clip": clip_ref, "apply_to_conds": True,
                                     "schedule_clip": False, "hooks": [prev, 0]},
                          "_meta": {"title": "Set region CLIP hooks", "sb_region": True}}
            new_ids.add(sid)
            region_clip = [sid, 0]

        enc = nx()
        graph[enc] = {"class_type": "CLIPTextEncode",
                      "inputs": {"text": prompt, "clip": region_clip},
                      "_meta": {"title": "Region prompt", "sb_region": True}}
        img = nx()
        graph[img] = {"class_type": "LoadImage",
                      "inputs": {"image": mask, "upload": "image"},
                      "_meta": {"title": "Region mask", "sb_region": True}}
        msk = nx()
        graph[msk] = {"class_type": "ImageToMask",
                      "inputs": {"image": [img, 0], "channel": "red"},
                      "_meta": {"sb_region": True}}
        # Feather the silhouette (reference workflow blurs every region mask
        # before the conds AND the attention patch — soft region transitions).
        blur = nx()
        graph[blur] = {"class_type": "ImpactGaussianBlurMask",
                       "inputs": {"mask": [msk, 0], "kernel_size": 10, "sigma": 10},
                       "_meta": {"title": "Feather region mask", "sb_region": True}}
        new_ids.update((enc, img, msk, blur))
        mask_ids.append(blur)
        prepped.append({"enc": enc, "blur": blur,
                        "weight": region.get("weight", 0.8)})

    if not prepped:
        return False

    # Overlap resolution (2026-07-06): regions arrive in stage z-order —
    # earlier placements sit BEHIND later ones — so each region's effective
    # mask subtracts every LATER (in-front) region's mask. Otherwise both
    # conds fire in the overlap and the front character gets contaminated
    # (the reference workflow's masks are hand-drawn ~disjoint; ours are SAM
    # silhouettes that genuinely overlap when characters stand in front of
    # each other).
    for i, pr in enumerate(prepped):
        eff = [pr["blur"], 0]
        for j in range(i + 1, len(prepped)):
            sub = nx()
            graph[sub] = {"class_type": "MaskComposite",
                          "inputs": {"destination": eff,
                                     "source": [prepped[j]["blur"], 0],
                                     "x": 0, "y": 0, "operation": "subtract"},
                          "_meta": {"title": "Region minus in-front overlap",
                                    "sb_region": True}}
            new_ids.add(sub)
            eff = [sub, 0]
        pr["mask"] = eff

    regions_cond = None                 # combined MASKED regions (no base yet)
    for pr in prepped:
        if out is not None:
            out.append({"cond": [pr["enc"], 0], "mask": pr["mask"],
                        "weight": pr["weight"]})
        # cond_area: the masked path keeps "mask bounds" (confines the cond to
        # its mask's box); the AC path passes "default" — the reference's
        # combine chain runs 'default' (screenshot 03-4), letting the mask
        # itself do the shaping while the A8R8 patch separates attention.
        if regions_cond is None:
            setp = nx()
            graph[setp] = {"class_type": "ConditioningSetProperties",
                           "inputs": {"cond_NEW": [pr["enc"], 0], "mask": pr["mask"],
                                      "strength": 1.0, "set_cond_area": cond_area},
                           "_meta": {"sb_region": True}}
            new_ids.add(setp)
            regions_cond = [setp, 0]
        else:
            comb = nx()
            graph[comb] = {"class_type": "ConditioningSetPropertiesAndCombine",
                           "inputs": {"cond": regions_cond, "cond_NEW": [pr["enc"], 0],
                                      "mask": pr["mask"], "strength": 1.0,
                                      "set_cond_area": cond_area},
                           "_meta": {"sb_region": True}}
            new_ids.add(comb)
            regions_cond = [comb, 0]

    combined = regions_cond
    # Background (location) → the INVERTED union of the character masks, so it
    # lands only in the negative of the composited masks. (Masked path only —
    # the reference/AC path keeps scene text in the base prompt instead.)
    background = _pval(p, "background_prompt")
    if background and include_background:
        union = [mask_ids[0], 0]
        for mid in mask_ids[1:]:
            mc = nx()
            graph[mc] = {"class_type": "MaskComposite",
                         "inputs": {"destination": union, "source": [mid, 0],
                                    "x": 0, "y": 0, "operation": "add"},
                         "_meta": {"sb_region": True}}
            new_ids.add(mc)
            union = [mc, 0]
        inv = nx()
        graph[inv] = {"class_type": "InvertMask", "inputs": {"mask": union},
                      "_meta": {"title": "Background = negative of the composited masks",
                                "sb_region": True}}
        bgenc = nx()
        graph[bgenc] = {"class_type": "CLIPTextEncode",
                        "inputs": {"text": background, "clip": clip_ref},
                        "_meta": {"title": "Background (location)", "sb_region": True}}
        wbg = nx()
        graph[wbg] = {"class_type": "ConditioningSetPropertiesAndCombine",
                      "inputs": {"cond": combined, "cond_NEW": [bgenc, 0],
                                 "mask": [inv, 0], "strength": 1.0,
                                 "set_cond_area": "default"},
                      "_meta": {"sb_region": True}}
        new_ids.update((inv, bgenc, wbg))
        combined = [wbg, 0]

    # Base/style (node 29 / anchor) as a whole-frame layer — no mask, applies
    # everywhere. This MATCHES the reference: its combine chain's first input
    # is the base_prompt cond, fed invisibly via Anything-Everywhere
    # (screenshot 03-4 — a link-trace of the JSON misses it), so the sampled
    # positive is base + masked regions there too. Order (base first vs last)
    # is immaterial — Combine concatenates cond lists.
    final = combined
    if include_base:
        styc = nx()
        graph[styc] = {"class_type": "ConditioningSetPropertiesAndCombine",
                       "inputs": {"cond": combined, "cond_NEW": [anchor, 0],
                                  "strength": 1.0, "set_cond_area": "default"},
                       "_meta": {"title": "Style (whole frame, no mask)", "sb_region": True}}
        new_ids.add(styc)
        final = [styc, 0]

    for cur, n in graph.items():
        if cur in new_ids or cur == anchor or not isinstance(n, dict):
            continue
        for field, v in list((n.get("inputs") or {}).items()):
            if isinstance(v, list) and len(v) == 2 and v[0] == anchor and v[1] == 0:
                n["inputs"][field] = final
    return True


def build_attention_couple(graph: Dict[str, Any], p, clip_node: str = "29") -> bool:
    """
    Regional prompting via Attention Couple — **A8R8_ComfyUI_nodes** wiring
    (2026-07-06 rework; replaces ppm ``AttentionCouplePPM``), adopted from the
    civitai "Regional Conditioning with AttentionCouple" reference workflow:

      1. The region conds STAY IN THE POSITIVE: ``build_regions(force=True)``
         assembles the masked ``ConditioningSetPropertiesAndCombine`` chain with
         feathered masks and per-region ``CreateHookLora`` hooks. Because the
         conds remain in the sampled positive, ComfyUI **core** applies the
         cond-attached LoRA hooks — per-region character LoRAs work in the MAIN
         sampler (the ppm node consumed region conds as private ``cond_N``
         inputs, bypassing core hook handling, which is why per-region LoRAs
         never applied and had to be dropped).
      2. The attention patch is layered on the MODEL: per region an
         ``AttentionCoupleRegion`` (cond + feathered mask + weight, default 0.8)
         → ``AttentionCoupleRegions`` (region_1..region_11) → ``AttentionCouple``
         (model, base_prompt = the anchor cond, global_prompt_weight 0.9,
         width/height = the generation dims). The guider's model is rewired to
         the patch.

    Illustrious only (the A8R8 patch targets SDXL attention). Other arches get
    the same feature set minus the hard separation via the plain masked path —
    the LoRA hooks are core and arch-agnostic. Pure — unit tested
    (test_regions.py). Node ids 960+ (build_regions uses 900+). Returns True
    when built.
    """
    regions = _pval(p, "regions")
    if not regions or not _pval(p, "attention_couple"):
        return False
    # Patch targets: the guider on firstpass graphs; on guider-less graphs
    # (secondpass samplers/detailers, thirdpass upscaler — 2026-07-06 refine
    # rework) every sampling node that takes BOTH a model and a positive, so
    # the attention patch rides the whole refine chain like the reference.
    guider_id = None
    for nid, n in graph.items():
        if isinstance(n, dict) and n.get("class_type") in ("CFGGuider", "BasicGuider"):
            guider_id = nid
            break
    patch_targets = []
    if guider_id:
        patch_targets = [guider_id]
    else:
        for nid, n in graph.items():
            if not isinstance(n, dict):
                continue
            inp = n.get("inputs", {})
            if isinstance(inp.get("model"), list) and "positive" in inp:
                patch_targets.append(nid)
    if not patch_targets:
        return False
    model_ref = graph[patch_targets[0]].get("inputs", {}).get("model")
    if not isinstance(model_ref, list):
        return False

    # base_prompt for the patch = the anchor cond (style/base text), captured
    # BEFORE build_regions rewires the anchor's consumers to the combined chain.
    anchor = _region_anchor(graph, clip_node)

    # Reference-exact positive (screenshot 03-4): base cond (quality + style +
    # scene text — kept in the base by the frontend under AC) + each
    # character's masked cond at set_cond_area 'default', LoRA hooks riding
    # the masked conds. No background layer — the reference has none; scene/
    # environment text lives in the base, which is also the AC patch's
    # base_prompt (global_prompt_weight 0.9).
    out = []
    if not build_regions(graph, p, base_positive=clip_node, force=True,
                         out=out, include_background=False,
                         cond_area="default") or not out:
        return False

    nid = [960]

    def nx():
        s = str(nid[0]); nid[0] += 1
        return s

    region_ids = []
    for r in out[:11]:   # AttentionCoupleRegions carries up to 11 regions
        rid = nx()
        graph[rid] = {"class_type": "AttentionCoupleRegion",
                      "inputs": {"cond": r["cond"], "mask": r["mask"],
                                 "weight": r["weight"]},
                      "_meta": {"sb_ac": True}}
        region_ids.append(rid)

    regs = nx()
    regs_inputs = {}
    for i, rid in enumerate(region_ids):
        regs_inputs["region_%d" % (i + 1)] = [rid, 0]
    graph[regs] = {"class_type": "AttentionCoupleRegions", "inputs": regs_inputs,
                   "_meta": {"sb_ac": True}}

    ac = nx()
    graph[ac] = {"class_type": "AttentionCouple",
                 "inputs": {
                     "model": model_ref,
                     "base_prompt": [anchor, 0],
                     "regions": [regs, 0],
                     "global_prompt_weight": _pval(p, "ac_base_strength") or 0.9,
                     "width": _pval(p, "width") or 1024,
                     "height": _pval(p, "height") or 1024,
                 },
                 "_meta": {"title": "Attention Couple (A8R8, regional)",
                           "sb_ac": True}}
    for tid in patch_targets:
        graph[tid]["inputs"]["model"] = [ac, 0]
    return True


def build_regional_upscale(graph: Dict[str, Any], p) -> bool:
    """
    Regional step 3 (reference "Phase3_Upscaler", screenshot 04-1): swap the
    thirdpass's IterativeImageUpscale + PixelKSampleUpscalerProvider for
    ``UltimateSDUpscale`` (2.0×, mode Linear), inheriting the provider's
    model/positive/negative/seed/cfg/sampler refs and the iterative node's
    pixels/vae — so when build_regions + build_attention_couple run AFTER
    this, the upscale resample keeps the per-character separation + LoRA
    hooks instead of being regional-blind. Only for regional shots
    (``p.regions``). Pure — unit tested (test_regional_pass.py). Node id 990.
    Returns True when swapped.
    """
    if not _pval(p, "regions"):
        return False
    iter_id = next((k for k, n in graph.items() if isinstance(n, dict)
                    and n.get("class_type") == "IterativeImageUpscale"), None)
    if not iter_id:
        return False
    it = graph[iter_id].get("inputs", {})
    prov_ref = it.get("upscaler")
    prov_id = prov_ref[0] if isinstance(prov_ref, list) else None
    prov = graph.get(prov_id, {}).get("inputs", {}) if prov_id else {}

    usd = "990"
    graph[usd] = {"class_type": "UltimateSDUpscale",
                  "inputs": {
                      "image": it.get("pixels"),
                      "model": prov.get("model"),
                      "positive": prov.get("positive"),
                      "negative": prov.get("negative"),
                      "vae": it.get("vae"),
                      "upscale_model": prov.get("upscale_model_opt"),
                      # 1.4 = parity with the iterative path this replaces
                      # (the reference's 2.0 compounded with step 2's upscale
                      # and blew the output size up — live feedback 2026-07-06).
                      "upscale_by": 1.4,
                      "seed": prov.get("seed"),
                      "steps": 20,
                      "cfg": prov.get("cfg"),
                      "sampler_name": prov.get("sampler_name", "dpmpp_2m"),
                      "scheduler": prov.get("scheduler", "karras"),
                      "denoise": 0.30,
                      "mode_type": "Linear",
                      "tile_width": 1024, "tile_height": 1024,
                      "mask_blur": 8, "tile_padding": 32,
                      "seam_fix_mode": "None", "seam_fix_denoise": 1.0,
                      "seam_fix_width": 64, "seam_fix_mask_blur": 8,
                      "seam_fix_padding": 16,
                      "force_uniform_tiles": True, "tiled_decode": False,
                      "batch_size": 1,
                  },
                  "_meta": {"title": "Regional upscale (USDU 2x Linear)",
                            "sb_regional3": True}}

    for n in graph.values():
        if not isinstance(n, dict) or (n.get("_meta") or {}).get("sb_regional3"):
            continue
        for f, v in list((n.get("inputs") or {}).items()):
            if isinstance(v, list) and len(v) == 2 and v[0] == iter_id:
                n["inputs"][f] = [usd, 0]
    del graph[iter_id]
    if prov_id and not _re