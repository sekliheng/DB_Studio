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
if [[ "${SKIP_DESKTOP:-}" != "1" ]]; then
  # Bundles the Electron app and launches it (needs the Docker PostgreSQL too)
  SKIP_WORKSPACE_BUILD=1 pnpm test:desktop
fi
echo "CI OK"
