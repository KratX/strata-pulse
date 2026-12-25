"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { ProbeHistoryPoint } from "@stratapulse/contracts";
import { BrandMark } from "@/components/BrandMark";
import { UptimeBars } from "@/components/UptimeBars";

interface PublicStatusResponse {
  workspace: { name: string; slug: string };
  overall: "operational" | "degraded" | "major_outage";
  services: Array<{
    id: string;
    name: string;
    slug: string;
    environment: string;
    status: "operational" | "degraded" | "outage" | "no_data";
    availability: number | null;
    lastLatencyMs: number | null;
    lastCheckedAt: string | null;
    history: ProbeHistoryPoint[];
  }>;
  incidents: Array<{
    id: string;
    severity: "warning" | "critical";
    status: "open" | "acknowledged" | "resolved";
    summary: string;
    startedAt: string;
    resolvedAt: string | null;
  }>;
  generatedAt: string;
}

export default function PublicStatusPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? "";
  const [data, setData] = useState<PublicStatusResponse | null>(null);
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    if (!slug) return;
    const res = await fetch(`/api/public/status/${encodeURIComponent(slug)}`);
    if (res.status === 404 || res.status === 400) {
      setNotFound(true);
      return;
    }
    if (res.ok) {
      setData((await res.json()) as PublicStatusResponse);
    }
  }, [slug]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (notFound) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[var(--paper)] px-6 text-center text-[var(--ink)]">
        <BrandMark className="h-8 w-8 text-[var(--ink)]" />
        <h1 className="ts-title text-3xl">Status page not found</h1>
        <p className="text-sm text-[var(--ink-muted)]">No workspace matches &ldquo;{slug}&rdquo;.</p>
        <Link href="/" className="ts-button-secondary">
          Back to StrataPulse
        </Link>
      </main>
    );
  }

  const bannerStyle =
    data?.overall === "major_outage"
      ? "border-[rgba(216,101,101,0.45)] bg-[rgba(216,101,101,0.1)] text-[#f5c2c2]"
      : data?.overall === "degraded"
        ? "border-[rgba(212,155,66,0.45)] bg-[rgba(212,155,66,0.1)] text-[#edd09d]"
        : "border-[rgba(70,168,122,0.4)] bg-[rgba(70,168,122,0.1)] text-[#8fd4b2]";

  const bannerText =
    data?.overall === "major_outage"
      ? "Service disruption detected"
      : data?.overall === "degraded"
        ? "Partial performance degradation"
        : "All monitored systems operational";

  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <header className="border-b border-[var(--hairline)] bg-[#090e15]">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-5 w-5 text-[var(--ink)]" />
            <span className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
              {data?.workspace.name ?? slug}
            </span>
          </div>
          <Link href="/" className="text-xs text-[var(--ink-faint)] hover:text-[var(--ink)]">
            Powered by StrataPulse
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-8 px-6 py-12">
        <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-4 ${bannerStyle}`}>
          <div className="flex items-center gap-2.5">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                data?.overall === "major_outage"
                  ? "bg-[var(--err)]"
                  : data?.overall === "degraded"
                    ? "bg-[var(--warn)]"
                    : "sp-live-dot bg-[var(--ok)]"
              }`}
            />
            <span className="text-base font-medium">{data ? bannerText : "Loading status..."}</span>
          </div>
          {data ? (
            <span className="font-mono text-xs opacity-80">
              Updated {new Date(data.generatedAt).toLocaleTimeString()}
            </span>
          ) : null}
        </div>

        <section className="sp-card divide-y divide-[var(--hairline)] overflow-hidden">
          {!data ? (
            <div className="px-5 py-8 text-center text-xs text-[var(--ink-faint)]">
              Checking service status...
            </div>
          ) : data.services.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-[var(--ink-faint)]">
              No public services configured yet.
            </div>
          ) : (
            data.services.map((svc) => (
              <div key={svc.id} className="space-y-2.5 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-[var(--ink)]">{svc.name}</span>
                    <span className="rounded border border-[var(--hairline)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-faint)]">
                      {svc.environment}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-xs">
                    {svc.lastLatencyMs !== null ? (
                      <span className="text-[var(--ink-faint)]">{svc.lastLatencyMs} ms</span>
                    ) : null}
                    {svc.availability !== null ? (
                      <span className="text-[var(--ink-muted)]">
                        {(svc.availability * 100).toFixed(2)}%
                      </span>
                    ) : null}
                    <span
                      className={
                        svc.status === "outage"
                          ? "text-[#f0a5a5]"
                          : svc.status === "degraded"
                            ? "text-[#edd09d]"
                            : svc.status === "operational"
                              ? "text-[#8fd4b2]"
                              : "text-[var(--ink-faint)]"
                      }
                    >
                      {svc.status.replace("_", " ")}
                    </span>
                  </div>
                </div>
                <UptimeBars history={svc.history} slots={30} heightClass="h-5" />
                <div className="flex justify-between text-[10px] text-[var(--ink-faint)]">
                  <span>Last 30 checks (24h)</span>
                  <span>
                    {svc.lastCheckedAt
                      ? `Last checked ${new Date(svc.lastCheckedAt).toLocaleTimeString()}`
                      : "Waiting for checks"}
                  </span>
                </div>
              </div>
            ))
          )}
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-medium text-[var(--ink)]">Recent incidents</h2>
          <div className="sp-card divide-y divide-[var(--hairline)]">
            {!data || data.incidents.length === 0 ? (
              <p className="px-5 py-6 text-center text-xs text-[var(--ink-faint)]">
                No incidents recorded.
              </p>
            ) : (
              data.incidents.map((inc) => (
                <div key={inc.id} className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-3.5 text-xs">
                  <div className="min-w-0">
                    <span
                      className={`mr-2 rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                        inc.status === "resolved"
                          ? "border-[rgba(70,168,122,0.4)] bg-[rgba(70,168,122,0.1)] text-[#8fd4b2]"
                          : "border-[rgba(216,101,101,0.45)] bg-[rgba(216,101,101,0.1)] text-[#f0a5a5]"
                      }`}
                    >
                      {inc.status}
                    </span>
                    <span className="break-words text-[var(--ink)]">{inc.summary}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-[var(--ink-faint)]">
                    {new Date(inc.startedAt).toLocaleString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
