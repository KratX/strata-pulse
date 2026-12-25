# ADR 003: Prometheus Scrape Model Over Remote Write

- **Status:** Accepted
- **Date:** 2026-12-25

## Context
Metrics pass through the OpenTelemetry Collector before landing in Prometheus. Two paths exist: Collector remote-write push or Prometheus scraping the Collector's `:8889` exporter.

## Decision
Use **Prometheus scraping `:8889` every `5s`** with `resource_to_telemetry_conversion: { enabled: true }`.

## Consequences
- Zero experimental flags needed on Prometheus.
- Deterministic scrape health (`up` metric) and clean self-scraping of Collector `:8888` and Prometheus `:9090` for Pipeline Health.
