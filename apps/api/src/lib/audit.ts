import { db } from "../db/index.js";
import { auditEvents } from "../db/schema.js";

export interface AuditInput {
  workspaceId: string;
  actorType: "user" | "system";
  actorUserId: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAuditEvent(input: AuditInput): Promise<void> {
  await db.insert(auditEvents).values({
    workspaceId: input.workspaceId,
    actorType: input.actorType,
    actorUserId: input.actorUserId,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId ?? null,
    metadataJson: input.metadata ?? {},
  });
}
