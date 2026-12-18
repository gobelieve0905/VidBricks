# Compatibility entry point for existing shortcuts. New installations start VidBricks.exe directly.
param([string]$InspectProject)
$ErrorActionPreference = 'Stop'
if ($InspectProject) {
  & "$PSScriptRoot\runtime\node.exe" "$PSScriptRoot\workspace.mjs" inspect $InspectProject
  exit $LASTEXITCODE
}
Start-Process -FilePath "$PSScriptRoot\VidBricks.exe"
