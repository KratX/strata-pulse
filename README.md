# STRATAPULSE

### Cloud telemetry built for 60 FPS clarity.

A **free-forever, multi-tenant SaaS cloud observability platform** built on open standards: OpenTelemetry ingestion (with pre-storage OTTL secret redaction), Prometheus fast/trend recording rules, Grafana Loki structured logs, PostgreSQL 16 control plane & incident deduplication, a single multiplexed SSE stream (`/api/stream`), live self-observability (**Pipeline Health**), and a **uPlot Canvas2D** console.

## Website & Product Routes

### Public SaaS Website
- **`/`** — Flagship landing page with interactive Canvas2D preview, open-standards architecture strip, features, and OTLP quickstart
- **`/pricing`** — Free Forever (`$0/mo`) plan limits & self-hosted option
- **`/docs`** — Developer integration guide (OTLP ingestion, label allowlist, secret redaction, alerting)
- **`/signup`** — Self-serve account & isolated workspace creation (returns a one-time `sp_live_...` ingest key)
- **`/login`** — Email/password sign-in + **1-Click Live Demo**
- **`/privacy`** & **`/terms`** — Privacy Policy and Terms of Service

### Authenticated SaaS Workspace (`/app/*`)
- **`/app`** — Live 60 FPS uPlot console, snapshot histogram, always-live incident strip, virtualized log tail, cross-signal drill-down, Pipeline Health drawer, and demo fault trigger
- **`/app/services`** — Create/delete monitored services and regional HTTP probes
- **`/app/alerts`** — Create/toggle/delete alert rules (with hysteresis & `eval_frozen`) and inspect/acknowledge incidents
- **`/app/settings`** — Workspace rename, Free Forever usage meters, SHA-256 hashed **OTLP Ingest API Keys** (`POST /api/ingest/metrics|logs`), **Send Sample OTLP Event**, team members (RBAC), and immutable audit log

## Free Forever Quotas (Server-Enforced)

- `20` monitored services • `25` regional HTTP probes • `25` alert rules • `10` active API keys • `10` team members
- `7d` Prometheus metrics retention • `72h` Loki log retention • `$0/month` forever

## What Is Real vs. Simulated

| Real (Production-Pattern Engineering) | Simulated (Demo Harness Only) |
| :--- | :--- |
| Multi-tenant self-serve signup, DB sessions, CSRF, `Origin` check, RBAC | `telemetry/simulator` (`SIM_SEED=42`) traffic & logs for the `demo` workspace |
| API-key-authenticated OTLP ingestion proxy with anti-spoofing tenant stamping | 4 local fault-injectable regional probe targets on `127.0.0.1:4400` |
| OTel Collector OTTL secret redaction before Loki persistence | Illustrative waveform on landing page & `60 FPS` target pending Chromium trace |
| Prometheus `5s` scrape, fast (`30s`/`1m`) & trend (`5m`) rules, Alert Evaluator | — |

## Verified Live Results (2026-12-25)

- **All 11 Next.js routes** return `200` on production build (`/` `1.53 kB`, `/app` `31.9 kB` / `147 kB` First Load JS).
- **Multi-tenant security verified:** Signup isolation (`0` demo services/logs visible), anti-spoofing ingest (`workspace_id: "demo"` overwritten by owning tenant slug), secret redaction (`0` leaks), API key revocation (`401`).
- **Performance (5 concurrent clients, `n=50`):** `/api/metrics/latency` **`9.2 ms` p95**, `/api/metrics/throughput` **`9.7 ms` p95**, `/api/logs` **`17.6 ms` p95** (with `2s` `SingleFlightCache`), fault-to-incident lag **`20.1 s`**.

## Quickstart

```powershell
pnpm install
pnpm build
Copy-Item infra/.env.example infra/.env  # set POSTGRES_PORT=5433 if 5432 is busy
pnpm compose:up
pnpm db:migrate
pnpm db:seed

# Run in separate terminals
pnpm dev:prober      # http://127.0.0.1:4400
pnpm dev:simulator   # OTLP -> 127.0.0.1:4318
pnpm dev:api         # http://127.0.0.1:4000
pnpm dev:web         # http://127.0.0.1:3000
```

> **Note:** If you ran `pnpm build` while `pnpm dev:web` was open, restart `pnpm dev:web` so Next.js picks up the freshly built `.next` directory and updated `@stratapulse/contracts` exports.

## Documentation

- [Architecture](./docs/architecture.md)
- [Runbook & 2-Minute Demo Script](./docs/runbook.md)
- [Benchmark Method & Results](./docs/benchmark-method.md)
- [ADRs (`docs/adrs/`)](./docs/adrs/001-uplot-over-echarts.md)
