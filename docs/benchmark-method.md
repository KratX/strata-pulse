# Benchmark Method & Recorded Results

> **What `60 FPS` measures:** Smooth **uPlot Canvas2D rendering, pan/zoom/hover, and live log tail flushing** while SSE updates stream continuously — *not* 60 Hz Prometheus scraping.

## Reproduction Protocol

1. Start the full stack (`pnpm compose:up`, `prober`, `simulator` with `SIM_SEED=42`, `api`, `web` built with `pnpm build`).
2. Run unit tests (`pnpm --filter @stratapulse/api exec tsx --test ../../tests/unit/core.test.ts`).
3. Run live integration tests (`pnpm --filter @stratapulse/api exec tsx ../../tests/integration/verify-stack.ts`).
4. Run 5-concurrent-client × 10-round API benchmarks (`n=50` per endpoint) and trigger `POST /api/demo/fault` (`eu-central`, `timeout`) to measure end-to-end detection lag.
5. *(Optional browser gate)* Run Playwright CDP frame pacing at `1440×900` both **unthrottled** and with **4× CPU throttling**.

## Measured Results (Recorded 2026-12-25)

| Gate | Target | Measured Result | Status |
| :--- | :--- | :--- | :--- |
| `/api/metrics/latency` (5 concurrent clients, `n=50`) | `p95 <= 150 ms` | `p50=6.1ms`, **`p95=9.2ms`**, `p99=11.1ms` | PASS |
| `/api/metrics/throughput` (5 concurrent clients, `n=50`) | `p95 <= 150 ms` | `p50=4.3ms`, **`p95=9.7ms`**, `p99=16.1ms` | PASS |
| `/api/logs` uncached (baseline before cache) | `p95 <= 150 ms` | `p50=22.3ms`, `p95=626ms`, `p99=670.9ms` | Bottleneck caught |
| `/api/logs` with `SingleFlightCache` (`2s` TTL, `n=50`) | `p95 <= 150 ms` | `p50=5.3ms`, **`p95=17.6ms`**, `p99=17.7ms` | PASS (**35× faster**) |
| Fault detection lag (`eu-central` timeout → incident row) | `<= 25 s` | **`20.1 s`** (`observed 50.0%` availability) | PASS |
| Alert Evaluator tick duration | low overhead | **`71 ms`** (`eval_status=ok`) | PASS |
| OTel Collector dropped metrics / logs | `0` | **`0` / `0`** (`scrapeLagSeconds=1.6s`) | PASS |
| Next.js `/` route bundle (incl. uPlot + SSE + Logs) | lean | **`44.3 kB`** (`147 kB` First Load JS) | PASS |
| Browser canvas FPS (unthrottled & `4×` CPU throttle) | `>= 58` / `>= 45 FPS` | *Not yet measured in Chromium Playwright* | Target (pending browser run) |

> **Metric integrity note:** Keep `60 FPS` labeled as a **target** until the Playwright Chromium frame-time trace is run and recorded above.
