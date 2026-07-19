#!/usr/bin/env bash

set -euo pipefail

required_settings=(
  STAGING_DEPLOY_HOST
  STAGING_DEPLOY_USER
  STAGING_DEPLOY_SSH_KEY
  STAGING_DEPLOY_KNOWN_HOSTS
  EXPECTED_COMMIT_SHA
  VOCAL_DRILL_IMAGE
)

for setting in "${required_settings[@]}"; do
  if [[ -z "${!setting:-}" ]]; then
    echo "missing required deployment setting: ${setting}" >&2
    exit 1
  fi
done

staging_deploy_path='/apps/vocal-drill/repo'

if [[ ! "$STAGING_DEPLOY_HOST" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo 'STAGING_DEPLOY_HOST contains unsupported characters' >&2
  exit 1
fi

if [[ ! "$STAGING_DEPLOY_USER" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo 'STAGING_DEPLOY_USER contains unsupported characters' >&2
  exit 1
fi

if [[ ! "$EXPECTED_COMMIT_SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo 'EXPECTED_COMMIT_SHA must be 40 lowercase hexadecimal characters' >&2
  exit 1
fi

workspace=$(mktemp -d)
trap 'rm -rf "$workspace"' EXIT

ssh_dir="$workspace/ssh"
mkdir -p "$ssh_dir"
chmod 700 "$ssh_dir"
printf '%s\n' "$STAGING_DEPLOY_SSH_KEY" > "$ssh_dir/id_ed25519"
printf '%s\n' "$STAGING_DEPLOY_KNOWN_HOSTS" > "$ssh_dir/known_hosts"
chmod 600 "$ssh_dir/id_ed25519" "$ssh_dir/known_hosts"

# The remote session travels over stdin so no secret value ever appears in an
# argv on either side of the SSH connection. Every interpolated value is
# rendered with printf %q so the host shell parses it as inert data.
remote_script="$workspace/deploy-staging.sh"
{
  printf 'set -euo pipefail\n'
  printf 'cd %q\n' "$staging_deploy_path"
  printf 'git fetch origin\n'
  printf 'git checkout --detach %q\n' "$EXPECTED_COMMIT_SHA"
  printf 'export EXPECTED_COMMIT_SHA=%q\n' "$EXPECTED_COMMIT_SHA"
  printf 'export VOCAL_DRILL_IMAGE=%q\n' "$VOCAL_DRILL_IMAGE"
  printf 'exec scripts/deploy-docker-production.sh\n'
} > "$remote_script"
chmod 600 "$remote_script"

remote="${STAGING_DEPLOY_USER}@${STAGING_DEPLOY_HOST}"
ssh_options=(
  -i "$ssh_dir/id_ed25519"
  -o UserKnownHostsFile="$ssh_dir/known_hosts"
  -o StrictHostKeyChecking=yes
  -o BatchMode=yes
)

ssh "${ssh_options[@]}" "$remote" 'bash -s' < "$remote_script"
