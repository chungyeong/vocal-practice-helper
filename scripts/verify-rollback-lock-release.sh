#!/usr/bin/env bash

set -euo pipefail

ROLLBACK_VERIFY_IMAGE='node:26-bookworm-slim@sha256:bc0a2afd3b74ce12222fc8bab99271e66257f021078f5f4a5d687a77d280c1d9'
readonly ROLLBACK_VERIFY_IMAGE

fail() {
  echo "rollback lock verification failed: $*" >&2
  exit 1
}

extract_rollback_critical_block() {
  awk '
    /^## Rollback$/ {
      in_rollback = 1
      next
    }
    in_rollback && /^## / {
      exit
    }
    in_rollback && /^```bash$/ {
      in_block = 1
      block = ""
      next
    }
    in_block && /^```$/ {
      if (block ~ /flock -w 300 9/) {
        printf "%s", block
        found += 1
      }
      in_block = 0
      next
    }
    in_block {
      block = block $0 ORS
    }
    END {
      if (found != 1) {
        exit 64
      }
    }
  ' /workspace/docs/DEPLOYMENT.md
}

assert_lock_released() {
  local scenario=$1

  if ! flock -n /tmp/vocal-drill-production-deploy.lock -c true; then
    fail "$scenario left the production deployment lock held"
  fi
}

run_case() {
  local scenario=$1
  local expected_status=$2
  local expected_output=$3
  shift 3

  local output="/tmp/rollback-verifier/${scenario}.output"
  set +e
  env \
    PATH="/tmp/rollback-verifier/bin:$PATH" \
    FAKE_LOG="/tmp/rollback-verifier/${scenario}.log" \
    FAKE_IMAGE_REVISION="$PRIOR_COMMIT_SHA" \
    "$@" \
    bash "$ROLLBACK_FIXTURE" > "$output" 2>&1
  local status=$?
  set -e

  if [[ "$status" -ne "$expected_status" ]]; then
    sed -n '1,120p' "$output" >&2
    fail "$scenario exited $status, expected $expected_status"
  fi
  if [[ -n "$expected_output" ]] \
    && ! grep -Fq "$expected_output" "$output"; then
    sed -n '1,120p' "$output" >&2
    fail "$scenario did not report its injected failure"
  fi

  assert_lock_released "$scenario"
}

run_sigterm_case() {
  local scenario='SIGTERM'
  local marker='/tmp/rollback-verifier/sigterm.marker'
  local output='/tmp/rollback-verifier/SIGTERM.output'
  rm -f "$marker"

  env \
    PATH="/tmp/rollback-verifier/bin:$PATH" \
    FAKE_LOG='/tmp/rollback-verifier/SIGTERM.log' \
    FAKE_IMAGE_REVISION="$PRIOR_COMMIT_SHA" \
    FAKE_SIGNAL_MARKER="$marker" \
    FAKE_CURL_BLOCK_PATH='/pitch-frame-capture.worklet.js' \
    setsid bash "$ROLLBACK_FIXTURE" > "$output" 2>&1 &
  local child_pid=$!
  local deadline=$((SECONDS + 5))

  while [[ ! -e "$marker" ]]; do
    if ! kill -0 "$child_pid" 2>/dev/null; then
      set +e
      wait "$child_pid"
      local early_status=$?
      set -e
      sed -n '1,120p' "$output" >&2
      fail "$scenario exited $early_status before its marker"
    fi
    if (( SECONDS >= deadline )); then
      kill -KILL -- "-$child_pid" 2>/dev/null || true
      wait "$child_pid" 2>/dev/null || true
      fail "$scenario marker was not created"
    fi
    sleep 0.02
  done

  if flock -n /tmp/vocal-drill-production-deploy.lock -c true; then
    kill -KILL -- "-$child_pid" 2>/dev/null || true
    wait "$child_pid" 2>/dev/null || true
    fail "$scenario fixture did not hold the lock before termination"
  fi

  kill -TERM -- "-$child_pid"
  set +e
  wait "$child_pid"
  local status=$?
  set -e

  if [[ "$status" -ne 143 ]]; then
    sed -n '1,120p' "$output" >&2
    fail "$scenario exited $status, expected 143"
  fi
  if ! grep -Fq 'SIGTERM marker ready' "$output"; then
    fail "$scenario did not reach the synchronized blocking command"
  fi

  assert_lock_released "$scenario"
}

