# StrataPulse Architecture

This document mirrors the implemented **v2.1 Blueprint** across all 7 phases.

## High-Level Data Flow

```text
telemetry/simulator (SIM_SEED=42) ──┐
                                    ├── OTLP/HTTP :4318 ──> OTel Collector
telemetry/prober (HTTP checks)   ───┘                        │  • memory_limiter
                                                             │  • transform/redact (OTTL)
                                                             │  • batch
                                        ┌────────────────────┴────────────────────┐
                                        ▼                                         ▼
                             Prometheus :9090 (5s scrape :8889)        Loki :3100 (/otlp)
                             • Self-scrapes :8888 & :9090              • auth_enabled=true
                             • Fast rules (30s/1m) & 5m trends         • X-Scope-OrgID: demo
                                        │                              • 72h retention
                                        └──────────────┬───────────────┘
                                                       ▼
                           apps/api (Fastify + Drizzle + PostgreSQL 16)
                           • Opaque DB sessions, CSRF, Origin, RBAC
                           • Single-flight TTL cache + dynamic step calc
                           • Single multiplexed SSE hub (/api/stream)
                           • Alert Evaluator worker (15s tick, hysteresis, eval_frozen)
                                                       │
                                                       ▼
                           apps/web (Next.js App Router + uPlot Canvas2D)
                           • Synced URL filters, rAF-batched canvas updates
                           • Virtualized log explorer (XSS-safe plain text)
                           • Pipeline Health drawer (self-observability)
```

## Key Invariants

- **Pre-storage redaction:** OTTL `transform/redact` scrubs JSON body fields and attributes matching `authorization`, `cookie`, `set-cookie`, `password`, `token`, `api_key`, and `secret` before hitting Loki.
- **No raw PromQL/LogQL:** Every query is built server-side via `apps/api/src/lib/query-builders.ts` and strictly scoped to `workspace_id`.
- **Idempotent incident dedup:** PostgreSQL partial unique index `idx_incidents_active_dedup` prevents duplicate active incidents under concurrent evaluator ticks.
- **No false greens:** Prometheus outage or `no_data` freezes alert state (`eval_frozen`) instead of auto-resolving open incidents.
- **Graceful degradation:** Loki down leaves metrics & incidents healthy; Prometheus down leaves logs streaming; slow SSE consumers drop oldest lines from a 500-line ring buffer and emit `event: dropped`.
