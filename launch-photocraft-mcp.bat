@echo off
setlocal EnableExtensions

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

set "DATA_DIR=%ROOT%\PhotoCraftData"
set "FONTS_DIR=%ROOT%\fonts"
set "TOKEN_FILE=%DATA_DIR%\control.token"

if not exist "%DATA_DIR%" mkdir "%DATA_DIR%"
if not exist "%FONTS_DIR%\custom" mkdir "%FONTS_DIR%\custom"
if not exist "%ROOT%\custom" mkdir "%ROOT%\custom"
if not exist "%ROOT%\assets_library" mkdir "%ROOT%\assets_library"
if not exist "%ROOT%\projects" mkdir "%ROOT%\projects"

if not exist "%TOKEN_FILE%" (
    powershell -NoProfile -Command "$t = -join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) }); [System.IO.File]::WriteAllText('%TOKEN_FILE%', $t, (New-Object System.Text.UTF8Encoding($false)))"
)
icacls "%TOKEN_FILE%" /inheritance:r /grant:r "%USERDOMAIN%\%USERNAME%:(R,W)" >nul 2>&1

if exist "%DATA_DIR%\.env.local" (
    icacls "%DATA_DIR%\.env.local" /inheritance:r /grant:r "%USERDOMAIN%\%USERNAME%:(R,W)" >nul 2>&1
)

set "CRAFT_FONT_STORE=%FONTS_DIR%"
set "PHOTOCRAFT_AUTOMATION_READ_ROOT=%ROOT%"
set "PHOTOCRAFT_AUTOMATION_WRITE_ROOT=%ROOT%"
set "PHOTOCRAFT_CONTROL_PORT=7878"
set "PHOTOCRAFT_CONTROL_TOKEN_FILE=%TOKEN_FILE%"
set "PHOTOCRAFT_MOBDE3_MODELS=%ROOT%\mobde3\models"

REM Rollback: pass --vanilla to skip custom helper and use built-in mobde3\mobde3_photo_helper.py
if /I "%~1"=="--vanilla" (
    set "PHOTOCRAFT_MOBDE3_HELPER="
    echo Starting PhotoCraft-Mobde3 [VANILLA helper] (Portable + Control Port 127.0.0.1:7878)...
) else (
    set "PHOTOCRAFT_MOBDE3_HELPER=%ROOT%\custom\mobde3_custom_helper.py"
    echo Starting PhotoCraft-Mobde3 [CUSTOM helper] (Portable + Control Port 127.0.0.1:7878)...
)
start "" "%ROOT%\PhotoCraft-Mobde3.exe" --control 7878 --control-token-file "%TOKEN_FILE%"
exit /b 0
