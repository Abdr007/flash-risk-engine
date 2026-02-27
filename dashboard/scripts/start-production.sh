#!/bin/bash
# =============================================================================
# Production Server Start Script
# =============================================================================
# Builds and starts the Flash Risk Engine dashboard in production mode.
#
# Usage:
#   ./scripts/start-production.sh
#
# Prerequisites:
#   - .env.production.local must exist with RPC_URL and API_SECRET set
#   - Node.js >= 18
#   - snapshot.json should be pre-generated (or will be generated on first run)
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DASHBOARD_DIR="$(dirname "$SCRIPT_DIR")"
PROJECT_ROOT="$(dirname "$DASHBOARD_DIR")"

cd "$DASHBOARD_DIR"

echo "============================================"
echo " Flash Risk Engine — Production Startup"
echo "============================================"

# Load environment
if [ -f ".env.production.local" ]; then
  echo "[1/6] Loading .env.production.local"
  set -a
  source .env.production.local
  set +a
else
  echo "[ERROR] .env.production.local not found"
  echo "  Copy .env.production.example to .env.production.local"
  echo "  and fill in your RPC_URL and API_SECRET."
  exit 1
fi

# Validate critical env vars
if [ -z "${RPC_URL:-}" ]; then
  echo "[ERROR] RPC_URL is not set in .env.production.local"
  exit 1
fi

if [ -z "${API_SECRET:-}" ]; then
  echo "[ERROR] API_SECRET is not set in .env.production.local"
  exit 1
fi

echo "[2/6] Environment validated"
echo "  RPC: ${RPC_URL:0:30}..."
echo "  Port: ${PORT:-3000}"
echo "  Refresh interval: ${SNAPSHOT_REFRESH_INTERVAL:-300}s"

# Install dependencies if needed
if [ ! -d "node_modules" ]; then
  echo "[3/6] Installing dependencies..."
  npm ci --production=false
else
  echo "[3/6] Dependencies already installed"
fi

# Build
echo "[4/6] Building production bundle..."
NODE_ENV=production npx next build

# Generate initial snapshot if missing
SNAPSHOT_PATH="$DASHBOARD_DIR/data/snapshot.json"
if [ ! -f "$SNAPSHOT_PATH" ]; then
  echo "[5/6] Generating initial snapshot..."
  mkdir -p "$(dirname "$SNAPSHOT_PATH")"
  cd "$PROJECT_ROOT"
  RPC_URL="$RPC_URL" npx ts-node src/cli.ts --json "$SNAPSHOT_PATH"
  cd "$DASHBOARD_DIR"
else
  echo "[5/6] Snapshot already exists ($(wc -c < "$SNAPSHOT_PATH" | tr -d ' ') bytes)"
fi

# Start server
echo "[6/6] Starting production server on port ${PORT:-3000}..."
echo "============================================"

NODE_ENV=production PORT="${PORT:-3000}" npx next start -p "${PORT:-3000}"
