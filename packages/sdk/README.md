# `@stratapulse/sdk`

Zero-dependency server-side telemetry & structured logging client for StrataPulse.

## Usage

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

try {
  // ...
} catch (err) {
  await pulse.captureError(err, { route: "/api/checkout" });
}

// Automatically log slow (>=1500ms) or failing (4xx/5xx) outbound HTTP calls
const trackedFetch = pulse.wrapFetch(fetch);
await trackedFetch("https://api.example.com/health");
```

## Notes

- **Server-side only:** Never embed your `sp_live_` key in browser JavaScript.
- **Secret redaction:** StrataPulse automatically redacts sensitive fields (`authorization`, `cookie`, `password`, `token`, `api_key`, `secret`) before writing logs to Loki.
- **Batching:** Set `maxBatchSize` (e.g. `20`) and `flushIntervalMs` (e.g. `2000`) for batched writes, and call `await pulse.flush()` before shutdown.
