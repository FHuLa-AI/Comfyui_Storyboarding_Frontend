#!/usr/bin/env bash
set -e

# Always run from this script's directory
cd "$(dirname "$0")"

# ComfyUI URL (override when launching if needed)
export COMFYUI_URL="${COMFYUI_URL:-http://127.0.0.1:8188}"

echo "Using COMFYUI_URL=$COMFYUI_URL"
echo "Frontend will open at http://127.0.0.1:9000"

python main.py
