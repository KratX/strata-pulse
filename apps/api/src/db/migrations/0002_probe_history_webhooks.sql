CREATE TABLE IF NOT EXISTS probe_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  probe_id uuid NOT NULL REFERENCES probes(id) ON DELETE CASCADE,
  region text NOT NULL,
  ok boolean NOT NULL,
  status_code integer NOT NULL DEFAULT 0,
  duration_ms integer NOT NULL DEFAULT 0,
  error_message text,
  checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_probe_results_workspace_service_time
  ON probe_results(workspace_id, service_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_probe_results_probe_time
  ON probe_results(probe_id, checked_at DESC);

CREATE TABLE IF NOT EXISTS notification_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('discord', 'slack', 'webhook')),
  webhook_url text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  events text[] NOT NULL DEFAULT ARRAY['incident.opened', 'incident.resolved']::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notification_channels_workspace
  ON notification_channels(workspace_id, enabled);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  status_code integer,
  ok boolean NOT NULL,
  error_message text,
  duration_ms integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notification_deliveries_workspace_time
  ON notification_deliveries(workspace_id, created_at DESC);
