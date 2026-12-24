param([string]$Executable, [string]$Project)
$ErrorActionPreference = 'Stop'
$deadline = (Get-Date).AddSeconds(90)
do {
    Start-Sleep -Milliseconds 500
    $window = Get-Process VidBricks -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -eq $Executable -and $_.MainWindowTitle -eq 'Project library' } |
        Select-Object -First 1
} until ($window -or (Get-Date) -gt $deadline)
if (!$window) { throw 'Updated app did not reopen with the saved language' }
$null = $window.Handle
Start-Sleep -Seconds 2
$window.Refresh()
if ($window.HasExited -or !$window.Responding) { throw 'Updated window stopped responding' }
if (!$window.CloseMainWindow() -or !$window.WaitForExit(10000) -or $window.ExitCode -ne 0) {
    throw 'Updated app did not close cleanly'
}
$settings = Get-Content -Raw (Join-Path $env:APPDATA 'VidBricks/settings.json') | ConvertFrom-Json
if (!$settings.autoUpdate -or $settings.recent -notcontains $Project) { throw 'Lost update settings or recent project' }
