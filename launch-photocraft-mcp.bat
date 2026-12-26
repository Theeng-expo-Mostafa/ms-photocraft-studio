@echo off
setlocal EnableExtensions

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

set "DATA_DIR=%ROOT%\PhotoCraftData"
set "LOG_DIR=%DATA_DIR%\logs"
set "PANEL_LOG=%LOG_DIR%\studio-panel.log"
set "FONTS_DIR=%ROOT%\fonts"
set "TOKEN_FILE=%DATA_DIR%\control.token"

if not exist "%DATA_DIR%" mkdir "%DATA_DIR%"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"
if not exist "%FONTS_DIR%\custom" mkdir "%FONTS_DIR%\custom"
if not exist "%ROOT%\custom" mkdir "%ROOT%\custom"
if not exist "%ROOT%\assets_library" mkdir "%ROOT%\assets_library"
if not exist "%ROOT%\projects" mkdir "%ROOT%\projects"
if not exist "%ROOT%\plugins" mkdir "%ROOT%\plugins"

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

REM Flags: --ms (force MS-PhotoCraft.exe), --mobde3 (force PhotoCraft-Mobde3.exe),
REM        --vanilla (original helper), --no-panel (skip port 8080 server), --panel (accepted, default ON).
set "APP_CHOICE=auto"
set "START_PANEL=1"
set "USE_VANILLA=0"
for %%A in (%*) do (
    if /I "%%~A"=="--ms" set "APP_CHOICE=ms"
    if /I "%%~A"=="--mobde3" set "APP_CHOICE=mobde3"
    if /I "%%~A"=="--vanilla" set "USE_VANILLA=1"
    if /I "%%~A"=="--no-panel" set "START_PANEL=0"
    if /I "%%~A"=="--panel" set "START_PANEL=1"
)

if "%APP_CHOICE%"=="ms" (
    set "APP_EXE=%ROOT%\MS-PhotoCraft.exe"
    if not exist "%APP_EXE%" (
        echo [ERROR] MS-PhotoCraft.exe not found in "%ROOT%".
        exit /b 1
    )
) else if "%APP_CHOICE%"=="mobde3" (
    set "APP_EXE=%ROOT%\PhotoCraft-Mobde3.exe"
) else (
    if exist "%ROOT%\MS-PhotoCraft.exe" (
        set "APP_EXE=%ROOT%\MS-PhotoCraft.exe"
    ) else (
        set "APP_EXE=%ROOT%\PhotoCraft-Mobde3.exe"
    )
)

if not exist "%APP_EXE%" (
    echo [ERROR] Executable not found: "%APP_EXE%".
    exit /b 1
)

if "%USE_VANILLA%"=="1" (
    set "PHOTOCRAFT_MOBDE3_HELPER="
    echo Starting "%APP_EXE%" [VANILLA helper] ^(Portable + Control Port 127.0.0.1:7878^)...
) else (
    set "PHOTOCRAFT_MOBDE3_HELPER=%ROOT%\custom\mobde3_custom_helper.py"
    echo Starting "%APP_EXE%" [CUSTOM helper] ^(Portable + Control Port 127.0.0.1:7878^)...
)

if "%START_PANEL%"=="1" (
    if exist "%ROOT%\studio-panel\dist\server\index.js" (
        netstat -ano | findstr /R /C:":8080 .*LISTENING" >nul 2>&1
        if errorlevel 1 (
            echo Starting Studio Panel silently on http://localhost:8080 ^(auto-stops on PhotoCraft exit^)...
        ) else (
            echo Studio Panel already listening on port 8080 ^(skipping duplicate launch^).
        )
    ) else (
        echo [WARN] studio-panel\dist\server\index.js not built yet. Run: cd studio-panel ^&^& npm install ^&^& npm run build
    )
)

powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File','%ROOT%\scripts\studio-watcher.ps1','-AppExe','%APP_EXE%','-TokenFile','%TOKEN_FILE%','-Root','%ROOT%','-PanelLog','%PANEL_LOG%','-StartPanel','%START_PANEL%' -WindowStyle Hidden"
exit /b 0
