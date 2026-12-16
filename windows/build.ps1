$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$version=(Get-Content package.json -Raw | ConvertFrom-Json).version
$out=Join-Path $PWD "releases\Studio-$version-win-x64"
if(Test-Path $out){throw 'Choose a fresh output directory'}
function Check {if($LASTEXITCODE -ne 0){throw "Build step failed: $LASTEXITCODE"}}
New-Item -ItemType Directory -Force "$out\agent","$out\runtime" | Out-Null
npm.cmd pack --silent --pack-destination releases
Check
Copy-Item "releases\remotion-studio-agent-$version.tgz" "$out\agent.tgz"
tar -xf "$out\agent.tgz" -C "$out\agent" --strip-components=1
Check
Copy-Item package-lock.json "$out\agent"
Copy-Item (Get-Command node.exe).Source "$out\runtime\node.exe"
Copy-Item (Join-Path (Split-Path (Get-Command npm.cmd).Source -Parent) 'node_modules\npm') "$out\npm" -Recurse
Copy-Item macos\workspace.mjs,windows\studio-agent.cmd,windows\Studio.ico,windows\Studio.vbs,assets\remotion-studio-agent-icon.svg $out
Copy-Item windows\Studio.cmd,windows\Studio.ps1 $out
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
function Build-Library([string]$target, [string[]]$options) {
  & $csc /nologo /codepage:65001 /langversion:5 /optimize+ /platform:x64 "/out:$target" `
    /win32icon:windows\Studio.ico /win32manifest:windows\Studio.manifest `
    /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /reference:System.Net.Http.dll `
    @options windows\Studio.cs windows\Theme.cs windows\Workspace.cs windows\Dialogs.cs windows\Updates.cs
  Check
}
Build-Library "$out\Studio.exe" @('/target:winexe')
if ($env:GITHUB_ACTIONS -eq 'true') {
  $smoke=Join-Path $env:RUNNER_TEMP 'LibrarySmoke.exe'
  Build-Library $smoke @('/target:exe','/main:LibrarySmoke','test\windows-library.cs')
  & $smoke $env:RUNNER_TEMP
  Check
}
npm.cmd ci --prefix "$out\agent" --ignore-scripts --omit=dev --no-audit --no-fund
Check
node "$out\agent\bin.mjs" init "$out\standard" --package "$out\agent.tgz"
Check
npm.cmd ci --prefix "$out\standard" --ignore-scripts --no-audit --no-fund
Check
if(!(Test-Path "$out\standard\node_modules\@remotion\compositor-win32-x64-msvc")){throw 'Missing Windows Remotion compositor'}
$portable=Join-Path $PWD "releases\Studio-$version-win-x64-Portable.zip"
Compress-Archive -Path "$out\*" -DestinationPath $portable
$installer=Join-Path $PWD "releases\Studio-$version-win-x64-Setup.exe"
$iss=Join-Path $PWD 'windows\installer.iss'
(Get-Content $iss -Raw -Encoding UTF8).Replace('@VERSION@',$version).Replace('@SOURCE@',$out).Replace('@OUTPUT@',(Join-Path $PWD 'releases')) | Set-Content (Join-Path $PWD 'releases\installer.iss') -Encoding UTF8
if(!(Get-Command ISCC.exe -ErrorAction SilentlyContinue)) {choco install innosetup --yes --no-progress}
$iscc=Get-Command ISCC.exe -ErrorAction SilentlyContinue
if(!$iscc){$isccPath='C:\Program Files (x86)\Inno Setup 6\ISCC.exe'}else{$isccPath=$iscc.Source}
if(!(Test-Path $isccPath)){throw 'Inno Setup compiler was not found'}
& $isccPath "/DVERSION=$version" "/DSOURCE=$out" "/DOUTPUT=$(Join-Path $PWD 'releases')" $iss
Check
