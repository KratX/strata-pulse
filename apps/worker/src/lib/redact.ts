const JSON_SECRET_RE =
  /"(authorization|cookie|set-cookie|password|token|api_key|secret)"\s*:\s*"[^"]*"/gi;
const KV_SECRET_RE =
  /(authorization|cookie|set-cookie|password|token|api_key|secret)\s*[:=]\s*(?:Bearer\s+)?[^\s",;}]+/gi;

const SENSITIVE_ATTRS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "password",
  "token",
  "api_key",
  "secret",
]);

/** Pre-storage secret redaction applied before logs leave Cloudflare Worker for Grafana Cloud Loki. */
export function redactLogBody(raw: string): string {
  return raw
    .replace(JSON_SECRET_RE, '"$1":"[REDACTED]"')
    .replace(KV_SECRET_RE, "$1=[REDACTED]");
}

export function redactAttributes(
  attrs: unknown
): Array<{ key: string; value: Record<string, unknown> }> {
  if (!Array.isArray(attrs)) return [];
  const out: Array<{ key: string; value: Record<string, unknown> }> = [];
  for (const raw of attrs) {
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as { key?: unknown; value?: unknown };
    if (typeof rec.key !== "string") continue;
    const val = rec.value && typeof rec.value === "object" ? (rec.value as Record<string, unknown>) : {};
    out.push(
      SENSITIVE_ATTRS.has(rec.key.toLowerCase())
        ? { key: rec.key, value: { stringValue: "[REDACTED]" } }
        : { key: rec.key, value: val }
    );
  }
  return out;
}
