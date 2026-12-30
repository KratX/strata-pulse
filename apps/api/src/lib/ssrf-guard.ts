import dns from "node:dns/promises";
import net from "node:net";

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === undefined || b === undefined) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // Cloud metadata / link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // 224.0.0.0/4 multicast, 240.0.0.0/4 reserved, 255.255.255.255 broadcast
  return false;
}

function hexPairToIpv4(hiHex: string, loHex: string): string {
  const hi = parseInt(hiHex, 16);
  const lo = parseInt(loHex, 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // ULA
  if (
    lower.startsWith("fe8") ||
    lower.startsWith("fe9") ||
    lower.startsWith("fea") ||
    lower.startsWith("feb")
  ) {
    return true; // link-local fe80::/10
  }
  // Transition ranges that can embed arbitrary IPv4 addresses (6to4, Teredo, NAT64)
  if (lower.startsWith("2002:") || lower.startsWith("2001:0000:") || lower.startsWith("2001:0:") || lower.startsWith("64:ff9b:")) {
    return true;
  }
  const mappedDotted = lower.match(/(?:^|:)ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedDotted && mappedDotted[1]) {
    return isPrivateIpv4(mappedDotted[1]);
  }
  const mappedHex = lower.match(/(?:^|:)ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex && mappedHex[1] && mappedHex[2]) {
    return isPrivateIpv4(hexPairToIpv4(mappedHex[1], mappedHex[2]));
  }
  const compatDotted = lower.match(/^::(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (compatDotted && compatDotted[1]) {
    return isPrivateIpv4(compatDotted[1]);
  }
  const compatHex = lower.match(/^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (compatHex && compatHex[1] && compatHex[2]) {
    return isPrivateIpv4(hexPairToIpv4(compatHex[1], compatHex[2]));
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
  const unwrapped = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  const bareHost = unwrapped.replace(/\.+$/, "");
  if (
    !bareHost ||
    bareHost === "localhost" ||
    bareHost.endsWith(".localhost") ||
    bareHost.endsWith(".local") ||
    bareHost.endsWith(".internal")
  ) {
    return { ok: false, reason: "Internal or localhost probe URLs are blocked for security" };
  }

  if (net.isIP(bareHost)) {
    return isBlockedIp(bareHost)
      ? { ok: false, reason: "Private, loopback, or metadata IP addresses are blocked" }
      : { ok: true };
  }

  try {
    const records = await dns.lookup(bareHost, { all: true, verbatim: true });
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
