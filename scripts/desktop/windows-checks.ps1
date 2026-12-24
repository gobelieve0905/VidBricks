param([ValidateSet('unit','integration','all')][string]$Phase='all')
$ErrorActionPreference = 'Stop'
if ($Phase -ne 'integration') {
    node --test --test-concurrency=2 'test/*.test.mjs'
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    npm.cmd --prefix runtime run typecheck
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    Push-Location runtime
    try {
      node --test --test-concurrency=2 'test/*.test.mjs'
      if ($LASTEXITCODE) { exit $LASTEXITCODE }
    } finally { Pop-Location }
}
if ($Phase -ne 'unit') {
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
