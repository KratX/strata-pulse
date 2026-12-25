import http from "node:http";
import crypto from "node:crypto";
import { REGIONS, type Region } from "@stratapulse/contracts";

const PORT = Number(process.env.PROBER_CONTROL_PORT ?? 4400);
const OTEL_HTTP_ENDPOINT = process.env.OTEL_HTTP_ENDPOINT ?? "http://127.0.0.1:4318";
const WORKSPACE_ID = process.env.WORKSPACE_SLUG ?? "demo";
const ENVIRONMENT = "prod";
const PROBE_INTERVAL_MS = Number(process.env.PROBE_INTERVAL_MS ?? 5000);
const PROBE_TIMEOUT_MS = Number(process.env.PROBE_TIMEOUT_MS ?? 1500);

interface FaultProfile {
  region: Region;
  mode: "timeout" | "error_503" | "latency_spike";
  expiresAtMs: number;
}

const activeFaults = new Map<Region, FaultProfile>();

function getActiveFault(region: Region): FaultProfile | null {
  const f = activeFaults.get(region);
  if (!f) return null;
  if (Date.now() >= f.expiresAtMs) {
    activeFaults.delete(region);
    return null;
  }
  return f;
}

function listActiveFaults() {
  const list: Array<{ region: Region; mode: string; expiresAt: string }> = [];
  for (const r of REGIONS) {
    const f = getActiveFault(r);
    if (f) {
      list.push({
        region: f.region,
        mode: f.mode,
        expiresAt: new Date(f.expiresAtMs).toISOString(),
      });
    }
  }
  return list;
}

// Local regional HTTP target + internal fault-control server bound to 127.0.0.1
const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);

  if (req.method === "GET" && url.pathname === "/control/faults") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ faults: listActiveFaults() }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/control/fault") {
    let raw = "";
    let tooLarge = false;
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 16_384) {
        tooLarge = true;
        res.writeHead(413, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "payload_too_large" }));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (tooLarge) return;
      try {
        const body = JSON.parse(raw) as {
          region: Region;
          mode: "timeout" | "error_503" | "latency_spike" | "clear";
          durationSeconds?: number;
        };
        if (!REGIONS.includes(body.region)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_region" }));
          return;
        }
        if (body.mode === "clear") {
          activeFaults.delete(body.region);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, faults: listActiveFaults() }));
          return;
        }
        const parsedDur = Number(body.durationSeconds ?? 60);
        const durSec = Number.isFinite(parsedDur) ? Math.min(90, Math.max(15, parsedDur)) : 60;
        const profile: FaultProfile = {
          region: body.region,
          mode: body.mode,
          expiresAtMs: Date.now() + durSec * 1000,
        };
        activeFaults.set(body.region, profile);
        console.log(`[target] fault enabled region=${body.region} mode=${body.mode} dur=${durSec}s`);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, fault: { ...profile, expiresAt: new Date(profile.expiresAtMs).toISOString() }, faults: listActiveFaults() }));
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_json" }));
      }
    });
    return;
  }

  const healthMatch = url.pathname.match(/^\/regions\/([^/]+)\/health$/);
  if (req.method === "GET" && healthMatch) {
    const region = healthMatch[1] as Region;
    if (!REGIONS.includes(region)) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unknown_region" }));
      return;
    }
    const fault = getActiveFault(region);
    if (fault?.mode === "timeout") {
      // Intentionally exceed client timeout to exercise real TCP abort
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(504, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "timeout", region }));
        }
      }, PROBE_TIMEOUT_MS + 1200);
      return;
    }
    if (fault?.mode === "error_503") {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "unavailable", region }));
      return;
    }
    const baseDelayMs =
      region === "us-east" ? 18 : region === "us-west" ? 32 : region === "eu-central" ? 48 : 72;
    const extraDelay = fault?.mode === "latency_spike" ? 650 : 0;
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", region }));
    }, baseDelayMs + extraDelay);
    return;
  }

  res.writeHead(404);
  res.end();
});

function strAttr(key: string, value: string) {
  return { key, value: { stringValue: value } };
}

function nowNano(): string {
  return `${BigInt(Date.now()) * 1_000_000n}`;
}

