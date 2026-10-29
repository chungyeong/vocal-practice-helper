#!/usr/bin/env bash

set -euo pipefail

script_directory=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repository_root=$(cd "$script_directory/.." && pwd)
cd "$repository_root"

"$repository_root/scripts/verify-rollback-lock-release.sh"

commit_sha=$(git rev-parse HEAD)
if [[ ! "$commit_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo 'current commit must be a full lowercase Git SHA' >&2
  exit 1
fi

verify_port=${VOCAL_DRILL_VERIFY_PORT:-}
if [[ -z "$verify_port" ]]; then
  verify_port=$(
    node -e "
      const net = require('node:net');
      const server = net.createServer();
      server.listen(0, '127.0.0.1', () => {
        console.log(server.address().port);
        server.close();
      });
    "
  )
fi
if [[ ! "$verify_port" =~ ^[0-9]{1,5}$ ]] \
  || (( 10#$verify_port < 1 || 10#$verify_port > 65535 )); then
  echo 'VOCAL_DRILL_VERIFY_PORT must be between 1 and 65535' >&2
  exit 1
fi

COMPOSE_PROJECT_NAME="vocal-drill-verify-$$-${RANDOM}"
VOCAL_DRILL_IMAGE="vocal-drill:${commit_sha}"
export COMPOSE_PROJECT_NAME VOCAL_DRILL_IMAGE

environment_file=''
cleanup() {
  if [[ -n "$environment_file" ]]; then
    docker compose \
      --env-file "$environment_file" \
      -f docker-compose.yml \
      down --volumes --remove-orphans > /dev/null 2>&1 || true
    rm -f "$environment_file"
  fi
}
trap cleanup EXIT

umask 077
environment_file=$(mktemp /tmp/vocal-drill-verification-env.XXXXXX)
printf 'VOCAL_DRILL_BIND_ADDRESS=127.0.0.1\nVOCAL_DRILL_PORT=%s\n' \
  "$verify_port" > "$environment_file"
chmod 600 "$environment_file"

docker build \
  --build-arg "VCS_REF=$commit_sha" \
  -t "$VOCAL_DRILL_IMAGE" \
  .
built_image_revision=$(
  docker image inspect \
    --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' \
    "$VOCAL_DRILL_IMAGE" 2>/dev/null || true
)
if [[ "$built_image_revision" != "$commit_sha" ]]; then
  echo 'built image OCI revision does not match the current Git SHA' >&2
  exit 1
fi
docker compose \
  --env-file "$environment_file" \
  -f docker-compose.yml \
  config --quiet
docker compose \
  --env-file "$environment_file" \
  -f docker-compose.yml \
  up -d --force-recreate --remove-orphans vocal-drill

container_id=$(
  docker compose \
    --env-file "$environment_file" \
    -f docker-compose.yml \
    ps -q vocal-drill
)
if [[ -z "$container_id" ]]; then
  echo 'verification Compose project returned no container id' >&2
  exit 1
fi

healthy=0
for ((attempt = 1; attempt <= 30; attempt += 1)); do
  health_status=$(
    docker inspect --format '{{.State.Health.Status}}' "$container_id" 2>/dev/null \
      || true
  )
  if [[ "$health_status" == 'healthy' ]]; then
    healthy=1
    break
  fi
  if [[ "$health_status" == 'unhealthy' ]]; then
    echo 'verification container became unhealthy' >&2
    exit 1
  fi
  sleep 2
done
if (( healthy != 1 )); then
  echo 'verification container health check timed out' >&2
  exit 1
fi

base_url="http://127.0.0.1:${verify_port}"
curl_options=(--fail --silent --show-error --max-time 10)
for path in \
  '/healthz' \
  '/' \
  '/pitch-frame-capture.worklet.js' \
  '/assets/pitch-detector.worker.js' \
  '/manifest.webmanifest'; do
  curl "${curl_options[@]}" "${base_url}${path}" > /dev/null
done

index_html=$(curl "${curl_options[@]}" "${base_url}/")
hashed_asset=$(
  printf '%s' "$index_html" \
    | grep -Eo '/assets/[^" ]+-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+' \
    | head -n 1 \
    || true
)
if [[ -z "$hashed_asset" ]]; then
  echo 'production index did not reference a content-hashed asset' >&2
  exit 1
fi

stable_cache_paths=(
  '/'
  '/pitch-frame-capture.worklet.js'
  '/assets/pitch-detector.worker.js'
)
for stable_path in "${stable_cache_paths[@]}"; do
  stable_headers=$(
    curl --fail --silent --show-error --head --max-time 10 \
      "${base_url}${stable_path}"
  )
  if ! grep -iq '^Cache-Control: no-cache' <<< "$stable_headers"; then
    echo 'stable shell, Worker, and Worklet must use no-cache response headers' >&2
    exit 1
  fi
done

hashed_headers=$(
  curl --fail --silent --show-error --head --max-time 10 \
    "${base_url}${hashed_asset}"
)
if ! grep -iq 'max-age=31536000' <<< "$hashed_headers" \
  || ! grep -iq 'immutable' <<< "$hashed_headers"; then
  echo 'content-hashed assets must use immutable response headers' >&2
  exit 1
fi

for missing_path in \
  '/assets/missing.js' \
  '/audio/piano/missing.mp3' \
  '/fonts/missing.woff2'; do
  status=$(
    curl --silent --show-error --output /dev/null --max-time 10 \
      --write-out '%{http_code}' "${base_url}${missing_path}"
  )
  if [[ "$status" != '404' ]]; then
    echo 'missing static assets must return HTTP 404' >&2
    exit 1
  fi
done

privacy_page=$(curl "${curl_options[@]}" "${base_url}/privacy/")
if ! grep -qF 'id="privacy-en"' <<< "$privacy_page"; then
  echo 'the privacy policy page must be served at /privacy/, not the app shell' >&2
  exit 1
fi
privacy_stylesheet_status=$(
  curl --silent --show-error --output /dev/null --max-time 10 \
    --write-out '%{http_code}' "${base_url}/privacy/privacy.css"
)
if [[ "$privacy_stylesheet_status" != '200' ]]; then
  echo "the privacy policy stylesheet must answer HTTP 200, got ${privacy_stylesheet_status}" >&2
  exit 1
fi
privacy_headers=$(
  curl --fail --silent --show-error --head --max-time 10 \
    "${base_url}/privacy/" | tr -d '\r'
)
if [[ "$(head -n 1 <<< "$privacy_headers")" != 'HTTP/1.1 200 OK' ]]; then
  echo 'the privacy policy page must answer HTTP 200' >&2
  exit 1
fi
production_csp=$(
  sed -n "s/^const PRODUCTION_CSP = \"\(.*\)\";$/\1/p" vite.config.ts
)
if [[ -z "$production_csp" ]]; then
  echo 'vite.config.ts must define PRODUCTION_CSP' >&2
  exit 1
fi
# Each header must appear exactly once with exactly this value.
expect_privacy_header() {
  local name=$1 expected=$2 lines
  lines=$(grep -i -- "^${name}:" <<< "$privacy_headers" || true)
  if [[ -z "$lines" || "$lines" == *$'\n'* || "${lines#*: }" != "$expected" ]]; then
    echo "the privacy policy page must send exactly '${name}: ${expected}', got '${lines}'" >&2
    exit 1
  fi
}
expect_privacy_header 'Content-Security-Policy' "${production_csp}; frame-ancestors 'none'"
expect_privacy_header 'X-Content-Type-Options' 'nosniff'
expect_privacy_header 'X-Frame-Options' 'DENY'
expect_privacy_header 'Referrer-Policy' 'no-referrer'
expect_privacy_header 'Permissions-Policy' 'camera=(self), microphone=(self), geolocation=()'
expect_privacy_header 'Cache-Control' 'no-cache, no-store, must-revalidate'
privacy_redirect=$(
  curl --silent --show-error --output /dev/null --max-time 10 \
    --write-out '%{http_code} %{redirect_url}' "${base_url}/privacy"
)
if [[ ! "$privacy_redirect" =~ ^30[1278]\ "${base_url}/privacy/"$ ]]; then
  echo "/privacy must redirect to ${base_url}/privacy/, got '${privacy_redirect}'" >&2
  exit 1
fi

runtime_user=$(docker inspect --format '{{.Config.User}}' "$container_id")
if [[ -z "$runtime_user" || "$runtime_user" == '0' || "$runtime_user" == 'root' ]]; then
  echo 'verification container must run as a non-root user' >&2
  exit 1
fi

read_only_root=$(
  docker inspect --format '{{.HostConfig.ReadonlyRootfs}}' "$container_id"
)
if [[ "$read_only_root" != 'true' ]]; then
  echo 'verification container root filesystem must be read-only' >&2
  exit 1
fi

echo 'Docker production verification passed'
