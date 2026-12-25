import dns from "node:dns/promises";
import net from "node:net";

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // Cloud metadata / link-local
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // ULA
  if (lower.startsWith("fe80")) return true; // link-local
  if (lower.startsWith("::ffff:")) {
    return isPrivateIpv4(lower.slice(7));
  }
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateIpv4(ip);
  if (ver === 6) return isPrivateIpv6(ip);
  return true;
}

/**
 * Validates that a user-configured HTTP probe URL points to a public http(s) host
 * (blocks loopback, RFC1918 private ranges, link-local, and cloud metadata IPs).
 */
export async function validateProbeUrl(
  rawUrl: string,
  options?: { allowInternalHosts?: boolean }
): Promise<{ ok: true } | { ok: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "Invalid URL format" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: "Only http:// and https:// probes are allowed" };
  }

  if (options?.allowInternalHosts) {
    return { ok: true };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return { ok: false, reason: "Internal or localhost probe URLs are blocked for security" };
  }

  if (net.isIP(host)) {
    return isBlockedIp(host)
      ? { ok: false, reason: "Private, loopback, or metadata IP addresses are blocked" }
      : { ok: true };
  }

  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (records.length === 0) {
      return { ok: false, reason: "Hostname did not resolve" };
    }
    for (const rec of records) {
      if (isBlockedIp(rec.address)) {
        return {
          ok: false,
          reason: `Hostname resolved to blocked private/internal IP (${rec.address})`,
        };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "Could not resolve probe hostname" };
  }
}
