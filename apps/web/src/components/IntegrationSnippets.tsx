"use client";

import { useEffect, useState } from "react";

type Tab = "sdk" | "node" | "curl" | "python";

export function IntegrationSnippets({ activeKey }: { activeKey: string | null }) {
  const [tab, setTab] = useState<Tab>("sdk");
  const [origin, setOrigin] = useState("https://your-domain.com");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const keyDisplay = activeKey ?? "sp_live_YOUR_API_KEY";

  const snippets: Record<Tab, string> = {
    sdk: `import { createPulse } from "@stratapulse/sdk";

const pulse = createPulse({
  apiKey: "${keyDisplay}",
  endpoint: "${origin}",
  service: "my-website",
  environment: "prod",
  region: "us-east",
});

await pulse.info("Checkout succeeded", { status: 200, duration_ms: 42 });
const trackedFetch = pulse.wrapFetch(fetch);`,
    node: `await fetch("${origin}/api/ingest/logs", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: "Bearer ${keyDisplay}",
  },
  body: JSON.stringify({
    resourceLogs: [{
      resource: { attributes: [{ key: "service.name", value: { stringValue: "my-website" } }] },
      scopeLogs: [{
        logRecords: [{
          timeUnixNano: String(BigInt(Date.now()) * 1_000_000n),
          severityText: "info",
          body: { stringValue: JSON.stringify({ msg: "Checkout succeeded", status: 200, duration_ms: 42 }) },
          attributes: [
            { key: "service", value: { stringValue: "my-website" } },
            { key: "environment", value: { stringValue: "prod" } },
            { key: "region", value: { stringValue: "us-east" } },
            { key: "severity", value: { stringValue: "info" } },
          ],
        }],
      }],
    }],
  }),
});`,
    curl: `curl -X POST "${origin}/api/ingest/logs" \\
  -H "Authorization: Bearer ${keyDisplay}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "resourceLogs": [{
      "resource": { "attributes": [{ "key": "service.name", "value": { "stringValue": "my-website" } }] },
      "scopeLogs": [{ "logRecords": [{
        "timeUnixNano": "'"$(date +%s)"'000000000",
        "severityText": "info",
        "body": { "stringValue": "{\\"msg\\":\\"Hello from prod\\",\\"status\\":200}" },
        "attributes": [
          { "key": "service", "value": { "stringValue": "my-website" } },
          { "key": "environment", "value": { "stringValue": "prod" } },
          { "key": "region", "value": { "stringValue": "us-east" } },
          { "key": "severity", "value": { "stringValue": "info" } }
        ]
      }]}]
    }]
  }'`,
    python: `import json, time, requests

requests.post(
    "${origin}/api/ingest/logs",
    headers={"Authorization": "Bearer ${keyDisplay}"},
    json={
        "resourceLogs": [{
            "resource": {"attributes": [{"key": "service.name", "value": {"stringValue": "my-website"}}]},
            "scopeLogs": [{
                "logRecords": [{
                    "timeUnixNano": str(int(time.time() * 1e9)),
                    "severityText": "info",
                    "body": {"stringValue": json.dumps({"msg": "Order processed", "status": 200})},
                    "attributes": [
                        {"key": "service", "value": {"stringValue": "my-website"}},
                        {"key": "environment", "value": {"stringValue": "prod"}},
                        {"key": "region", "value": {"stringValue": "us-east"}},
                        {"key": "severity", "value": {"stringValue": "info"}},
                    ],
                }],
            }],
        }],
    },
    timeout=3,
)`,
  };

  async function copy() {
    await navigator.clipboard.writeText(snippets[tab]);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="mt-5 rounded-lg border border-slate-800 bg-[#040812]">
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
        <div className="flex gap-1">
          {(["sdk", "node", "curl", "python"] as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded px-2.5 py-1 text-[11px] font-medium uppercase ${
                tab === t ? "bg-sky-500/20 text-sky-200" : "text-slate-400 hover:text-white"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void copy()}
          className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
        >
          {copied ? "Copied!" : "Copy snippet"}
        </button>
      </div>
      <pre
        key={tab}
        className="sp-panel-open whitespace-pre-wrap break-all p-4 font-mono text-[11px] leading-relaxed text-sky-200 sm:break-words"
      >
        {snippets[tab]}
      </pre>
    </div>
  );
}
