@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if not errorlevel 1 (
    py -3 tools\serve.py %*
) else (
    python tools\serve.py %*
)
if errorlevel 1 (
    echo.
    echo Python 3.10 or newer is required. See README.md.
    pause
)
endlocal
