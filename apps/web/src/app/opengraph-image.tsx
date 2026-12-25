import { ImageResponse } from "next/og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px",
          background: "linear-gradient(128deg, #0c121a 0%, #0c121a 46%, #162b3f 100%)",
          color: "#edf1f5",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "16px", fontSize: 28, fontWeight: 600 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              border: "1.5px solid rgba(237,241,245,0.22)",
              background: "#121a25",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg width="26" height="26" viewBox="0 0 32 32" fill="none">
              <path
                d="M4 18h5l3-8 4 13 3-9 2 4h7"
                stroke="#5ba4c7"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span>StrataPulse</span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px", maxWidth: 940 }}>
          <div style={{ fontSize: 72, fontWeight: 600, letterSpacing: "-0.03em", lineHeight: 1.04 }}>
            Cloud telemetry built for 60 FPS clarity.
          </div>
          <div style={{ fontSize: 28, color: "#9aa7b8", lineHeight: 1.4 }}>
            Real-time latency percentiles, throughput, HTTP uptime probes, alerts, and redacted
            structured logs in one unified console.
          </div>
        </div>

        <div style={{ display: "flex", gap: "28px", fontSize: 20, color: "#77859a" }}>
          <span>OpenTelemetry</span>
          <span>Prometheus</span>
          <span>Grafana Loki</span>
          <span>uPlot Canvas2D</span>
        </div>
      </div>
    ),
    { ...size }
  );
}
