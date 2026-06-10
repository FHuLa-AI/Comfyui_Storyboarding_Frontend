@echo off
setlocal ENABLEDELAYEDEXPANSION

rem ComfyUI URL (can override before running)
if "%COMFYUI_URL%"=="" set COMFYUI_URL=http://127.0.0.1:8188

echo Using COMFYUI_URL=%COMFYUI_URL%
echo Frontend will open at http://127.0.0.1:9000

python main.py
if errorlevel 1 (
    echo.
    echo ===== Backend crashed with error above =====
    pause
)

endlocal
