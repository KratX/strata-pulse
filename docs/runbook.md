# StrataPulse Runbook

## Local Startup Order

```powershell
# 1. Install deps & build
pnpm install
pnpm build

# 2. Start infra (loopback-only: 127.0.0.1)
pnpm compose:up

# 3. Apply SQL migrations & seed demo workspace (idempotent)
pnpm db:migrate
pnpm db:seed

# 4. Run services (separate terminals)
pnpm dev:prober      # http://127.0.0.1:4400 (regional targets + HTTP prober)
pnpm dev:simulator   # deterministic OTLP traffic & logs (SIM_SEED=42)
pnpm dev:api         # http://127.0.0.1:4000 (Fastify + 15s Alert Evaluator)
pnpm dev:web         # http://127.0.0.1:3000 (Next.js + uPlot console)
```

> **Port 5432 busy?** Set `POSTGRES_PORT=5433` and update `DATABASE_URL` in `infra/.env`.

## Seeded Accounts

- **One-click Demo Mode (`viewer`):** Click **Enter Demo Mode** or `POST /api/auth/demo`.
- **Admin login:** `admin@stratapulse.local` / `StrataAdmin!2026` *(local dev only; override via `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`)*.

## Running the 2-Minute Fault Demo

1. Enter Demo Mode at `http://localhost:3000`.
2. Switch time range (`15m` / `1h`) and inspect **Regional Latency** + **Snapshot Histogram**.
3. Click **Pipeline Health** to view live OTel drop counts, scrape lag, active SSE clients, and evaluator tick time.
4. Click an `auth-service` log row to confirm `"authorization": "[REDACTED]"`.
5. Click **Inject eu-central fault** (`60s` timeout fault; 60s cooldown for demo viewers). Within `≤25s`, the `probe_availability` alert rule fires, opens a deduplicated incident, and pushes it live over SSE.
6. Click the incident banner to pause the log tail on `[t-2m, t+2m]` while the Incident Strip remains live.
7. After the fault auto-expires + `30s` recovery hysteresis, the incident auto-resolves.

## Running Tests

```powershell
pnpm test:unit          # Pure state machine, step calc, query builders, ring buffer
pnpm test:integration   # Requires running stack (Compose + prober + simulator + API)
```

## Troubleshooting

- **Docker stack unhealthy:** Run `pnpm compose:ps` and `docker logs stratapulse-loki` / `stratapulse-otel` / `stratapulse-prometheus`.
- **No logs in UI:** Confirm `X-Scope-OrgID: demo` is set in both `telemetry/otel/config.yaml` and `infra/.env` (`LOKI_TENANT_ID=demo`).
- **Standalone Alert Evaluator worker:** Start with `node apps/api/dist/index.js --mode=worker`.
