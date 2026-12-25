# Deploying StrataPulse for \$0/month (Cloudflare Workers + Vercel + Neon + Grafana Cloud)

Zero sleep, zero credit card for the serverless app stack, real HTTPS, real 1-minute URL uptime probing, and 14-day metrics/log retention.

```text
Browser ──> Vercel (apps/web, Next.js — $0)
              └─ same-origin rewrite /api/* ──> Cloudflare Workers (apps/worker, Hono — $0, never sleeps)
                                                  ├─ Cron (* * * * *) ──> Real HTTPS uptime probes + alert eval
                                                  ├─ Neon Postgres (Free HTTP driver — $0)
                                                  └─ Grafana Cloud Free (Prometheus + Loki, 14-day retention — $0)
```

---

## Step 1: Create Free Neon PostgreSQL Database

1. Sign up at [neon.tech](https://neon.tech) and create a free project (`stratapulse`).
2. Copy the pooled connection string (`postgresql://...?sslmode=require`).
3. Apply our SQL migrations from your computer:

```powershell
$env:DATABASE_URL="postgresql://YOUR_NEON_URL?sslmode=require"
pnpm db:migrate
```

*(Optionally run `pnpm db:seed` if you want the read-only Demo workspace pre-created — note the local seed hashes passwords with `scrypt`, whereas Worker signup/login uses Web Crypto `PBKDF2-SHA256`, so sign up via `/signup` for your real admin account!)*

---

## Step 2: Create Free Grafana Cloud Account (14-Day Retention)

1. Sign up at [grafana.com/products/cloud](https://grafana.com/products/cloud/) (drops cleanly to **Free Forever** after the 14-day Pro trial — no card required, **14-day retention**, 10k active metrics series, 50 GB logs/month).
2. Create an **Access Policy Token** with scopes: `metrics:read`, `metrics:write`, `logs:read`, `logs:write`.
3. Note these values from the Grafana Cloud Portal:
   - **Prometheus Query URL** (`https://prometheus-prod-XX.grafana.net/api/prom`) + **User ID**
   - **Loki URL** (`https://logs-prod-XX.grafana.net`) + **User ID**
   - *(Optional)* **OTLP Gateway URL** (`https://otlp-gateway-prod-XX.grafana.net/otlp`) + base64 `instanceId:token`

---

## Step 3: Deploy Backend to Cloudflare Workers (`apps/worker`)

```powershell
cd apps/worker
npx wrangler login
npx wrangler deploy
```

Then set your secrets (you only do this once):

```powershell
npx wrangler secret put DATABASE_URL
npx wrangler secret put WEB_ORIGIN           # e.g. https://stratapulse.vercel.app
npx wrangler secret put GRAFANA_PROM_URL
npx wrangler secret put GRAFANA_PROM_USER
npx wrangler secret put GRAFANA_PROM_TOKEN
npx wrangler secret put GRAFANA_LOKI_URL
npx wrangler secret put GRAFANA_LOKI_USER
npx wrangler secret put GRAFANA_LOKI_TOKEN
# Optional (for real probe_success & /api/ingest/metrics writes):
npx wrangler secret put GRAFANA_OTLP_URL
npx wrangler secret put GRAFANA_OTLP_AUTH
```

Copy your live Worker URL: `https://stratapulse-api.<your-subdomain>.workers.dev`.
Check it: `https://stratapulse-api.<your-subdomain>.workers.dev/readyz`.

> **Cron Trigger active automatically:** Every 1 minute (`* * * * *`), Cloudflare runs `scheduled()` to ping all enabled real HTTPS probes in Neon (SSRF-guarded) and evaluate alert rules — **zero sleep, 24/7 for \$0**.

---

## Step 4: Deploy Frontend to Vercel (`apps/web`)

1. Push your repo to GitHub.
2. Import it on [vercel.com](https://vercel.com) with:
   - **Root Directory:** `apps/web`
   - **Environment Variable:** `INTERNAL_API_URL` = `https://stratapulse-api.<your-subdomain>.workers.dev`
3. Deploy! Because `next.config.ts` rewrites `/api/*` → `INTERNAL_API_URL`, `HttpOnly` session cookies remain **first-party / same-origin** with zero CORS/third-party cookie headaches.
4. Update `WEB_ORIGIN` in Cloudflare Worker (`npx wrangler secret put WEB_ORIGIN`) to match your final Vercel URL (e.g. `https://stratapulse.vercel.app`).

---

## What Changed vs. Local Docker?
- **No self-hosted containers needed** — Neon + Grafana Cloud replace Postgres/Prometheus/Loki/OTel Collector.
- **Pre-storage secret redaction** runs inside `apps/worker/src/lib/redact.ts` before logs hit Grafana Cloud Loki.
- **`/api/stream`** emits a single-frame SSE snapshot with `retry: 5000` so the existing browser `EventSource` client auto-polls cleanly every 5s within Cloudflare Workers Free CPU limits.
- **Local Docker (`apps/api`)** remains completely untouched for local dev or VPS hosting.
