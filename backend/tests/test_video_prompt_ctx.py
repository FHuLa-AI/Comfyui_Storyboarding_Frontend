"""
Tests for the video-prompt Ollama context fix.

Background: vision prompt generations were truncated because the OllamaOptionsV2
node ran with enable_num_ctx=false (so num_ctx wasn't applied and Ollama fell
back to its 4096 default) while think=true filled that small window with a
reasoning trace. These tests lock in the fix and the new configurable num_ctx
path through the param map.

Run from the backend/ directory:
    python -m pytest tests/test_video_prompt_ctx.py -v
or directly:
    python tests/test_video_prompt_ctx.py
"""
import os
import sys

# Make `app` importable when run from anywhere.
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.config import PROMPT_DEFAULTS
from app.models import PromptGenParams
from app.workflow import load_workflow, apply_param_map


# ── 1. The workflow JSON itself is fixed ───────────────────────────────────

def test_workflow_enables_and_raises_num_ctx():
    graph = load_workflow("video_prompt")
    opts = graph["7"]["inputs"]
    assert opts["enable_num_ctx"] is True, "num_ctx must be enabled or it is ignored"
    assert opts["num_ctx"] >= 8192, f"num_ctx too small: {opts['num_ctx']}"


def test_workflow_thinking_disabled():
    graph = load_workflow("video_prompt")
    # Thinking mode burns the context on a reasoning trace before the answer.
    assert graph["8"]["inputs"]["think"] is False


# ── 2. num_ctx is configurable through the param map ───────────────────────

def test_param_map_injects_num_ctx():
    graph = load_workflow("video_prompt")
    params = PromptGenParams(ollama_enable_num_ctx=True, ollama_num_ctx=12000)
    apply_param_map(graph, "video_prompt", params)
    assert graph["7"]["inputs"]["num_ctx"] == 12000
    assert graph["7"]["inputs"]["enable_num_ctx"] is True


def test_defaults_flow_through_like_the_route():
    # Mirror routes/video.py: seed PROMPT_DEFAULTS into a dict, then apply.
    params_dict = dict(PROMPT_DEFAULTS)
    graph = load_workflow("video_prompt")
    apply_param_map(graph, "video_prompt", params_dict)
    assert graph["7"]["inputs"]["enable_num_ctx"] is True
    assert graph["7"]["inputs"]["num_ctx"] >= 8192


def test_prompt_defaults_present_and_sane():
    assert PROMPT_DEFAULTS.get("ollama_enable_num_ctx") is True
    assert PROMPT_DEFAULTS.get("ollama_num_ctx", 0) >= 8192


# ── 3. Regression: existing mappings still work ────────────────────────────

def test_existing_mappings_unaffected():
    graph = load_workflow("video_prompt")
    params = PromptGenParams(ollama_temperature=0.5, ollama_seed=42,
                             ollama_enable_seed=True)
    apply_param_map(graph, "video_prompt", params)
    assert graph["7"]["inputs"]["temperature"] == 0.5
    assert graph["7"]["inputs"]["seed"] == 42
    assert graph["7"]["inputs"]["enable_seed"] is True


def test_none_values_do_not_overwrite():
    # apply_param_map must skip unset (None) fields, leaving JSON defaults intact.
    graph = load_workflow("video_prompt")
    baseline = graph["7"]["inputs"]["num_ctx"]
    params = PromptGenParams(ollama_temperature=0.7)  # num_ctx left None
    apply_param_map(graph, "video_prompt", params)
    assert graph["7"]["inputs"]["num_ctx"] == baseline


if __name__ == "__main__":
    failures = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"PASS {name}")
            except AssertionError as e:
                failures += 1
                print(f"FAIL {name}: {e}")
    print(f"\n{'ALL PASSED' if not failures else str(failures) + ' FAILED'}")
    sys.exit(1 if failures else 0)
