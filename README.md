# StrataPulse

### Cloud telemetry built for 60 FPS clarity.

[![CI](https://github.com/KratX/strata-pulse/actions/workflows/ci.yml/badge.svg)](https://github.com/KratX/strata-pulse/actions/workflows/ci.yml)

**StrataPulse** is a free, multi-tenant cloud observability platform built on open standards. It combines regional HTTP uptime monitoring, dynamic-step Prometheus metrics, Grafana Loki structured logs, hysteresis-based alerting, HMAC-signed webhooks, maintenance windows, public status pages, and a **uPlot Canvas2D** console — deployed on a **$0/month serverless stack** (Vercel + Cloudflare Workers + Neon Postgres + Grafana Cloud Free) or self-hosted locally via Docker Compose.

- **Live App:** [strata-pulse-mu.vercel.app](https://strata-pulse-mu.vercel.app/)
- **Live Demo Status Page:** [strata-pulse-mu.vercel.app/status/demo](https://strata-pulse-mu.vercel.app/status/demo)
- **API Edge Worker:** `https://stratapulse-api.kartikrawat9.workers.dev`
- **Remote MCP Endpoint:** `https://stratapulse-api.kartikrawat9.workers.dev/api/mcp` (`POST`, `Authorization: Bearer sp_live_...`, protocol `2025-03-26`)

---

## Key Features

- **Real-time Console (`/app`)**
  - Synchronized **uPlot Canvas2D** charts for `p50`/`p95`/`p99` latency and throughput (`req/s` + dual-axis `err %`) with zoom preservation, zero-anchored Y-scales, and scope-gated SSE updates (zero cross-service spike bleed).
  - 11-bucket click-to-drill-down latency histogram and 24-check service uptime sparklines.
  - Always-live incident strip, `⌘K` / `Ctrl+K` Command Palette (with queued cross-route actions), and **Pipeline Health** self-observability drawer.
  - Tab-visibility-aware polling (`document.hidden` pauses the 5s refresh loop and resumes on focus) and `React.memo` on charts, histogram, and sparklines so log search stays snappy.
  - Clear **`Simulated`** badge on chart headers whenever the public `demo` workspace displays synthetic series.
- **Virtualized Structured Log Explorer**
  - Fixed-row-height windowing (`28px` rows, overscan `12`), `j`/`k` row navigation, `Enter` detail drawer, `/` search focus, click-to-filter pills on `severity`/`service`/`region`, cursor pagination (**Load older logs**), JSON/CSV export, and plain-text XSS-safe rendering.
  - **Pre-storage secret redaction** scrubs `authorization`, `cookie`, `set-cookie`, `password`, `token`, `api_key`, and `secret` to `[REDACTED]` before logs reach Loki, with guards against malformed or null OTLP payloads.
- **Services, Probes & Public Status Pages (`/app/services`, `/status/[slug]`)**
  - Regional HTTP/HTTPS uptime checks (`us-east`, `us-west`, `eu-central`, `ap-south`) scheduled every minute via Cloudflare Cron Trigger with an SSRF guard (blocks loopback, RFC1918, link-local, metadata, multicast/reserved IPv4, IPv4-mapped/compatible/NAT64/6to4/Teredo IPv6, and trailing-dot bypasses).
  - Deterministic cron ordering (`created_at ASC`), bounded parallel probing (concurrency `8`), response body cancellation, rate-limited one-click **Run now** checks (`15/min/user`), 16-bar probe history sparklines, and public read-only status pages cached at the edge (`Cache-Control: public, max-age=30`, zero PII or private URLs exposed).
- **Alerting, Silences & Signed Webhooks (`/app/alerts`)**
  - Hysteresis state machine (`ok → pending → firing → resolving → ok`) with `eval_frozen` protection (never false-resolves during Prometheus outages or `no_data`), PostgreSQL partial-unique incident deduplication, `error_rate` zero-vector safety, live observed-metric preview in the rule creator, and **maintenance windows / alert silences** (preloaded once per cron tick).
  - Bounded concurrent alert evaluation (`6` rules in parallel) plus Discord, Slack, and generic JSON webhook channels with delivery history logs and `X-StrataPulse-Signature` (`HMAC-SHA256`) headers.
- **Multi-Tenant Security & Auth**
  - Isolated workspaces, RBAC (`admin`, `operator`, `viewer`, self-demotion guard), PBKDF2-SHA256 password hashes, SHA-256 hashed API keys (`sp_live_...`), opaque DB sessions, CSRF + `Origin` checks, and bounded per-isolate edge rate limiting (`429` + `Retry-After`).
  - Self-serve signup, login, **1-click live demo**, anti-enumeration password reset (`/forgot-password`, `/reset-password`, previous unused tokens invalidated on new request), atomic single-use 7-day workspace invite links (`/invite/[token]`, existing accounts require matching session or password proof), and optional GitHub OAuth.
- **Zero-Dependency TypeScript SDK (`@stratapulse/sdk`)**
  - Located at [`packages/sdk`](packages/sdk) — server-side OTLP/HTTP JSON logger with `log()`, `debug()`, `info()`, `warn()`, `error()`, `captureError()`, `wrapFetch()`, and bounded retry batching (requeues only transient `5xx`/`429`/network errors).
- **Model Context Protocol (MCP) Server (`POST /api/mcp` & `@stratapulse/mcp`)**
  - Stateless remote Streamable HTTP MCP endpoint inside `apps/worker` (`POST /api/mcp`, CORS enabled, batch validation, `waitUntil` key usage tracking, authenticated via `sp_live_...` key, `120/min` rate-limited) **plus** a zero-dependency local `stdio` bridge at [`packages/mcp`](packages/mcp).
  - Exposes 9 read tools (`get_workspace_status`, `list_services`, `list_probes`, `get_latency_metrics`, `get_throughput_metrics`, `query_logs`, `list_incidents`, `list_alert_rules`, `list_silences`) and 3 safe action tools (`run_probe_now`, `acknowledge_incident`, `create_silence`).

---

## Architecture

### Hosted Production Stack ($0/month Serverless)

```text
Browser (Next.js App Router + uPlot Canvas2D on Vercel)
   │  /api/* rewrite proxy
   ▼
Cloudflare Worker (apps/worker — Hono + Cron Trigger * * * * *)
   ├── Edge Rate Limiting, CSRF/Origin, RBAC, SSRF Guard, Pre-Storage Redaction
   ├── Neon PostgreSQL (workspaces, sessions, probes, probe_results, alerts, silences, invites, webhooks)
   ├── Grafana Cloud Prometheus (14-day retention — PromQL metrics & alert evaluation)
   └── Grafana Cloud Loki (14-day retention — redacted structured JSON logs)
```

### Local Self-Hosted Stack (`apps/api` + Docker Compose)

`telemetry/simulator` + `telemetry/prober` → OTel Collector (OTTL redaction) → Prometheus (`5s` scrape) + Loki → Fastify API (`apps/api`) + PostgreSQL 16 → Next.js Web (`apps/web`). See [docs/architecture.md](./docs/architecture.md).

---

## Website & Workspace Routes

### Public Routes
| Route | Description |
| :--- | :--- |
| `/` | Interactive landing page with simulated region-switched command center, Canvas2D crosshair chart, Bento grid, redaction diff, timeout sandbox, auto-playing incident timeline, and SDK/MCP snippets |
| `/status/[slug]` | Public read-only status page (e.g. `/status/demo`) with 30-check sparklines and incidents |
| `/docs` | Integration guide (`@stratapulse/sdk`, MCP, OTLP/HTTP JSON, allowed labels, redaction, alerting) |
| `/signup` | Self-serve workspace creation (issues a one-time `sp_live_...` ingest key) |
| `/login` | Email/password sign-in, optional GitHub OAuth, and **1-Click Live Demo** |
| `/forgot-password`, `/reset-password` | Password reset request & token-based update flow |
| `/invite/[token]` | Single-use workspace invite acceptance |
| `/privacy`, `/terms` | Privacy Policy and Terms of Service |

### Authenticated Workspace (`/app/*`)
| Route | Description |
| :--- | :--- |
| `/app` | Live Console: uPlot latency & throughput charts, histogram, KPIs, incident strip, Log Explorer |
| `/app/services` | Manage monitored services, regional probes, **Run now**, and probe history sparklines |
| `/app/alerts` | Alert rules (live threshold preview), incident history, maintenance windows (silences), webhooks |
| `/app/settings` | Workspace rename, usage meters, API keys, SDK/cURL/Python snippets, RBAC members, invite links, audit log |

---

## SDK Quickstart (`@stratapulse/sdk`)

```ts
import { createPulse } from "@stratapulse/sdk";

const pulse = createPulse({
  apiKey: process.env.STRATAPULSE_API_KEY!, // sp_live_... (server-side only)
  endpoint: "https://strata-pulse-mu.vercel.app",
  service: "checkout-api",
  environment: "prod",
  region: "us-east",
});

await pulse.info("Order processed", { status: 200, duration_ms: 42 });

// Automatically log slow (>=1500ms) or failing (4xx/5xx) outbound HTTP calls
const trackedFetch = pulse.wrapFetch(fetch);
await trackedFetch("https://api.example.com/health");
```

See [`packages/sdk/README.md`](./packages/sdk/README.md) for batching, `captureError()`, and configuration options.

## MCP Quickstart (AI Agent Triage)

Connect any MCP-compatible client (Antigravity, Cursor, Claude Desktop) to the remote endpoint using a workspace API key (`sp_live_...`):

```json
{
  "mcpServers": {
    "stratapulse": {
      "url": "https://stratapulse-api.kartikrawat9.workers.dev/api/mcp",
      "headers": {
        "Authorization": "Bearer sp_live_YOUR_KEY"
      }
    }
  }
}
```

Or run the zero-dependency local `stdio` bridge (`packages/mcp`) when your client prefers a subprocess:

```powershell
pnpm --filter @stratapulse/mcp build
$env:STRATAPULSE_API_KEY = "sp_live_YOUR_KEY"
node packages/mcp/dist/index.js
```

## Performance & Benchmarks

### Engineering Optimizations
- **Single-query probe history (no N+1):** `GET /api/services`, `GET /api/probes`, and `GET /api/public/status/:slug` use one PostgreSQL `ROW_NUMBER()` window-function query (`fetchRecentProbeResults`) over the `(workspace_id, service_id, checked_at)` index instead of 1 HTTP round-trip per service or probe on Neon.
- **Worker single-flight + short TTL cache:** Bounded isolate-local cache (`200` entries) coalesces concurrent calls to Grafana Cloud (`3s` PromQL instant, `4s` range with `15s`-snapped windows, `2.5s` Loki logs, `15s` health checks) and cancels unread response bodies.
- **Concurrent edge cron:** Scheduled HTTP checks run with concurrency `8`, alert rules evaluate with concurrency `6`, and active maintenance silences are preloaded once per tick.
- **Zero wasted browser work:** Hero Canvas2D animations pause when off-screen (`IntersectionObserver`) or in background tabs (`visibilitychange`), Console SSE polling pauses when hidden, `UPlotChart`/`LatencyHistogram`/`UptimeBars` are `React.memo`-ized, `LogExplorer` keeps a single persistent `ResizeObserver`, and `/taste/*` font assets serve `Cache-Control: public, max-age=31536000, immutable`.

### Recorded Local Stack Benchmarks
Measured across 50 requests per endpoint with 5 concurrent clients against the self-hosted Docker Compose stack (see [docs/benchmark-method.md](./docs/benchmark-method.md)):

| Metric | Result |
| :--- | :--- |
| Logs API p95 (before cache) | `626 ms` |
| Logs API p95 (after 2s single-flight cache) | `17.6 ms` (~35× faster) |
| Latency API p95 | `9.2 ms` |
| Throughput API p95 | `9.7 ms` |
| Fault-to-incident lag (`eu-central`, 1500 ms probe timeout) | `20.1 s` |

---

## Workspace Quotas (Server-Enforced)

- `20` monitored services • `25` regional HTTP probes • `25` alert rules • `10` active API keys • `10` team members (including pending invites)
- **Hosted Grafana Cloud Free:** `14-day` Prometheus metrics & Loki log retention
- **Local Docker Compose defaults:** `7d` Prometheus metrics retention • `72h` Loki log retention

---

## What Is Real vs. Simulated

| Real (Production Engineering) | Simulated / Optional |
| :--- | :--- |
| Multi-tenant workspaces, DB sessions, CSRF, `Origin` check, RBAC, invite links, rate limiting | `demo` workspace synthetic probe ticks, logs & chart series (clearly badged **`Simulated`**) |
| Live Cloudflare Cron regional HTTP checks (`probe_results` history) + SSRF hardening | `telemetry/simulator` (`SIM_SEED=42`) & `127.0.0.1:4400` fault harness (local Docker only) |
| Pre-storage secret redaction before Loki writes & tenant-stamped OTLP ingest proxy | `60 FPS` is a **target** pending Chromium trace (`tests/e2e/fps-benchmark.ts`) |
| Hysteresis alert evaluator (`eval_frozen`), silences, HMAC-SHA256 webhooks, public status pages | Password reset emails (`RESEND_API_KEY`), GitHub OAuth (`GITHUB_CLIENT_ID`), & OTLP metrics forwarding (`GRAFANA_OTLP_URL`) activate once secrets are set |

---

## Monorepo Layout

```text
apps/
  web/        Next.js 15 App Router frontend (Vercel)
  worker/     Cloudflare Worker edge API + Cron prober + alert evaluator (Hono + Drizzle)
  api/        Self-hosted Fastify API + Drizzle migrations (apps/api/src/db/migrations)
packages/
  contracts/  Shared Zod schemas, constants, quotas, and PromQL step helpers
  sdk/        Zero-dependency @stratapulse/sdk logging & telemetry client
  mcp/        Zero-dependency @stratapulse/mcp local stdio MCP bridge
  config/     Shared TypeScript base configuration
telemetry/
  prober/     Local fault-injectable HTTP probe target harness
  simulator/  Local OTLP traffic & structured log generator
tests/
  unit/       Core logic unit tests (alert FSM, step calc, tenant queries, ring buffer, SSRF)
  integration/ End-to-end local stack verifier
  e2e/        Standalone Playwright Chromium FPS benchmark harness
docs/         Architecture, runbook, benchmarks, ADRs, and deployment guides
infra/        Docker Compose stack, Prometheus, Loki, and OTel Collector configs
```

---

## Local Quickstart

```powershell
pnpm install
pnpm --filter @stratapulse/contracts build
pnpm --filter @stratapulse/sdk build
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

### Verification & CI

Every push and PR to `main` runs [`.github/workflows/ci.yml`](./.github/workflows/ci.yml):

```powershell
pnpm install --frozen-lockfile
pnpm --filter @stratapulse/contracts build
pnpm --filter @stratapulse/sdk build
pnpm --filter @stratapulse/mcp build
pnpm -r typecheck
pnpm --filter @stratapulse/api exec tsx --test ../../tests/unit/core.test.ts
pnpm --filter @stratapulse/api build
pnpm --filter @stratapulse/worker build
pnpm --filter @stratapulse/web build
```

To measure real browser frame pacing on `/app`:

```powershell
pnpm add -D playwright
pnpm exec playwright install chromium
$env:TARGET_URL = "https://strata-pulse-mu.vercel.app"
pnpm --filter @stratapulse/api exec tsx ../../tests/e2e/fps-benchmark.ts
```

### Optional Worker Secrets

Set via `pnpm --filter @stratapulse/worker exec wrangler secret put <NAME>`:

| Secret | Purpose |
| :--- | :--- |
| `DATABASE_URL`, `WEB_ORIGIN` | Neon Postgres connection string & allowed frontend origin |
| `GRAFANA_PROM_URL`, `GRAFANA_PROM_USER`, `GRAFANA_PROM_TOKEN` | Grafana Cloud Prometheus query/eval credentials |
| `GRAFANA_LOKI_URL`, `GRAFANA_LOKI_USER`, `GRAFANA_LOKI_TOKEN` | Grafana Cloud Loki push/query credentials |
| `GRAFANA_OTLP_URL`, `GRAFANA_OTLP_AUTH` | *(Optional)* Enables `POST /api/ingest/metrics` forwarding |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | *(Optional)* Enables password reset email delivery via Resend |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | *(Optional)* Enables GitHub OAuth sign-in |

---

## Documentation

- [Architecture](./docs/architecture.md)
- [Cloudflare Free Deployment Guide](./docs/deploy-cloudflare-free.md)
- [General Deployment Guide](./docs/deploy.md)
- [Runbook & Demo Script](./docs/runbook.md)
- [Benchmark Method & Results](./docs/benchmark-method.md)
- [ADRs (`docs/adrs/`)](./docs/adrs/001-uplot-over-echarts.md)
