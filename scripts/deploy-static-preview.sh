#!/usr/bin/env bash

set -euo pipefail

required_settings=(
  WEB_DEPLOY_HOST
  WEB_DEPLOY_USER
  WEB_DEPLOY_SSH_KEY
  WEB_DEPLOY_KNOWN_HOSTS
  WEB_DEPLOY_PATH
)

for setting in "${required_settings[@]}"; do
  if [[ -z "${!setting:-}" ]]; then
    echo "missing required deployment setting: ${setting}" >&2
    exit 1
  fi
done

if [[ ! "$WEB_DEPLOY_HOST" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo 'WEB_DEPLOY_HOST contains unsupported characters' >&2
  exit 1
fi

if [[ ! "$WEB_DEPLOY_USER" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo 'WEB_DEPLOY_USER contains unsupported characters' >&2
  exit 1
fi

if [[ ! "$WEB_DEPLOY_PATH" =~ ^/[A-Za-z0-9._/-]*$ || "$WEB_DEPLOY_PATH" == / || "$WEB_DEPLOY_PATH" == *'..'* ]]; then
  echo 'WEB_DEPLOY_PATH must be an absolute path without parent traversal' >&2
  exit 1
fi

if [[ ! -d dist || ! -f dist/index.html ]]; then
  echo 'dist/ must contain the verified production web bundle' >&2
  exit 1
fi

workspace=$(mktemp -d)
trap 'rm -rf "$workspace"' EXIT

ssh_dir="$workspace/ssh"
mkdir -p "$ssh_dir"
chmod 700 "$ssh_dir"
printf '%s\n' "$WEB_DEPLOY_SSH_KEY" > "$ssh_dir/id_ed25519"
printf '%s\n' "$WEB_DEPLOY_KNOWN_HOSTS" > "$ssh_dir/known_hosts"
chmod 600 "$ssh_dir/id_ed25519" "$ssh_dir/known_hosts"

archive="$workspace/vocal-drill-web.tar.gz"
tar -C dist -czf "$archive" .

remote="${WEB_DEPLOY_USER}@${WEB_DEPLOY_HOST}"
remote_archive=".vocal-drill-upload-${RANDOM}-${RANDOM}.tar.gz"
ssh_options=(
  -i "$ssh_dir/id_ed25519"
  -o UserKnownHostsFile="$ssh_dir/known_hosts"
  -o StrictHostKeyChecking=yes
)

ssh "${ssh_options[@]}" "$remote" "mkdir -p '$WEB_DEPLOY_PATH'"
scp "${ssh_options[@]}" "$archive" "${remote}:${WEB_DEPLOY_PATH}/${remote_archive}"
ssh "${ssh_options[@]}" "$remote" "tar -xzf '$WEB_DEPLOY_PATH/$remote_archive' -C '$WEB_DEPLOY_PATH' && rm -f '$WEB_DEPLOY_PATH/$remote_archive'"
