# ADR 001: uPlot Over Apache ECharts for Live Time-Series

- **Status:** Accepted
- **Date:** 2026-12-25

## Context
StrataPulse targets sustained **60 FPS** Canvas2D pan/zoom/hover and live telemetry updates under continuous streaming.

## Decision
Use **uPlot** for live time-series lines (`p50`/`p95`/`p99`, throughput, error rate) plus a lightweight snapshot bucket histogram bar chart.

## Consequences
- ~50 KB gzipped footprint and minimal main-thread overhead during `requestAnimationFrame` flushes.
- Full log-scale latency heatmaps are explicitly deferred past MVP to avoid scope creep.
