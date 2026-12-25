import type { Metadata, Viewport } from "next";
import "./globals.css";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://strata-pulse-mu.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "StrataPulse — Cloud telemetry built for 60 FPS clarity",
    template: "%s · StrataPulse",
  },
  description:
    "Monitor website uptime, latency percentiles, request throughput, alerts, and redacted structured logs from one fast, open-standards console.",
  openGraph: {
    type: "website",
    siteName: "StrataPulse",
    title: "StrataPulse — Cloud telemetry built for 60 FPS clarity",
    description:
      "Real-time latency percentiles, throughput, HTTP uptime probes, alerts, and redacted logs.",
    url: siteUrl,
  },
  twitter: {
    card: "summary_large_image",
    title: "StrataPulse — Cloud telemetry built for 60 FPS clarity",
    description:
      "Real-time latency percentiles, throughput, HTTP uptime probes, alerts, and redacted logs.",
  },
};

export const viewport: Viewport = {
  themeColor: "#0c121a",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="stylesheet" href="/taste/font.css" />
      </head>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
