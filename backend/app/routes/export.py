"""
POST /api/export/renpy – Download images from ComfyUI and organize into a
Ren'Py-compatible folder structure alongside the .rpy script.

Output structure:
  exports/{project_name}/
    {project_name}.rpy
    game/images/
      bg/          ← background-only renders
      characters/  ← character sprites
      cg/          ← full scene / CG images
"""
import os
import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.config import PROJECT_DIR
from app.utils import comfyui_from_header

router = APIRouter()

EXPORT_DIR = os.path.join(PROJECT_DIR, "exports")


@router.post("/api/export/renpy")
async def api_export_renpy(request: Request):
    body = await request.json()
    comfyui_url = comfyui_from_header(request)

    project_name = body.get("project_name", "storyboard")
    assets = body.get("assets", [])
    rpy_content = body.get("rpy_content", "")

    # Create export directory structure
    export_root = os.path.join(EXPORT_DIR, project_name)
    images_root = os.path.join(export_root, "game", "images")

    for subdir in ["bg", "characters", "cg"]:
        os.makedirs(os.path.join(images_root, subdir), exist_ok=True)

    # Save the .rpy script
    rpy_path = os.path.join(export_root, project_name + ".rpy")
    with open(rpy_path, "w", encoding="utf-8") as f:
        f.write(rpy_content)

    # Download each asset from ComfyUI
    downloaded = []
    errors = []

    async with httpx.AsyncClient() as client:
        for asset in assets:
            url = asset.get("url", "")
            filename = asset.get("filename", "")
            if not url or not filename:
                continue

            # Resolve the download URL
            if url.startswith("/view"):
                dl_url = f"{comfyui_url}{url}"
            elif url.startswith("http"):
                dl_url = url
            else:
                # Already a filename — try to fetch via /view
                dl_url = f"{comfyui_url}/view?filename={url}&type=output"

            dest_path = os.path.join(images_root, filename)
            os.makedirs(os.path.dirname(dest_path), exist_ok=True)

            try:
                resp = await client.get(dl_url, timeout=60, follow_redirects=True)
                resp.raise_for_status()
                with open(dest_path, "wb") as f:
                    f.write(resp.content)
                downloaded.append(filename)
            except Exception as e:
                errors.append({"filename": filename, "error": str(e)})

    return {
        "path": export_root,
        "rpy_file": rpy_path,
        "downloaded": len(downloaded),
        "errors": errors,
        "total": len(assets),
    }


import zipfile
import io
from fastapi.responses import StreamingResponse


@router.post("/api/export/training-data")
async def api_export_training_data(request: Request):
    """
    Package training images into a ZIP with caption .txt files.
    Body: {
        "entity_name": str,              // character/style name (used in filenames)
        "images": [                      // array of image entries
            {
                "url": str,              // ComfyUI /view URL or filename
                "caption": str,          // text caption for this image
                "filename": str?         // optional override filename
            }
        ],
        "trigger_word": str?,            // trigger word prepended to all captions
        "format": "zip"                  // only zip for now
    }
    """
    body = await request.json()
    comfyui_url = comfyui_from_header(request)

    entity_name = body.get("entity_name", "training")
    images = body.get("images", [])
    trigger_word = body.get("trigger_word", "").strip()

    if not images:
        return JSONResponse({"error": "No images provided"}, status_code=400)

    # Create ZIP in memory
    zip_buffer = io.BytesIO()

    async with httpx.AsyncClient() as client:
        with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zf:
            for i, img in enumerate(images):
                url = img.get("url", "")
                caption = img.get("caption", "")
                fname_base = img.get("filename") or f"{entity_name}_{i+1:04d}"

                if not url:
                    continue

                # Resolve download URL
                if url.startswith("/view"):
                    dl_url = f"{comfyui_url}{url}"
                elif url.startswith("http"):
                    dl_url = url
                else:
                    dl_url = f"{comfyui_url}/view?filename={url}&type=output"

                try:
                    resp = await client.get(dl_url, timeout=60, follow_redirects=True)
                    resp.raise_for_status()

                    # Determine extension from content-type
                    ct = resp.headers.get("content-type", "image/png")
                    ext = ".png"
                    if "jpeg" in ct or "jpg" in ct:
                        ext = ".jpg"
                    elif "webp" in ct:
                        ext = ".webp"

                    img_filename = f"{fname_base}{ext}"
                    txt_filename = f"{fname_base}.txt"

                    # Write image
                    zf.writestr(img_filename, resp.content)

                    # Write caption
                    full_caption = f"{trigger_word} {caption}".strip() if trigger_word else caption
                    zf.writestr(txt_filename, full_caption)

                except Exception as e:
                    # Skip failed downloads, log error in a manifest
                    zf.writestr(f"{fname_base}_ERROR.txt", f"Download failed: {e}")

            # Write a manifest/metadata file
            manifest = f"Training Data Export\n"
            manifest += f"Entity: {entity_name}\n"
            manifest += f"Trigger Word: {trigger_word or '(none)'}\n"
            manifest += f"Total Images: {len(images)}\n"
            zf.writestr("manifest.txt", manifest)

    zip_buffer.seek(0)

    safe_name = entity_name.replace(" ", "_").replace("/", "_")[:50]
    return StreamingResponse(
        zip_buffer,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_name}_training.zip"'
        },
    )
