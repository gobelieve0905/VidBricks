#!/usr/bin/env bash
# Two independent groups on the same ARM64 runner. Keep the renderer benchmark
# and the packaged UI checks outside this window to avoid measurement noise.
set -euo pipefail
checks=$(mktemp -d "$RUNNER_TEMP/mac-checks.XXXXXX")
trap 'rm -rf "$checks"' EXIT
run_group() {
  local name=$1
  mkdir "$checks/$name"
  export TMPDIR="$checks/$name" TMP="$checks/$name" TEMP="$checks/$name"
  export VIDBRICKS_HOME="$checks/$name/state" VIDBRICKS_SYSTEM_PI=off
  local start=$SECONDS
  if [[ "$name" == unit ]]; then
    npm test
    npm --prefix runtime test
  else
    node runtime/test/verify-hotfix.mjs
    node scripts/verify-creative-freedom.mjs --integration
    node runtime/test/verify-workflow.mjs
    node runtime/test/verify-fit.mjs
    node runtime/test/verify-recovery.mjs "$TMPDIR"
    node scripts/template-lock.mjs --check
    node scripts/catalog.mjs --check
  fi
  echo "$name 通过，用时 $((SECONDS-start)) 秒" >> "$GITHUB_STEP_SUMMARY"
}
run_group unit &
unit=$!
run_group integration &
integration=$!
status=0
wait "$unit" || status=1
wait "$integration" || status=1
exit "$status"
