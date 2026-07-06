@echo off
setlocal ENABLEDELAYEDEXPANSION

rem Run the backend test suite with the project venv's Python (same one
rem run_backend.bat uses), so fastapi & friends are always found regardless
rem of what "python" on PATH points at.
rem
rem   backend\run_tests.bat            — run every tests\test_*.py
rem   backend\run_tests.bat regions    — run just tests\test_regions.py

cd /d "%~dp0"
set "VENV_PY=%~dp0..\.venv\Scripts\python.exe"
if not exist "%VENV_PY%" (
    echo .venv Python not found at "%VENV_PY%"
    echo Create it and install deps from the root folder:
    echo     python -m venv .venv
    echo     .venv\Scripts\python -m pip install -r backend\requirements.txt
    exit /b 1
)

set FAIL=0
if "%~1"=="" (
    for %%T in (tests\test_*.py) do (
        echo ===== %%T =====
        "%VENV_PY%" "%%T"
        if errorlevel 1 set FAIL=1
        echo.
    )
) else (
    "%VENV_PY%" "tests\test_%~1.py"
    if errorlevel 1 set FAIL=1
)

if !FAIL!==1 (
    echo ===== SOME BACKEND TESTS FAILED =====
    exit /b 1
)
echo ===== ALL BACKEND TESTS PASSED =====
endlocal
