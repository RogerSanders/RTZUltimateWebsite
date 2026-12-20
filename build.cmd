@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if not errorlevel 1 (
    py -3 tools\build.py %*
) else (
    python tools\build.py %*
)
if errorlevel 1 exit /b 1
endlocal
