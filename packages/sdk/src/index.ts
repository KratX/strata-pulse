export type PulseSeverity = "debug" | "info" | "warn" | "error";
export type PulseEnvironment = "prod" | "staging";
export type PulseRegion = "us-east" | "us-west" | "eu-central" | "ap-south";

export interface PulseConfig {
  /** Workspace ingest key (`sp_live_...`). Keep server-side only. */
  apiKey: string;
  /** StrataPulse base origin, e.g. `https://strata-pulse-mu.vercel.app`. */
  endpoint: string;
  /** Service slug (lowercase alphanumeric + hyphens). */
  service: string;
  environment?: PulseEnvironment;
  region?: PulseRegion;
  /** Optional custom fetch implementation (defaults to global `fetch`). */
  fetchImpl?: typeof fetch;
  /** Request timeout in ms (default 3000). */
  timeoutMs?: number;
  /** Swallow network failures so telemetry never breaks app traffic (default true). */
  silent?: boolean;
  /** Maximum records to buffer before auto-flushing (default 20). */
  maxBatchSize?: number;
  /** Optional flush interval in ms when using batched writes (disabled when 0). */
  flushIntervalMs?: number;
}

export interface PulseLogMeta {
  [key: string]: string | number | boolean | null | undefined;
}

interface QueuedRecord {
  timeUnixNano: string;
  severityText: PulseSeverity;
  body: { stringValue: string };
  attributes: Array<{ key: string; value: { stringValue: string } }>;
}

export interface PulseClient {
  log(severity: PulseSeverity, msg: string, meta?: PulseLogMeta): Promise<boolean>;
  debug(msg: string, meta?: PulseLogMeta): Promise<boolean>;
  info(msg: string, meta?: PulseLogMeta): Promise<boolean>;
  warn(msg: string, meta?: PulseLogMeta): Promise<boolean>;
  error(msg: string, meta?: PulseLogMeta): Promise<boolean>;
  captureError(err: unknown, meta?: PulseLogMeta): Promise<boolean>;
  wrapFetch<T extends typeof fetch>(fn: T): T;
  flush(): Promise<boolean>;
}

function nowUnixNano(): string {
  return (BigInt(Date.now()) * 1_000_000n).toString();
}

function slugifyService(raw: string): string {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return s || "app";
}

function buildOtlpPayload(service: string, records: QueuedRecord[]) {
  return {
    resourceLogs: [
      {
        resource: {
          attributes: [{ key: "service.name", value: { stringValue: service } }],
        },
        scopeLogs: [{ logRecords: records }],
      },
    ],
  };
}

/**
 * Create a lightweight, zero-dependency StrataPulse server-side telemetry client.
 * Sends OTLP/HTTP JSON log payloads directly to `POST <endpoint>/api/ingest/logs`.
 */
export function createPulse(config: PulseConfig): PulseClient {
  const baseUrl = config.endpoint.replace(/\/+$/, "");
  const ingestUrl = `${baseUrl}/api/ingest/logs`;
  const service = slugifyService(config.service);
  const environment: PulseEnvironment = config.environment ?? "prod";
  const region: PulseRegion = config.region ?? "us-east";
  const timeoutMs = Math.max(250, Math.min(15_000, config.timeoutMs ?? 3_000));
  const silent = config.silent ?? true;
  const maxBatchSize = Math.max(1, Math.min(200, config.maxBatchSize ?? 1));
  const fetchFn = config.fetchImpl ?? globalThis.fetch;

  const queue: QueuedRecord[] = [];
  const maxQueueSize = 500;
  let inFlight: Promise<boolean> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function sendRecords(records: QueuedRecord[]): Promise<{ ok: boolean; transient: boolean }> {
    if (records.length === 0) return { ok: true, transient: false };
    try {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const t = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const res = await fetchFn(ingestUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify(buildOtlpPayload(service, records)),
          signal: controller?.signal,
        });
        if (!res.ok && !silent) {
          throw new Error(`StrataPulse ingest failed with HTTP ${res.status}`);
        }
        const transient = !res.ok && (res.status >= 500 || res.status === 429);
        return { ok: res.ok, transient };
      } finally {
        if (t !== null) clearTimeout(t);
      }
    } catch (err) {
      if (!silent) throw err;
      return { ok: false, transient: true };
    }
  }

  async function flush(): Promise<boolean> {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (inFlight) {
      await inFlight.catch(() => false);
    }
    if (queue.length === 0) return true;
    const batch = queue.splice(0, queue.length);
    inFlight = sendRecords(batch)
      .then((res) => {
        if (!res.ok && res.transient && silent) {
          // Requeue only transient errors (5xx/429/network); never snowball permanent 4xx.
          const merged = [...batch, ...queue];
          queue.length = 0;
          queue.push(...merged.slice(Math.max(0, merged.length - maxQueueSize)));
        }
        return res.ok;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  }

  function scheduleFlush(): void {
    const interval = config.flushIntervalMs ?? 0;
    if (interval <= 0 || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, interval);
    if (typeof timer === "object" && timer !== null && "unref" in timer) {
      (timer as { unref?: () => void }).unref?.();
    }
  }

  async function log(severity: PulseSeverity, msg: string, meta?: PulseLogMeta): Promise<boolean> {
    // Spread meta first so callers cannot accidentally overwrite reserved ts/msg fields.
    const payload: Record<string, unknown> = {
      ...(meta ?? {}),
      ts: new Date().toISOString(),
      msg,
    };
    const record: QueuedRecord = {
      timeUnixNano: nowUnixNano(),
      severityText: severity,
      body: { stringValue: JSON.stringify(payload) },
      attributes: [
        { key: "service", value: { stringValue: service } },
        { key: "environment", value: { stringValue: environment } },
        { key: "region", value: { stringValue: region } },
        { key: "severity", value: { stringValue: severity } },
      ],
    };
    queue.push(record);
    if (queue.length >= maxBatchSize) {
      return flush();
    }
    scheduleFlush();
    return true;
  }

  async function captureError(err: unknown, meta?: PulseLogMeta): Promise<boolean> {
    const message = err instanceof Error ? err.message : String(err);
    const name = err instanceof Error ? err.name : "Error";
    const stack = err instanceof Error && err.stack ? err.stack.split("\n").slice(0, 6).join("\n") : undefined;
    return log("error", message, {
      ...(meta ?? {}),
      error_name: name,
      ...(stack ? { stack } : {}),
    });
  }

  function wrapFetch<T extends typeof fetch>(fn: T): T {
    const wrapped = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const start = Date.now();
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      let host = urlStr;
      try {
        host = new URL(urlStr).origin + new URL(urlStr).pathname;
      } catch {
        // leave as-is
      }
      const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
      try {
        const res = await fn(input, init);
        const durationMs = Date.now() - start;
        if (res.status >= 400 || durationMs >= 1500) {
          void log(res.status >= 500 ? "error" : "warn", `${method} ${host} -> ${res.status}`, {
            status: res.status,
            duration_ms: durationMs,
            method,
          });
        }
        return res;
      } catch (err) {
        const durationMs = Date.now() - start;
        void captureError(err, { duration_ms: durationMs, method, target: host });
        throw err;
      }
    }) as T;
    return wrapped;
  }

  return {
    log,
    debug: (msg, meta) => log("debug", msg, meta),
    info: (msg, meta) => log("info", msg, meta),
    warn: (msg, meta) => log("warn", msg, meta),
    error: (msg, meta) => log("error", msg, meta),
    captureError,
    wrapFetch,
    flush,
  };
}
