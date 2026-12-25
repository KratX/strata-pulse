# ADR 006: Fast Alert Rules, Recovery Hysteresis & `eval_frozen`

- **Status:** Accepted
- **Date:** 2026-12-25

## Context
Evaluating alerts solely on `5m` recording rules delays detection well past the `<= 25s` demo goal. Resolving after a single healthy tick causes flapping, and resolving on Prometheus outages creates silent false greens.

## Decision
- Maintain **fast rules** (`30s` probe availability, `1m` error ratio) for alerting and **`5m` trend rules** for dashboard charts.
- Add `resolve_for_duration_seconds` hysteresis (`ok → pending → firing → resolving → ok`).
- Freeze rule state (`eval_frozen`) on `no_data` or Prometheus `eval_error` instead of auto-resolving open incidents.
