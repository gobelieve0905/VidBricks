$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$version=(Get-Content package.json -Raw | ConvertFrom-Json).version
$out=Join-Path $PWD "releases\Studio-$version-win-x64"
if(Test-Path $out){throw 'Choose a fresh output directory'}
function Check {if($LASTEXITCODE -ne 0){throw "Build step failed: $LASTEXITCODE"}}
New-Item -ItemType Directory -Force "$out\agent","$out\runtime" | Out-Null
New-Item -ItemType Directory -Force releases | Out-Null
npm.cmd pack --silent --pack-destination releases
Check
Copy-Item "releases\remotion-studio-agent-$version.tgz" "$out\agent.tgz"
tar -xf "$out\agent.tgz" -C "$out\agent" --strip-components=1
Check
Copy-Item package-lock.json "$out\agent"
Copy-Item (Get-Command node.exe).Source "$out\runtime\node.exe"
Copy-Item (Join-Path (Split-Path (Get-Command npm.cmd).Source -Parent) 'node_modules\npm') "$out\npm" -Recurse
Copy-Item macos\workspace.mjs,windows\studio-agent.cmd,windows\Studio.ico,assets\remotion-studio-agent-icon.svg $out
Get-Content windows\Studio.ps1 -Raw -Encoding UTF8 | Set-Content "$out\Studio.ps1" -Encoding UTF8
'@powershell.exe -NoProfile -STA -File "%~dp0Studio.ps1"' | Set-Content "$out\Studio.cmd" -Encoding ASCII
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path $out 'Studio Agent.lnk'))
$shortcut.TargetPath = Join-Path $out 'Studio.cmd'
$shortcut.WorkingDirectory = $out
$shortcut.IconLocation = Join-Path $out 'Studio.ico'
$shortcut.Description = 'Remotion Studio Agent'
$shortcut.Save()
npm.cmd ci --prefix "$out\agent" --ignore-scripts --omit=dev --no-audit --no-fund
Check
node "$out\agent\bin.mjs" init "$out\standard" --package "$out\agent.tgz"
Check
npm.cmd ci --prefix "$out\standard" --ignore-scripts --no-audit --no-fund
Check
if(!(Test-Path "$out\standard\node_modules\@remotion\compositor-win32-x64-msvc")){throw 'Missing Windows Remotion compositor'}
tar -a -cf "$out.zip" -C $out .
Check
