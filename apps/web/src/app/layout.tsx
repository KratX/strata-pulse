import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "StrataPulse — Cloud Telemetry Console",
  description: "Cloud telemetry built for 60 FPS clarity.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
