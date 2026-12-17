#!/usr/bin/env bash
# Runs ON YOUR COMPUTER, in the repository: copies the code as it is here to the server and starts the app there.
#   first time:  deploy/shared-server/push.sh ubuntu@203.0.113.7 --domain soggiorno.example.org
#   updates:     deploy/shared-server/push.sh ubuntu@203.0.113.7
# What is copied is the working folder, committed or not; data, uploads, .env and node_modules never leave this
# computer, and nothing on the server outside ~/soggiorno is touched.
set -euo pipefail
target="${1:?name the server, e.g. ubuntu@203.0.113.7}"; shift
root="$(cd "$(dirname "$0")/../.." && pwd)"
rsync -az --delete --exclude='.DS_Store' \
  --include='/package.json' --include='/package-lock.json' --include='/Dockerfile' \
  --include='/src/***' --include='/public/***' --include='/recipes/***' --include='/bin/***' --include='/deploy/***' \
  --exclude='*' "$root/" "$target:soggiorno/"
args=""; for a in "$@"; do args="$args $(printf '%q' "$a")"; done
ssh "$target" "bash soggiorno/deploy/shared-server/up.sh$args"
