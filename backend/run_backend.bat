@echo off
setlocal ENABLEDELAYEDEXPANSION

rem ComfyUI URL (can override before running)
if "%COMFYUI_URL%"=="" set COMFYUI_URL=http://127.0.0.1:8188

echo Using COMFYUI_URL=%COMFYUI_URL%
echo Frontend will open at http://127.0.0.1:9000

rem Run with the project venv's Python so deps (fastapi, etc.) are always found,
rem regardless of whether the venv is activated in the shell.
cd /d "%~dp0"
set "VENV_PY=%~dp0..\.venv\Scripts\python.exe"
if not exist "%VENV_PY%" (
    echo.
    echo ===== .venv Python not found at "%VENV_PY%" =====
    echo Create it and install deps from root folder:
    echo     python -m venv .venv
    echo     .venv\Scripts\python -m pip install -r backend\requirements.txt
    pause
    endlocal
    exit /b 1
)

"%VENV_PY%" main.py
if errorlevel 1 (
    echo.
    echo ===== Backend crashed with error above =====
    pause
)

endlocal
