# ADR 002: Single Multiplexed SSE Stream Over WebSockets

- **Status:** Accepted
- **Date:** 2026-12-25

## Context
Telemetry streaming (`metrics`, `logs`, `incident`, `pipeline`, `dropped`, `heartbeat`) is unidirectional (server → browser). Opening two separate SSE streams per tab can exhaust the HTTP/1.1 6-connection per-origin limit during local dev.

## Decision
Multiplex all live events onto a single **`GET /api/stream`** SSE endpoint per tab.

## Consequences
- Avoids socket exhaustion, works natively with `HttpOnly` cookies & CSP, and gives one reconnect/backoff state machine.
- Requires explicit `X-Accel-Buffering: no` and `15s` heartbeats behind reverse proxies.
- Bidirectional interactive features (if added later) can revisit WebSockets.
