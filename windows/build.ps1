$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    $version = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
    $destination = if ($env:VIDBRICKS_OUTPUT) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($env:VIDBRICKS_OUTPUT) } else { Join-Path $PWD 'releases' }
    $app = Join-Path $destination "VidBricks-$version-win-x64"
    $setup = "$app-Setup.exe"
    if (Test-Path -LiteralPath $setup) { throw 'Choose a new VIDBRICKS_OUTPUT directory.' }

    # Use a fixed compiler for release builds. The CI copy lives only under
    # the runner's temporary directory, never in the product distribution.
    $compiler = $env:VIDBRICKS_ISCC
    if (!$compiler -and $env:GITHUB_ACTIONS -eq 'true') {
        $tools = Join-Path $env:RUNNER_TEMP 'Inno-6.7.4'
        $file = Join-Path $env:RUNNER_TEMP 'innosetup-6.7.4.exe'
        Invoke-WebRequest -Uri 'https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-6.7.4.exe' -OutFile $file
        if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne 'a549929319f9120716677c685535ca4671e4b937b5fdc87e2585f32d8eb30e8c') {
            throw 'Inno Setup download checksum mismatch.'
        }
        $install = Start-Process -FilePath $file -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-','/NOICONS','/CURRENTUSER',('/DIR="' + $tools + '"') -Wait -PassThru
        if ($install.ExitCode -ne 0) { throw "Inno Setup installation failed: $($install.ExitCode)" }
        $compiler = Join-Path $tools 'ISCC.exe'
    }
    if (!$compiler) {
        $iscc = Get-Command ISCC.exe -ErrorAction SilentlyContinue
        $compiler = if ($iscc) { $iscc.Source } else { 'C:\Program Files (x86)\Inno Setup 6\ISCC.exe' }
    }
    if (!(Test-Path -LiteralPath $compiler) -or (Get-FileHash -LiteralPath $compiler -Algorithm SHA256).Hash -ne 'f02fa0e5f237b47d7ed1edae9b991866ec94fe02af61eb6a73e94f92fe8e0604') {
        throw 'Set VIDBRICKS_ISCC to the reviewed Inno Setup 6.7.4 ISCC.exe.'
    }
    & node.exe scripts/desktop/build-windows.mjs
    if ($LASTEXITCODE -ne 0) { throw "Windows folder build failed: $LASTEXITCODE" }
    $displayVersion = if ($env:VIDBRICKS_TEST_TAG) { "$version-$env:VIDBRICKS_TEST_TAG" } else { $version }
    & $compiler "/DVERSION=$version" "/DDISPLAY_VERSION=$displayVersion" "/DSOURCE=$app" "/DOUTPUT=$destination" (Join-Path $PSScriptRoot 'installer.iss')
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $setup)) { throw "Windows installer build failed: $LASTEXITCODE" }
    Get-FileHash -LiteralPath $setup,"$app-Portable.zip" -Algorithm SHA256
} finally {
    Pop-Location
}
