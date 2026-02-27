#!/bin/bash
# =============================================================================
# Load Test — Flash Risk Engine Dashboard
# =============================================================================
# Simulates concurrent API load to verify stability under pressure.
#
# Targets:
#   - 20 concurrent /api/snapshot requests
#   - 10 concurrent /api/trace requests
#   - 5 concurrent /api/data-report requests
#
# Requirements:
#   - curl
#   - Dashboard running at $BASE_URL
#   - Snapshot data available
#
# Usage:
#   ./scripts/load-test.sh [base_url]
#   ./scripts/load-test.sh http://localhost:3000
# =============================================================================

set -euo pipefail

BASE_URL="${1:-http://localhost:3000}"
RESULTS_DIR="/tmp/fre-loadtest-$(date +%s)"
mkdir -p "$RESULTS_DIR"

echo "============================================"
echo " Flash Risk Engine — Load Test"
echo "============================================"
echo " Target: $BASE_URL"
echo " Results: $RESULTS_DIR"
echo ""

# --- Pre-flight check ---
echo "[PRE-FLIGHT] Checking health..."
HEALTH=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL/api/health" 2>/dev/null || echo "000")
if [ "$HEALTH" != "200" ]; then
  echo "[ERROR] Health check failed (HTTP $HEALTH). Is the server running?"
  exit 1
fi
echo "[PRE-FLIGHT] Health OK"

# Get a valid position address for trace tests
echo "[PRE-FLIGHT] Fetching sample position..."
POSITION=$(curl -s "$BASE_URL/api/snapshot" | python3 -c "
import json,sys
data = json.load(sys.stdin)
positions = data.get('positions', [])
if positions:
    print(positions[0]['address'])
else:
    print('')
" 2>/dev/null || echo "")

if [ -z "$POSITION" ]; then
  echo "[WARN] Could not get sample position. Trace tests will use dummy address."
  POSITION="11111111111111111111111111111111"
fi
echo "[PRE-FLIGHT] Sample position: ${POSITION:0:12}..."
echo ""

# --- Helper functions ---
fire_request() {
  local name="$1"
  local url="$2"
  local id="$3"
  local outfile="$RESULTS_DIR/${name}_${id}.txt"

  local start=$(python3 -c "import time; print(int(time.time()*1000))")
  local http_code
  http_code=$(curl -s -o "$outfile" -w "%{http_code}" "$url" 2>/dev/null || echo "000")
  local end=$(python3 -c "import time; print(int(time.time()*1000))")
  local duration=$((end - start))

  echo "$name,$id,$http_code,$duration" >> "$RESULTS_DIR/results.csv"
}

# --- Phase 1: Snapshot Load (20 concurrent) ---
echo "[PHASE 1] Snapshot API — 20 concurrent requests"
START_PHASE=$(python3 -c "import time; print(int(time.time()*1000))")

for i in $(seq 1 20); do
  fire_request "snapshot" "$BASE_URL/api/snapshot" "$i" &
done
wait

END_PHASE=$(python3 -c "import time; print(int(time.time()*1000))")
echo "  Completed in $((END_PHASE - START_PHASE))ms"
echo ""

# --- Phase 2: Trace Load (10 concurrent) ---
echo "[PHASE 2] Trace API — 10 concurrent requests"
START_PHASE=$(python3 -c "import time; print(int(time.time()*1000))")

for i in $(seq 1 10); do
  fire_request "trace" "$BASE_URL/api/trace?position=$POSITION" "$i" &
done
wait

END_PHASE=$(python3 -c "import time; print(int(time.time()*1000))")
echo "  Completed in $((END_PHASE - START_PHASE))ms"
echo ""

# --- Phase 3: Data Report Load (5 concurrent) ---
echo "[PHASE 3] Data Report API — 5 concurrent requests"
START_PHASE=$(python3 -c "import time; print(int(time.time()*1000))")

for i in $(seq 1 5); do
  fire_request "report" "$BASE_URL/api/data-report" "$i" &
done
wait

END_PHASE=$(python3 -c "import time; print(int(time.time()*1000))")
echo "  Completed in $((END_PHASE - START_PHASE))ms"
echo ""

# --- Phase 4: Mixed Load (all at once) ---
echo "[PHASE 4] Mixed load — all endpoints concurrent"
START_PHASE=$(python3 -c "import time; print(int(time.time()*1000))")

for i in $(seq 1 20); do
  fire_request "mixed_snapshot" "$BASE_URL/api/snapshot" "$i" &
done
for i in $(seq 1 10); do
  fire_request "mixed_trace" "$BASE_URL/api/trace?position=$POSITION" "$i" &
done
for i in $(seq 1 5); do
  fire_request "mixed_report" "$BASE_URL/api/data-report" "$i" &
done
wait

END_PHASE=$(python3 -c "import time; print(int(time.time()*1000))")
echo "  Completed in $((END_PHASE - START_PHASE))ms"
echo ""

# --- Results ---
echo "============================================"
echo " Results Summary"
echo "============================================"

if [ -f "$RESULTS_DIR/results.csv" ]; then
  TOTAL=$(wc -l < "$RESULTS_DIR/results.csv" | tr -d ' ')
  SUCCESS=$(grep -c ",200," "$RESULTS_DIR/results.csv" || echo "0")
  RATE_LIMITED=$(grep -c ",429," "$RESULTS_DIR/results.csv" || echo "0")
  ERRORS=$(grep -cE ",(500|503|000)," "$RESULTS_DIR/results.csv" || echo "0")

  echo " Total requests:  $TOTAL"
  echo " Successful (200): $SUCCESS"
  echo " Rate limited (429): $RATE_LIMITED"
  echo " Errors (5xx):    $ERRORS"
  echo ""

  # Calculate latency stats
  echo " Latency (ms):"
  python3 -c "
import csv
data = []
with open('$RESULTS_DIR/results.csv') as f:
    for row in csv.reader(f):
        if len(row) >= 4:
            data.append((row[0], int(row[3])))

if not data:
    print('  No data')
else:
    by_type = {}
    for name, ms in data:
        base = name.split('_')[0] if '_' in name else name
        by_type.setdefault(base, []).append(ms)
    for name in sorted(by_type):
        vals = sorted(by_type[name])
        avg = sum(vals) / len(vals)
        p50 = vals[len(vals)//2]
        p95 = vals[int(len(vals)*0.95)]
        mx = vals[-1]
        print(f'  {name:12s}  avg={avg:7.0f}  p50={p50:5d}  p95={p95:5d}  max={mx:5d}')
" 2>/dev/null || echo "  (python3 required for latency analysis)"

  echo ""

  # Post-test health check
  echo " Post-test health:"
  curl -s "$BASE_URL/api/health" | python3 -c "
import json, sys
h = json.load(sys.stdin)
print(f'  Status: {h[\"status\"]}')
print(f'  Memory RSS: {h[\"memoryUsage\"][\"rss\"] / 1048576:.1f} MB')
print(f'  Heap Used: {h[\"memoryUsage\"][\"heapUsed\"] / 1048576:.1f} MB')
" 2>/dev/null || echo "  (unable to parse health response)"
fi

echo ""
echo " Raw data: $RESULTS_DIR/results.csv"
echo "============================================"
