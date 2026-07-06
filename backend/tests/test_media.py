"""
Tests for the media service's pure logic (app/media.py): ffmpeg output
parsing, concat list building, frame→time math.

Run from the backend/ directory:
    python -m pytest tests/test_media.py -v
or directly:
    python tests/test_media.py

Loaded directly from file — no app-package (fastapi) dependency.
"""
import importlib.util
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_spec = importlib.util.spec_from_file_location(
    "media", os.path.join(BACKEND_DIR, "app", "media.py"))
media = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(media)


_WAN_STDERR = """Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'clip.mp4':
  Duration: 00:00:05.06, start: 0.000000, bitrate: 2263 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637634), yuv420p(progressive), 832x480 [SAR 1:1 DAR 26:15], 2260 kb/s, 16 fps, 16 tbr, 16384 tbn (default)
"""

_LTX_STDERR = """Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'video.mp4':
  Duration: 00:00:10.03, start: 0.000000, bitrate: 8342 kb/s
  Stream #0:0[0x1](und): Video: hevc (Main) (hev1 / 0x31766568), yuv420p(tv), 1920x1080, 8107 kb/s, 30 fps, 30 tbr, 15360 tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 192 kb/s (default)
"""


def test_parse_wan_clip():
    info = media.parse_ffmpeg_info(_WAN_STDERR)
    assert info["duration"] == 5.06
    assert info["fps"] == 16
    assert info["frames"] == 81            # round(5.06 * 16)
    assert info["width"] == 832
    assert info["height"] == 480


def test_parse_ltx_clip_with_audio():
    info = media.parse_ffmpeg_info(_LTX_STDERR)
    assert info["fps"] == 30
    assert info["frames"] == 301           # round(10.03 * 30)
    assert info["width"] == 1920
    assert info["height"] == 1080


def test_parse_fractional_fps_and_tbr_fallback():
    text = "Duration: 00:00:04.00, x\n Video: h264, yuv420p, 640x360, 23.976 fps,"
    info = media.parse_ffmpeg_info(text)
    assert info["fps"] == 23.976
    assert info["frames"] == 96

    tbr_only = "Duration: 00:01:00.00, x\n Video: vp9, yuv420p, 512x512, 24 tbr,"
    info2 = media.parse_ffmpeg_info(tbr_only)
    assert info2["fps"] == 24
    assert info2["frames"] == 1440


def test_parse_garbage_is_safe():
    info = media.parse_ffmpeg_info("not ffmpeg output at all")
    assert info == {"duration": None, "fps": None, "frames": None,
                    "width": None, "height": None}


def test_build_concat_list_escapes_quotes():
    text = media.build_concat_list(["/tmp/a.mp4", "/tmp/it's.mp4"])
    lines = text.strip().split("\n")
    assert lines[0] == "file '/tmp/a.mp4'"
    assert "it'\\''s.mp4" in lines[1]
    assert text.endswith("\n")


def test_frame_to_seconds():
    assert media.frame_to_seconds(0, 16) == 0.0
    assert media.frame_to_seconds(32, 16) == 2.0
    assert abs(media.frame_to_seconds(30, 23.976) - 1.2512) < 0.001
    try:
        media.frame_to_seconds(10, 0)
        assert False, "fps=0 must raise"
    except ValueError:
        pass


if __name__ == "__main__":
    fns = [(n, f) for n, f in sorted(globals().items())
           if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in fns:
        try:
            fn()
            print(f"  PASS {name}")
        except AssertionError as e:
            failed += 1
            print(f"  FAIL {name}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    sys.exit(1 if failed else 0)
