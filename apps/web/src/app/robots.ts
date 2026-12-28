import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://strata-pulse-mu.vercel.app";
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/docs", "/status/", "/login", "/signup", "/privacy", "/terms"],
        disallow: ["/app", "/app/", "/api/", "/forgot-password", "/reset-password", "/invite/"],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
