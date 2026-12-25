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
  attrs: Array<{ key: string; value: Record<string, unknown> }> | undefined
): Array<{ key: string; value: Record<string, unknown> }> {
  return (attrs ?? []).map((a) =>
    SENSITIVE_ATTRS.has(a.key.toLowerCase())
      ? { key: a.key, value: { stringValue: "[REDACTED]" } }
      : a
  );
}
