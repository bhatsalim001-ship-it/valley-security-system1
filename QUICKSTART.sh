#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
npm ci
npm run build
if [[ ! -f .env && ! -f db.json && -z "${DATABASE_URL:-}" && "${NODE_ENV:-}" != production ]]; then
  npm run init:local
fi
npm start
