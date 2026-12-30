import { and, eq } from "drizzle-orm";
import type { WorkerDb } from "../db.js";
import { notificationChannels, notificationDeliveries } from "../db.js";
import { validateProbeUrlEdge } from "./ssrf.js";

export interface NotificationPayload {
  eventType: "incident.opened" | "incident.resolved" | "test";
  workspaceName?: string;
  title: string;
  summary: string;
  severity?: "warning" | "critical" | "info";
  timestamp: string;
}

export function maskWebhookUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segs = parsed.pathname.split("/").filter(Boolean);
    const last = segs[segs.length - 1] ?? "";
    const suffix = last.length > 4 ? last.slice(-4) : "••••";
    return `${parsed.origin}/${segs[0] ?? "webhook"}/•••${suffix}`;
  } catch {
    return "•••";
  }
}

function buildBody(type: "discord" | "slack" | "webhook", payload: NotificationPayload): string {
  const color =
    payload.eventType === "incident.resolved"
      ? 0x46a87a
      : payload.severity === "critical"
        ? 0xd86565
        : payload.severity === "warning"
          ? 0xd49b42
          : 0x5ba4c7;

  if (type === "discord") {
    return JSON.stringify({
      embeds: [
        {
          title: payload.title,
          description: payload.summary,
          color,
          timestamp: payload.timestamp,
          footer: { text: "StrataPulse" },
        },
      ],
    });
  }

  if (type === "slack") {
    const emoji =
      payload.eventType === "incident.resolved"
        ? "✅"
        : payload.eventType === "test"
          ? "🔔"
          : "🚨";
    return JSON.stringify({
      text: `${emoji} *${payload.title}*\n${payload.summary}`,
    });
  }

  return JSON.stringify({
    source: "stratapulse",
    event: payload.eventType,
    severity: payload.severity ?? "info",
    title: payload.title,
    summary: payload.summary,
    timestamp: payload.timestamp,
  });
}

const textEnc = new TextEncoder();

async function signWebhookBody(secret: string, timestampSec: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    textEnc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, textEnc.encode(`${timestampSec}.${body}`));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function deliverToChannel(
  db: WorkerDb,
  channel: typeof notificationChannels.$inferSelect,
  payload: NotificationPayload
): Promise<{ ok: boolean; statusCode: number | null; errorMessage: string | null; durationMs: number }> {
  const ssrf = validateProbeUrlEdge(channel.webhookUrl);
  if (!ssrf.ok) {
    const errorMessage = `Blocked by SSRF policy: ${ssrf.reason}`;
    await db
      .insert(notificationDeliveries)
      .values({
        workspaceId: channel.workspaceId,
        channelId: channel.id,
        eventType: payload.eventType,
        statusCode: null,
        ok: false,
        errorMessage,
        durationMs: 0,
      })
      .catch(() => {});
    return { ok: false, statusCode: null, errorMessage, durationMs: 0 };
  }

  const t0 = performance.now();
  let statusCode: number | null = null;
  let ok = false;
  let errorMessage: string | null = null;

  try {
    const body = buildBody(channel.type, payload);
    const tsSec = String(Math.floor(Date.now() / 1000));
    const deliveryId = crypto.randomUUID();
    const signature = await signWebhookBody(channel.webhookUrl, tsSec, body);
    const res = await fetch(channel.webhookUrl, {
      method: "POST",
      redirect: "manual",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "StrataPulse-Notifier/1.0",
        "X-StrataPulse-Event": payload.eventType,
        "X-StrataPulse-Delivery": deliveryId,
        "X-StrataPulse-Timestamp": tsSec,
        "X-StrataPulse-Signature": `t=${tsSec},v1=${signature}`,
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    statusCode = res.status;
    ok = res.status >= 200 && res.status < 300;
    if (!ok) errorMessage = `HTTP ${res.status}`;
    await res.body?.cancel().catch(() => {});
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : "Delivery failed";
  }

  const durationMs = Math.max(0, Math.round(performance.now() - t0));
  await db
    .insert(notificationDeliveries)
    .values({
      workspaceId: channel.workspaceId,
      channelId: channel.id,
      eventType: payload.eventType,
      statusCode,
      ok,
      errorMessage,
      durationMs,
    })
    .catch(() => {});

  return { ok, statusCode, errorMessage, durationMs };
}

export async function dispatchWorkspaceNotifications(
  db: WorkerDb,
  workspaceId: string,
  payload: NotificationPayload
): Promise<void> {
  try {
    const channels = await db
      .select()
      .from(notificationChannels)
      .where(and(eq(notificationChannels.workspaceId, workspaceId), eq(notificationChannels.enabled, true)));

    const matching = channels.filter(
      (ch) => ch.events.includes(payload.eventType) || payload.eventType === "test"
    );
    await Promise.allSettled(matching.map((ch) => deliverToChannel(db, ch, payload)));
  } catch {
    // Table may not be migrated yet; never crash alert evaluation.
  }
}
