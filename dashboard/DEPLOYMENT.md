# Flash Risk Engine — Production Deployment Guide

**Live Production:** [dashboard-ebon-sigma-94.vercel.app](https://dashboard-ebon-sigma-94.vercel.app)

---

## Architecture

```
                           ┌─────────────────────────────────────┐
                           │            VPS / Server             │
                           │                                     │
  ┌────────┐   HTTPS       │  ┌──────────┐    ┌──────────────┐  │
  │ Client ├───────────────┼─▶│  Nginx   │───▶│  Next.js     │  │
  │Browser │◀──────────────┼──│  Reverse │◀───│  Port 3000   │  │
  └────────┘               │  │  Proxy   │    │              │  │
                           │  │  :443    │    │  API Routes: │  │
                           │  │  HTTPS   │    │  /api/snap.. │  │
                           │  │  H2      │    │  /api/trace  │  │
                           │  │  Gzip    │    │  /api/health │  │
                           │  └──────────┘    │  /api/report │  │
                           │                  │  /api/refresh│  │
                           │                  └──────┬───────┘  │
                           │                         │          │
                           │                    Reads │ JSON     │
                           │                         ▼          │
                           │                  ┌──────────────┐  │
                           │                  │ data/        │  │
                           │                  │ snapshot.json│  │
                           │                  └──────┬───────┘  │
                           │                         │          │
                           │                   Writes │          │
                           │                         ▼          │
                           │  ┌─────────────────────────────┐   │
                           │  │  systemd Timer (5 min)      │   │
                           │  │  → refresh-snapshot.sh      │   │
                           │  │  → ts-node cli.ts --json    │   │
                           │  │  → Solana RPC (HTTPS)       │   │
                           │  └─────────────────────────────┘   │
                           │                                     │
                           │  ┌─────────────────────────────┐   │
                           │  │  Monitoring                 │   │
                           │  │  → /api/health (uptime bot) │   │
                           │  │  → journalctl logs          │   │
                           │  │  → systemd watchdog         │   │
                           │  └─────────────────────────────┘   │
                           └─────────────────────────────────────┘
```

### Data Flow

1. **systemd timer** triggers `refresh-snapshot.sh` every 5 minutes
2. Script runs the engine CLI (`ts-node cli.ts --json`)
3. Engine fetches live data from Solana RPC (pools, custodies, markets, oracles, positions)
4. Computes risk metrics for every position
5. Writes `dashboard/data/snapshot.json`
6. Next.js API routes serve this file to the browser
7. Browser renders charts, tables, and metrics

### Key Design Decisions

- **File-based, not database.** Snapshot is a single JSON file (~800KB). Simple, atomic, no ORM.
- **Engine runs as separate process.** Avoids loading Solana/Anchor deps into the Next.js runtime.
- **No live RPC from dashboard.** All RPC calls happen server-side in the engine process.
- **No client-side secrets.** RPC URL never reaches the browser bundle.

---

## Environment Configuration

### Required Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `RPC_URL` | **Yes (prod)** | — | Dedicated Solana RPC endpoint (HTTPS) |
| `API_SECRET` | **Yes (prod)** | — | Secret for `/api/refresh` endpoint |
| `RPC_COMMITMENT` | No | `confirmed` | RPC commitment level |
| `DETERMINISTIC_MODE` | No | `true` | Deterministic computation |
| `RPC_BATCH_SIZE` | No | `100` | Accounts per RPC batch |
| `MAX_PARALLEL_BATCHES` | No | `5` | Max concurrent batches |
| `SNAPSHOT_REFRESH_INTERVAL` | No | `300` | Auto-refresh interval (seconds) |
| `RATE_LIMIT_PER_MINUTE` | No | `60` | General API rate limit per IP |
| `RATE_LIMIT_TRACE_PER_MINUTE` | No | `10` | Trace endpoint rate limit per IP |
| `PORT` | No | `3000` | Server port |
| `NODE_ENV` | No | `production` | Must be `production` for prod |

### Setup

```bash
cd dashboard
cp .env.production.example .env.production.local
# Edit with real values:
#   RPC_URL=https://your-rpc-provider.com/your-api-key
#   API_SECRET=$(openssl rand -hex 32)
```

### Security Rules

- `.env.production.local` is gitignored — never committed
- `RPC_URL` is only accessed server-side (`src/lib/env.ts`)
- No `NEXT_PUBLIC_` prefix on any secret variable
- API routes never include `RPC_URL` in response payloads
- Stack traces are never returned in API responses (production)

---

## Deployment — Step by Step

### Option A: VPS (Recommended)

#### Prerequisites

- Ubuntu 22.04+ or Debian 12+
- Node.js 18+ (via nvm or NodeSource)
- Nginx
- Certbot (Let's Encrypt)
- Dedicated Solana RPC endpoint (Helius, Triton, QuickNode, etc.)

#### 1. Server Setup

```bash
# Create service user
sudo useradd -r -s /bin/false -m -d /opt/flash-risk-engine fre

# Clone repository
sudo -u fre git clone https://github.com/Abdr007/flash-risk-engine.git /opt/flash-risk-engine
cd /opt/flash-risk-engine

# Install engine dependencies
sudo -u fre npm ci

# Install dashboard dependencies
cd dashboard
sudo -u fre npm ci
```

#### 2. Environment Configuration

```bash
sudo -u fre cp .env.production.example .env.production.local
sudo -u fre vim .env.production.local
# Set RPC_URL and API_SECRET

# Secure the file
sudo chmod 600 /opt/flash-risk-engine/dashboard/.env.production.local
```

#### 3. Build

```bash
cd /opt/flash-risk-engine/dashboard
sudo -u fre NODE_ENV=production npx next build
```

#### 4. Generate Initial Snapshot

```bash
cd /opt/flash-risk-engine
sudo -u fre mkdir -p dashboard/data dashboard/logs
source dashboard/.env.production.local
sudo -u fre RPC_URL="$RPC_URL" npx ts-node src/cli.ts --json dashboard/data/snapshot.json
```

#### 5. Install systemd Services

```bash
# Dashboard server
sudo cp dashboard/scripts/fre-dashboard.service /etc/systemd/system/
sudo cp dashboard/scripts/fre-refresh.service /etc/systemd/system/
sudo cp dashboard/scripts/fre-refresh.timer /etc/systemd/system/

sudo systemctl daemon-reload
sudo systemctl enable fre-dashboard fre-refresh.timer
sudo systemctl start fre-dashboard fre-refresh.timer
```

#### 6. Nginx Reverse Proxy

```nginx
# /etc/nginx/sites-available/fre-dashboard
server {
    listen 80;
    server_name your-domain.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name your-domain.com;

    ssl_certificate /etc/letsencrypt/live/your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/your-domain.com/privkey.pem;

    # SSL hardening
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384;
    ssl_prefer_server_ciphers off;
    ssl_session_timeout 1d;
    ssl_session_cache shared:SSL:10m;
    ssl_session_tickets off;

    # HSTS
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;

    # Gzip
    gzip on;
    gzip_types application/json text/css application/javascript;
    gzip_min_length 1000;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }

    # Cache static assets
    location /_next/static/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_cache_valid 200 365d;
        add_header Cache-Control "public, max-age=31536000, immutable";
    }

    # Block direct access to data directory
    location /data/ {
        deny all;
        return 404;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/fre-dashboard /etc/nginx/sites-enabled/
sudo certbot --nginx -d your-domain.com
sudo nginx -t && sudo systemctl reload nginx
```

#### 7. Verify

```bash
# Check services
sudo systemctl status fre-dashboard
sudo systemctl status fre-refresh.timer

# Health check
curl -s https://your-domain.com/api/health | jq .

# Check logs
sudo journalctl -u fre-dashboard -f
sudo journalctl -u fre-refresh -f
```

### Option B: Vercel

Vercel works for the dashboard frontend but has limitations:

- Serverless functions have 10s (free) / 60s (Pro) timeout
- Snapshot generation exceeds these timeouts
- Must generate snapshot externally (GitHub Action, cron server)

#### Vercel Setup

```bash
cd dashboard
npx vercel

# Set environment variables in Vercel dashboard:
# RPC_URL, API_SECRET, RATE_LIMIT_PER_MINUTE, etc.
```

#### External Snapshot Generation (GitHub Action)

```yaml
# .github/workflows/refresh-snapshot.yml
name: Refresh Snapshot
on:
  schedule:
    - cron: '*/5 * * * *'  # Every 5 minutes
  workflow_dispatch:

jobs:
  refresh:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 18
      - run: npm ci
      - run: npx ts-node src/cli.ts --json dashboard/data/snapshot.json
        env:
          RPC_URL: ${{ secrets.RPC_URL }}
      - name: Upload to Vercel
        run: |
          curl -X POST "https://your-domain.com/api/refresh" \
            -H "Authorization: Bearer ${{ secrets.API_SECRET }}"
```

**Recommendation: Use VPS for full control over compute, scheduling, and file system.**

---

## RPC Key Rotation

### Safe Rotation Procedure

```bash
# 1. Set new key in env file (keep old key active)
sudo -u fre vim /opt/flash-risk-engine/dashboard/.env.production.local
# Change RPC_URL to new endpoint

# 2. Test new key with a manual snapshot
source /opt/flash-risk-engine/dashboard/.env.production.local
cd /opt/flash-risk-engine
RPC_URL="$RPC_URL" npx ts-node src/cli.ts --json /tmp/test-snapshot.json

# 3. Verify snapshot is valid
cat /tmp/test-snapshot.json | python3 -c "
import json,sys
d=json.load(sys.stdin)
print(f'Positions: {d[\"summary\"][\"totalPositions\"]}')
print(f'RPC Status: {d[\"rpcHealth\"][\"status\"]}')
print(f'Error Rate: {d[\"rpcHealth\"][\"errorRate\"]}%')
"

# 4. Restart services to pick up new env
sudo systemctl restart fre-dashboard
sudo systemctl restart fre-refresh.service

# 5. Verify health
curl -s https://your-domain.com/api/health | jq .

# 6. Revoke old key at RPC provider

# 7. Clean up
rm /tmp/test-snapshot.json
```

### Zero-Downtime Rotation

- The dashboard serves pre-generated snapshots. During key rotation, the last valid snapshot continues to be served.
- Only the refresh timer needs the new key. If it fails, the old snapshot remains available.
- Health endpoint will show "degraded" if snapshot becomes stale (>15 minutes).

---

## Monitoring

### Uptime Monitoring

Use any uptime service (UptimeRobot, Pingdom, Better Uptime) with:

```
URL: https://your-domain.com/api/health
Method: GET
Expected: 200
Keyword: "ok"
Interval: 1 minute
```

### Alert Conditions

| Condition | Severity | Action |
|-----------|----------|--------|
| `/api/health` returns non-200 | Critical | Check server, restart service |
| `status: "degraded"` | Warning | Check snapshot refresh, RPC connectivity |
| `status: "error"` | Critical | Snapshot missing or corrupted |
| `snapshotAgeSeconds > 900` | Warning | Refresh timer may have failed |
| `errorRate > 5%` | Warning | RPC endpoint issues |
| Memory RSS > 400MB | Warning | Possible memory leak |

### Log Monitoring

```bash
# Dashboard server logs
sudo journalctl -u fre-dashboard --since "1 hour ago"

# Snapshot refresh logs
sudo journalctl -u fre-refresh --since "1 hour ago"

# Rate limit events
sudo journalctl -u fre-dashboard | grep RATE_LIMIT

# Failed refreshes
sudo journalctl -u fre-refresh | grep ERROR
```

---

## Backup Strategy

### What to Back Up

| Item | Method | Frequency |
|------|--------|-----------|
| `.env.production.local` | Encrypted copy to secure storage | On change |
| `snapshot.json` | Auto-regenerated every 5 min | N/A (ephemeral) |
| Source code | Git repository | On push |
| Nginx config | Configuration management | On change |
| systemd units | Configuration management | On change |

### What NOT to Back Up

- `node_modules/` — reinstall from `package-lock.json`
- `.next/` — rebuild from source
- Logs — rotate with logrotate, archive to S3 if needed

### Recovery Procedure

```bash
# 1. Provision new server
# 2. Clone repo
git clone https://github.com/Abdr007/flash-risk-engine.git /opt/flash-risk-engine

# 3. Restore environment file (from secure backup)
cp /secure-backup/.env.production.local /opt/flash-risk-engine/dashboard/

# 4. Install + build
cd /opt/flash-risk-engine && npm ci
cd dashboard && npm ci && npx next build

# 5. Generate fresh snapshot
cd /opt/flash-risk-engine
source dashboard/.env.production.local
RPC_URL="$RPC_URL" npx ts-node src/cli.ts --json dashboard/data/snapshot.json

# 6. Install systemd services and start
# (follow steps 5-7 from deployment section)
```

Recovery time: ~15 minutes from a fresh server.

---

## Scaling Strategy

### Current Capacity

Single VPS handles the full workload:
- 70 concurrent API requests: 0 errors, <300ms p95
- Snapshot generation: ~30-60 seconds per refresh
- Memory: ~300MB RSS under load

### When to Scale

| Signal | Threshold | Action |
|--------|-----------|--------|
| Response time > 1s | Consistent | Upgrade VPS CPU/RAM |
| Rate limit hits > 50% | Consistent | Increase rate limits or add caching |
| Snapshot generation > 2 min | Consistent | Upgrade RPC tier or increase batch parallelism |
| Multiple geographic regions | New requirement | Add CDN (Cloudflare) in front |

### Scaling Options (in order)

1. **Vertical scaling.** Upgrade VPS. Current workload fits a $10/month server.
2. **CDN for static assets.** Put Cloudflare in front. Static assets cached globally. API routes pass through.
3. **In-memory snapshot cache.** Instead of reading file on every request, cache parsed JSON in memory with TTL. Reduces disk I/O.
4. **Multiple servers.** Only if serving thousands of concurrent users. Put behind a load balancer with shared snapshot storage (NFS or S3).

### What NOT to Do

- Don't add Redis for caching a single 800KB file
- Don't add Kubernetes for a single-process server
- Don't add a database for read-only JSON serving
- Don't add a message queue for snapshot generation

---

## Cost Estimate

### VPS Deployment (Recommended)

| Item | Provider | Cost/month |
|------|----------|------------|
| VPS (2 vCPU, 2GB RAM) | Hetzner CX22 | $4.50 |
| VPS (2 vCPU, 2GB RAM) | DigitalOcean | $12 |
| VPS (2 vCPU, 2GB RAM) | Vultr | $12 |
| Domain | Any registrar | ~$1 |
| SSL | Let's Encrypt | Free |
| Solana RPC (dedicated) | Helius Free | Free (50 RPS) |
| Solana RPC (dedicated) | Helius Developer | $49 |
| Solana RPC (dedicated) | Triton | $25+ |
| Uptime monitoring | UptimeRobot | Free (5 min) |

**Minimum viable: $5-15/month** (Hetzner + Helius free tier + Let's Encrypt)

**Recommended: $20-65/month** (Reliable VPS + paid RPC + monitoring)

### Vercel Deployment

| Item | Cost/month |
|------|------------|
| Vercel Hobby | Free (10s function timeout) |
| Vercel Pro | $20 (60s timeout) |
| External cron (GitHub Actions) | Free (2000 min/month) |
| Solana RPC | $0-49 |

---

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| RPC rate limit exceeded | Medium | Snapshot fails to generate | Paid RPC tier, backoff in decoder.ts |
| RPC endpoint down | Low | Stale snapshot served | Health check alerts, last-good snapshot stays available |
| Server OOM | Low | Dashboard crashes | systemd auto-restart, 512MB memory limit |
| Snapshot corruption | Very Low | API returns parse error | Engine writes atomically, JSON.parse catches corruption |
| DDoS on API routes | Medium | Legitimate users blocked | Rate limiting, Cloudflare if needed |
| RPC key leaked | Low | Unauthorized RPC usage | Key never in client bundle, rotation procedure documented |
| Node.js vulnerability | Medium | Remote code execution | Regular `npm audit`, system updates |
| Stale data served | Medium | Misleading risk metrics | 15-min staleness threshold in health check, alerts |
| Solana congestion | Medium | Slow/incomplete snapshot | Timeout handling, partial snapshot still valid |
| Disk full | Low | Snapshot write fails | Logrotate, monitoring, snapshot is small (800KB) |

### Severity Matrix

```
           Low Impact    Med Impact    High Impact
High Prob  Rate limit    Stale data    —
Med Prob   —             DDoS, CVE     —
Low Prob   Disk full     Server OOM    RPC key leak
```

### Unmitigated Risks

- **Flash Trade program upgrade**: If the on-chain program changes account layouts, the IDL must be updated. Monitoring the program's upgrade authority account can provide early warning.
- **Oracle provider change**: If Flash Trade switches oracle providers, oracle deserialization will break. The data integrity classification will flag this as `invalid_data`.

---

## Production Checklist

### Pre-Deployment

- [ ] `.env.production.local` created with real `RPC_URL` and `API_SECRET`
- [ ] `API_SECRET` generated with `openssl rand -hex 32`
- [ ] RPC endpoint tested manually (`npx ts-node src/cli.ts --data-report`)
- [ ] Initial snapshot generated and verified
- [ ] `npm run build` succeeds with no errors
- [ ] TypeScript compiles: `npm run typecheck`
- [ ] Security headers verified (use securityheaders.com after deployment)

### Post-Deployment

- [ ] `https://domain.com` loads dashboard
- [ ] `https://domain.com/api/health` returns `{"status":"ok"}`
- [ ] `https://domain.com/api/snapshot` returns valid JSON (no stack traces)
- [ ] `https://domain.com/api/trace?position=invalid` returns `400` (not 500)
- [ ] HTTPS redirect works (`http://` → `https://`)
- [ ] Rate limiting active (exceed 60 req/min → 429)
- [ ] Snapshot refresh timer running (`systemctl status fre-refresh.timer`)
- [ ] Uptime monitor configured and alerting
- [ ] No source maps accessible in browser DevTools
- [ ] `X-Powered-By` header absent
- [ ] Security headers present (CSP, X-Frame-Options, HSTS, etc.)

### Ongoing

- [ ] Weekly: Check `npm audit` for vulnerabilities
- [ ] Weekly: Review refresh logs for failures
- [ ] Monthly: Rotate RPC key
- [ ] Monthly: Review rate limit logs for abuse patterns
- [ ] Quarterly: Update Node.js and dependencies
