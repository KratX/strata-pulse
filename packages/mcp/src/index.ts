#!/usr/bin/env node
import readline from "node:readline";

const apiKey = (process.env.STRATAPULSE_API_KEY ?? "").trim();
const baseUrl = (
  process.env.STRATAPULSE_URL ?? "https://stratapulse-api.kartikrawat9.workers.dev"
)
  .trim()
  .replace(/\/+$/, "");
const mcpUrl = baseUrl.endsWith("/api/mcp") ? baseUrl : `${baseUrl}/api/mcp`;
const rawTimeout = Number(process.env.STRATAPULSE_TIMEOUT_MS ?? 15_000);
const timeoutMs = Number.isFinite(rawTimeout)
  ? Math.max(2_000, Math.min(30_000, rawTimeout))
  : 15_000;

if (!apiKey.startsWith("sp_live_")) {
  process.stderr.write(
    "[stratapulse-mcp] Error: set STRATAPULSE_API_KEY to a valid workspace key (sp_live_...).\n"
  );
  process.exit(1);
}

function writeOut(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function forwardLine(line: string): Promise<void> {
  let parsed: { id?: string | number | null; method?: string };
  try {
    parsed = JSON.parse(line) as { id?: string | number | null; method?: string };
  } catch {
    writeOut({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }

  const isNotification =
    !Array.isArray(parsed) &&
    (parsed.id === undefined ||
      (typeof parsed.method === "string" && parsed.method.startsWith("notifications/")));

  try {
    const res = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(parsed),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 202 || res.status === 204 || isNotification) {
      await res.body?.cancel().catch(() => {});
      return;
    }

    const text = await res.text();
    if (!res.ok) {
      if (isNotification) return;
      writeOut({
        jsonrpc: "2.0",
        id: Array.isArray(parsed) ? null : (parsed.id ?? null),
        error: {
          code: res.status === 401 ? -32001 : res.status === 429 ? -32029 : -32000,
          message: `StrataPulse MCP HTTP ${res.status}: ${text.slice(0, 300)}`,
        },
      });
      return;
    }

    if (text.trim()) {
      process.stdout.write(`${text.trim()}\n`);
    }
  } catch (err) {
    if (isNotification) return;
    writeOut({
      jsonrpc: "2.0",
      id: Array.isArray(parsed) ? null : (parsed.id ?? null),
      error: {
        code: -32000,
        message: err instanceof Error ? err.message : "Failed to reach StrataPulse MCP endpoint",
      },
    });
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

// Serialize requests subtly or handle concurrently; MCP clients correlate via JSON-RPC `id`.
const pending = new Set<Promise<void>>();
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  const p = forwardLine(trimmed).finally(() => pending.delete(p));
  pending.add(p);
});

rl.on("close", () => {
  Promise.allSettled(Array.from(pending)).finally(() => {
    process.exit(0);
  });
});
