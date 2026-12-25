import { z } from "zod";
import { WorkspaceRoleSchema } from "./constants.js";

export const LoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const SignupRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  workspaceName: z
    .string()
    .trim()
    .min(2, "Workspace name must be at least 2 characters")
    .max(60, "Workspace name is too long"),
});
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

export const SessionUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  workspaceId: z.string().uuid(),
  workspaceSlug: z.string(),
  workspaceName: z.string(),
  role: WorkspaceRoleSchema,
  isDemo: z.boolean(),
  csrfToken: z.string(),
  expiresAt: z.string().datetime(),
});
export type SessionUser = z.infer<typeof SessionUserSchema>;

/** Free Forever SaaS tier quotas enforced server-side. */
export const FREE_TIER_QUOTAS = {
  planName: "Free Forever",
  monthlyPriceUsd: 0,
  maxServices: 20,
  maxProbes: 25,
  maxAlertRules: 25,
  maxApiKeys: 10,
  maxMembers: 10,
  metricsRetentionDays: 7,
  logsRetentionHours: 72,
} as const;