async function runProbeCycle(): Promise<void> {
  const timeUnixNano = nowNano();
  const successPoints: Array<Record<string, unknown>> = [];
  const durationPoints: Array<Record<string, unknown>> = [];
  const logRecords: Array<Record<string, unknown>> = [];

  await Promise.all(
    REGIONS.map(async (region) => {
      const probeId = `prb_${region.replace("-", "_")}`;
      const start = performance.now();
      let ok = 0;
      let status = 0;
      let errMsg: string | null = null;

      try {
        const res = await fetch(`http://127.0.0.1:${PORT}/regions/${region}/health`, {
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        status = res.status;
        ok = res.status === 200 ? 1 : 0;
        if (!ok) errMsg = `Unexpected HTTP ${res.status}`;
      } catch (err) {
        status = 504;
        errMsg = err instanceof Error && err.name === "TimeoutError"
          ? `Probe timed out after ${PROBE_TIMEOUT_MS}ms`
          : "Probe network error";
      }

      const durationSec = (performance.now() - start) / 1000;
      const attrs = [
        strAttr("workspace_id", WORKSPACE_ID),
        strAttr("service", "api-gateway"),
        strAttr("environment", ENVIRONMENT),
        strAttr("region", region),
        strAttr("probe_id", probeId),
      ];

      successPoints.push({
        attributes: attrs,
        timeUnixNano,
        asDouble: ok,
      });

      durationPoints.push({
        attributes: attrs,
        timeUnixNano,
        asDouble: Number(durationSec.toFixed(4)),
      });

      if (!ok || durationSec > 0.4) {
        logRecords.push({
          timeUnixNano,
          severityNumber: ok ? 13 : 17,
          severityText: ok ? "warn" : "error",
          body: {
            stringValue: JSON.stringify({
              ts: new Date().toISOString(),
              event_id: `evt_${crypto.randomBytes(6).toString("hex")}`,
              msg: errMsg ?? `Slow regional probe response (${Math.round(durationSec * 1000)}ms)`,
              duration_ms: Math.round(durationSec * 1000),
              status,
              probe_id: probeId,
              source: "prober",
            }),
          },
          attributes: [
            strAttr("workspace_id", WORKSPACE_ID),
            strAttr("service", "api-gateway"),
            strAttr("environment", ENVIRONMENT),
            strAttr("region", region),
            strAttr("severity", ok ? "warn" : "error"),
          ],
        });
      }
    })
  );

  const metricsPayload = {
    resourceMetrics: [
      {
        resource: { attributes: [strAttr("service.name", "stratapulse-prober")] },
        scopeMetrics: [
          {
            scope: { name: "stratapulse.prober", version: "0.1.0" },
            metrics: [
              {
                name: "probe_success",
                gauge: { dataPoints: successPoints },
              },
              {
                name: "probe_duration_seconds",
                unit: "s",
                gauge: { dataPoints: durationPoints },
              },
            ],
          },
        ],
      },
    ],
  };

  await fetch(`${OTEL_HTTP_ENDPOINT}/v1/metrics`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(metricsPayload),
    signal: AbortSignal.timeout(3000),
  }).catch((e) => console.warn("[prober] metric push failed:", e));

  if (logRecords.length > 0) {
    const logsPayload = {
      resourceLogs: [
        {
          resource: {
            attributes: [
              strAttr("service.name", "stratapulse-prober"),
              strAttr("workspace_id", WORKSPACE_ID),
              strAttr("environment", ENVIRONMENT),
            ],
          },
          scopeLogs: [{ scope: { name: "stratapulse.prober", version: "0.1.0" }, logRecords }],
        },
      ],
    };
    await fetch(`${OTEL_HTTP_ENDPOINT}/v1/logs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(logsPayload),
      signal: AbortSignal.timeout(3000),
    }).catch((e) => console.warn("[prober] log push failed:", e));
  }
}

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[prober] regional target & control server on http://127.0.0.1:${PORT}`);
  void runProbeCycle();
  setInterval(() => {
    void runProbeCycle();
  }, PROBE_INTERVAL_MS);
});
