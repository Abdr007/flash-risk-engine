#!/bin/bash
# =============================================================================
# Snapshot Refresh Script
# =============================================================================
# Regenerates dashboard/data/snapshot.json from live RPC data.
# Designed to be called by cron or systemd timer.
#
# Usage:
#   ./scripts/refresh-snapshot.sh
#
# Environment:
#   RPC_URL — Required. Solana RPC endpoint.
#
# Exit codes:
#   0 — Success
#   1 — Missing RPC_URL
#   2 — Snapshot generation failed
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DASHBOARD_DIR="$(dirname "$SCRIPT_DIR")"
PROJECT_ROOT="$(dirname "$DASHBOARD_DIR")"
SNAPSHOT_PATH="$DASHBOARD_DIR/data/snapshot.json"
LOG_FILE="$DASHBOARD_DIR/logs/refresh.log"

# Ensure log directory exists
mkdir -p "$(dirname "$LOG_FILE")"

log() {
  echo "[$(date -u '+%Y-%m-%dT%H:%M:%SZ')] $*" | tee -a "$LOG_FILE"
}

# Validate RPC_URL
if [ -z "${RPC_URL:-}" ]; then
  log "ERROR: RPC_URL environment variable is not set"
  exit 1
fi

# Ensure data directory exists
mkdir -p "$(dirname "$SNAPSHOT_PATH")"

log "Starting snapshot generation..."
START=$(date +%s%N)

if cd "$PROJECT_ROOT" && npx ts-node src/cli.ts --json "$SNAPSHOT_PATH" 2>>"$LOG_FILE"; then
  END=$(date +%s%N)
  DURATION_MS=$(( (END - START) / 1000000 ))
  SIZE=$(wc -c < "$SNAPSHOT_PATH" | tr -d ' ')
  log "SUCCESS: Snapshot generated in ${DURATION_MS}ms (${SIZE} bytes)"
  exit 0
else
  END=$(date +%s%N)
  DURATION_MS=$(( (END - START) / 1000000 ))
  log "ERROR: Snapshot generation failed after ${DURATION_MS}ms"
  exit 2
fi
