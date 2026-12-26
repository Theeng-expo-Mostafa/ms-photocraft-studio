param(
    [Parameter(Mandatory = $true)][string]$AppExe,
    [Parameter(Mandatory = $true)][string]$TokenFile,
    [Parameter(Mandatory = $true)][string]$Root,
    [Parameter(Mandatory = $true)][string]$PanelLog,
    [Parameter(Mandatory = $true)][int]$StartPanel
)

$ErrorActionPreference = 'SilentlyContinue'

function Stop-ProcessTreeScoped {
    param([int]$RootPid)
    if ($RootPid -le 0) { return }
    $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $RootPid" -ErrorAction SilentlyContinue)
    foreach ($child in $children) {
        Stop-ProcessTreeScoped -RootPid ([int]$child.ProcessId)
    }
    Stop-Process -Id $RootPid -Force -ErrorAction SilentlyContinue
}

$appProc = Start-Process `
    -FilePath $AppExe `
    -ArgumentList @('--control', '7878', '--control-token-file', $TokenFile) `
    -WorkingDirectory $Root `
    -PassThru

if (-not $appProc) {
    exit 1
}

$panelPid = 0
$panelEntry = Join-Path $Root 'studio-panel\dist\server\index.js'
$panelWorkDir = Join-Path $Root 'studio-panel'
$panelErrLog = "$PanelLog.err"

if ($StartPanel -eq 1 -and (Test-Path -LiteralPath $panelEntry)) {
    $listening = Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue
    if (-not $listening) {
        $env:PHOTOCRAFT_ROOT = $Root
        $env:PHOTOCRAFT_MODE = 'auto'
        $env:STUDIO_PANEL_HOST = '127.0.0.1'
        $env:STUDIO_PANEL_PORT = '8080'
        $panelProc = Start-Process `
            -FilePath 'node.exe' `
            -ArgumentList @('dist\server\index.js') `
            -WorkingDirectory $panelWorkDir `
            -WindowStyle Hidden `
            -RedirectStandardOutput $PanelLog `
            -RedirectStandardError $panelErrLog `
            -PassThru
        if ($panelProc) {
            $panelPid = $panelProc.Id
        }
    }
}

Wait-Process -Id $appProc.Id -ErrorAction SilentlyContinue

if ($panelPid -gt 0) {
    Stop-ProcessTreeScoped -RootPid $panelPid
    Start-Sleep -Milliseconds 300
    $ts = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    Add-Content -LiteralPath $PanelLog -Value "[$ts] [studio-watcher] PhotoCraft PID $($appProc.Id) exited; stopped studio-panel PID $panelPid and its child processes." -Encoding UTF8 -ErrorAction SilentlyContinue
}
exit 0
