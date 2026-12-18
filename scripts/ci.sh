#!/usr/bin/env bash
# Full local CI: the same gates as the "definition of done".
set -euo pipefail
cd "$(dirname "$0")/.."
pnpm install --frozen-lockfile
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
if [[ "${SKIP_INTEGRATION:-}" != "1" ]]; then
  # Needs the Docker test databases: pnpm db:up
  pnpm test:integration
fi
if [[ "${SKIP_E2E:-}" != "1" ]]; then
  pnpm test:e2e
fi
echo "CI OK"
