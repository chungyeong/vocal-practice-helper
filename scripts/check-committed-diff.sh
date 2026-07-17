#!/usr/bin/env bash

set -euo pipefail

base="${1:-${EVENT_BASE_SHA:-${EVENT_BEFORE:-}}}"
head="${2:-${EVENT_HEAD_SHA:-HEAD}}"

if [[ -z "$base" || "$base" =~ ^0+$ ]] || ! git cat-file -e "${base}^{commit}" 2>/dev/null; then
  if git cat-file -e "${head}^{commit}" 2>/dev/null && git cat-file -e "${head}^" 2>/dev/null; then
    base="${head}^"
  else
    base=$(git hash-object -t tree /dev/null)
  fi
fi

git diff --check "$base..$head"
