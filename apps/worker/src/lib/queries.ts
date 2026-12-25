import type { Environment, Region, Severity } from "@stratapulse/contracts";

export function escapeLabel(raw: string): string {
  return raw.replace(/[\x00-\x1f\x7f]/g, "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function selector(labels: Record<string, string | undefined>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(labels)) {
    if (!v) continue;
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k)) throw new Error(`Invalid label: ${k}`);
    parts.push(`${k}="${escapeLabel(v)}"`);
  }
  return `{${parts.join(",")}}`;
}

export function logqlForTenant(params: {
  workspaceSlug: string;
  environment?: Environment;
  service?: string;
  region?: Region;
  severity?: Severity;
  search?: string;
}): string {
  const base = selector({
    workspace_id: params.workspaceSlug,
    environment: params.environment,
    service: params.service,
    region: params.region,
    severity: params.severity,
  });
  const q = params.search?.trim();
  return q ? `${base} |= "${escapeLabel(q.slice(0, 128))}"` : base;
}
