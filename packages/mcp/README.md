# `@stratapulse/mcp`

Zero-dependency local `stdio` Model Context Protocol (MCP) bridge for **StrataPulse**.

Every JSON-RPC message received on `stdin` is forwarded over HTTPS to your StrataPulse workspace's remote MCP endpoint (`POST /api/mcp`), authenticated with your `sp_live_...` API key.

## Build

```bash
pnpm --filter @stratapulse/mcp build
```

## Client Configuration (`stdio`)

Add to your MCP client config (Antigravity, Claude Desktop, Claude Code, Cursor, etc.):

```json
{
  "mcpServers": {
    "stratapulse": {
      "command": "node",
      "args": ["/absolute/path/to/packages/mcp/dist/index.js"],
      "env": {
        "STRATAPULSE_URL": "https://stratapulse-api.kartikrawat9.workers.dev",
        "STRATAPULSE_API_KEY": "sp_live_YOUR_KEY"
      }
    }
  }
}
```

## Remote Streamable HTTP Alternative

If your client supports remote HTTP MCP servers directly, skip `stdio` and connect straight to:

```json
{
  "mcpServers": {
    "stratapulse": {
      "url": "https://stratapulse-api.kartikrawat9.workers.dev/api/mcp",
      "headers": {
        "Authorization": "Bearer sp_live_YOUR_KEY"
      }
    }
  }
}
```

## Available Tools

**Read-only:** `get_workspace_status`, `list_services`, `list_probes`, `get_latency_metrics`, `get_throughput_metrics`, `query_logs`, `list_incidents`, `list_alert_rules`, `list_silences`.

**Safe actions:** `run_probe_now`, `acknowledge_incident`, `create_silence`.
