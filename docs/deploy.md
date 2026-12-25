# Deploying StrataPulse as a Hosted SaaS Website

This guide deploys the full StrataPulse stack (`caddy` HTTPS, `web`, `api` + Alert Evaluator + real URL Uptime Prober, `otel-collector`, `prometheus`, `loki`, `postgres`) on any Linux server with a custom domain.

## 1. Server Requirements

- **Ubuntu 22.04 / 24.04 VPS** (Hetzner, DigitalOcean, AWS Lightsail, Linode, etc.)
- **Recommended specs:** `2 vCPU`, `4 GB RAM`, `40 GB SSD`
- **DNS:** Point an `A` record for `pulse.yourdomain.com` to your server's public IPv4 address
- **Firewall:** Allow inbound TCP `80`, `443` (and `22` for SSH). Do **not** expose `5432`, `9090`, `3100`, or `4318` — all internal stores stay private on Docker's `prod_net`.

## 2. Configure Production Environment

```bash
git clone <your-repo-url> stratapulse
cd stratapulse
cp infra/.env.prod.example infra/.env.prod
```

Edit `infra/.env.prod` and set:
- `DOMAIN=pulse.yourdomain.com`
- `WEB_ORIGIN=https://pulse.yourdomain.com`
- Strong `POSTGRES_PASSWORD` (e.g., `openssl rand -hex 24`)
- Strong `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`

## 3. Build & Launch

```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d --build
```

- `api` automatically runs versioned SQL migrations (`node apps/api/dist/db/migrate.js`) on startup before binding.
- `caddy` automatically provisions and renews **Let's Encrypt HTTPS TLS certificates** and serves unbuffered SSE (`/api/stream` with `flush_interval -1`).

## 4. Seed Initial Demo Workspace (Optional)

If `DEMO_MODE=true`, seed the read-only demo workspace once:

```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod exec api node apps/api/dist/db/seed.js
```

## 5. Verify Production Health

```bash
curl -s https://pulse.yourdomain.com/readyz
```

Expected: `{"status":"ok",...,"checks":{"postgres":"up","prometheus":"up","loki":"up"}}`.

## 6. Connect Real Websites

1. Open `https://pulse.yourdomain.com/signup` to create your own workspace and copy your `sp_live_...` API key.
2. Add your website under **`/app/services`** and create a **real public HTTPS probe** (e.g. `https://my-site.com/health`) — the DB-backed Uptime Prober checks it automatically every interval and alerts if it goes down. *(Private/loopback/metadata IPs are blocked by the SSRF guard.)*
3. Copy the ready-to-run **Node / curl / Python** snippet from **`/app/settings`** to stream logs & telemetry from your backend.

## 7. Updating & Backups

```bash
# Update
git pull
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d --build

# Backup PostgreSQL
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod exec -T postgres \
  pg_dump -U stratapulse stratapulse > backup-$(date +%F).sql
```
