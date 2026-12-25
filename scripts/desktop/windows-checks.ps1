param([ValidateSet('unit','runtime-1','runtime-2','runtime-3','integration','all')][string]$Phase='all')
$ErrorActionPreference = 'Stop'
# Use the verified encoder from prepare for fixtures invoking ffmpeg by name.
$encoder = node --input-type=module -e 'import {windowsEncoder} from "./scripts/render/prepare.mjs"; console.log(windowsEncoder().executable)'
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$env:PATH = (Split-Path -Parent $encoder) + ';' + $env:PATH
if ($Phase -in 'unit','all') {
    node --test --test-concurrency=2 'test/*.test.mjs'
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    npm.cmd --prefix runtime run typecheck
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
}
if ($Phase -eq 'all' -or $Phase -like 'runtime-*') {
    # Keep one browser-heavy test file active per host. The preview runs the
    # same complete suite locally without sharding.
    $options = @('--test','--test-concurrency=1')
    if ($Phase -ne 'all') { $options += '--test-shard=' + $Phase.Split('-')[1] + '/3' }
    Push-Location runtime
    try {
      node @options 'test/*.test.mjs'
      if ($LASTEXITCODE) { exit $LASTEXITCODE }
    } finally { Pop-Location }
}
if ($Phase -in 'integration','all') {
    node scripts/verify-creative-freedom.mjs --integration
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    node runtime/test/verify-workflow.mjs
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    node runtime/test/verify-hotfix.mjs
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    node runtime/test/verify-fit.mjs
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    node runtime/test/verify-recovery.mjs $env:RUNNER_TEMP
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    node scripts/template-lock.mjs --check
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    node scripts/catalog.mjs --check
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
}
