import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "StrataPulse — Cloud telemetry built for 60 FPS clarity",
  description:
    "Monitor website uptime, latency percentiles, request throughput, and redacted logs from one free, open-standards console.",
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