verify_inside_container() {
  cd /workspace

  command -v flock > /dev/null \
    || fail 'the pinned Linux verifier image does not provide real flock'
  command -v setsid > /dev/null \
    || fail 'the pinned Linux verifier image does not provide setsid'

  local rollback_block
  rollback_block=$(extract_rollback_critical_block) \
    || fail 'could not extract exactly one Rollback block with flock -w 300 9'

  local placeholders
  placeholders=$(
    grep -Eo '<[A-Z][A-Z0-9_]*>' <<< "$rollback_block" \
      | sort -u \
      || true
  )
  while IFS= read -r placeholder; do
    [[ -z "$placeholder" ]] && continue
    case "$placeholder" in
      '<PRIOR_COMMIT_SHA>'|'<VOCAL_DRILL_REPOSITORY_ROOT>')
        ;;
      *)
        fail "Rollback critical block contains unsupported placeholder: $placeholder"
        ;;
    esac
  done <<< "$placeholders"
  grep -Fxq '<PRIOR_COMMIT_SHA>' <<< "$placeholders" \
    || fail 'Rollback critical block no longer selects a prior commit SHA'

  PRIOR_COMMIT_SHA='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  readonly PRIOR_COMMIT_SHA
  ROLLBACK_FIXTURE='/tmp/rollback-verifier/rollback-critical.sh'
  readonly ROLLBACK_FIXTURE

  mkdir -p /tmp/rollback-verifier/bin
  sed \
    -e "s#<PRIOR_COMMIT_SHA>#$PRIOR_COMMIT_SHA#g" \
    -e 's#<VOCAL_DRILL_REPOSITORY_ROOT>#/workspace#g' \
    <<< "$rollback_block" > "$ROLLBACK_FIXTURE"
  if grep -Eq '<[^>]+>' "$ROLLBACK_FIXTURE"; then
    fail 'Rollback fixture retained an undocumented placeholder'
  fi

  cat > /tmp/rollback-verifier/bin/docker <<'FAKE_DOCKER'
#!/usr/bin/env bash
set -euo pipefail

{
  printf 'docker'
  printf '|%q' "$@"
  printf '\n'
} >> "$FAKE_LOG"

if [[ "${1-}" == 'image' && "${2-}" == 'inspect' ]]; then
  printf '%s\n' "$FAKE_IMAGE_REVISION"
  exit 0
fi

joined=" $* "
if [[ "$joined" == *' compose -f docker-compose.yml up -d --force-recreate --remove-orphans vocal-drill '* ]]; then
  if [[ "${FAKE_COMPOSE_FAILURE-0}" == '1' ]]; then
    echo 'injected compose failure' >&2
    exit 42
  fi
  exit 0
fi
if [[ "$joined" == *' compose -f docker-compose.yml ps '* ]]; then
  exit 0
fi

echo "unexpected fake docker invocation: $*" >&2
exit 64
FAKE_DOCKER

  cat > /tmp/rollback-verifier/bin/curl <<'FAKE_CURL'
#!/usr/bin/env bash
set -euo pipefail

url=${!#}
printf 'curl|%s\n' "$url" >> "$FAKE_LOG"

if [[ -n "${FAKE_CURL_BLOCK_PATH-}" && "$url" == *"$FAKE_CURL_BLOCK_PATH"* ]]; then
  echo 'SIGTERM marker ready' >&2
  : > "$FAKE_SIGNAL_MARKER"
  while :; do
    sleep 1
  done
fi
if [[ -n "${FAKE_CURL_FAILURE_PATH-}" && "$url" == *"$FAKE_CURL_FAILURE_PATH"* ]]; then
  echo 'injected curl/canary failure' >&2
  exit 22
fi

exit 0
FAKE_CURL

  chmod 755 \
    /tmp/rollback-verifier/bin/docker \
    /tmp/rollback-verifier/bin/curl

  run_case success 0 ''
  run_case image-failure 1 'rollback image OCI revision mismatch' \
    FAKE_IMAGE_REVISION='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  run_case compose-failure 42 'injected compose failure' \
    FAKE_COMPOSE_FAILURE=1
  run_case curl-failure 22 'injected curl/canary failure' \
    FAKE_CURL_FAILURE_PATH='/pitch-frame-capture.worklet.js'
  run_sigterm_case

  echo 'Rollback lock release verification passed'
}

if [[ "${1-}" == '--inside-container' ]]; then
  verify_inside_container
  exit 0
fi
if [[ "$#" -ne 0 ]]; then
  fail "unknown argument: $1"
fi

script_directory=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repository_root=$(cd "$script_directory/.." && pwd)

docker run --rm --read-only --network none \
  --tmpfs /tmp:rw,exec,nosuid,nodev,size=64m \
  --volume "$repository_root:/workspace:ro" \
  "$ROLLBACK_VERIFY_IMAGE" \
  bash /workspace/scripts/verify-rollback-lock-release.sh --inside-container
