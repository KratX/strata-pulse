function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === undefined || b === undefined) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true; // 224.0.0.0/4 multicast, 240.0.0.0/4 reserved, 255.255.255.255 broadcast
  return false;
}

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

function hexPairToIpv4(hiHex: string, loHex: string): string {
  const hi = parseInt(hiHex, 16);
  const lo = parseInt(loHex, 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function isPrivateIpv6Bare(bare: string): boolean {
  const lower = bare.toLowerCase();
  if (lower === "::1" || lower === "::") return true;
  // Expanded loopback/unspecified e.g. 0000:0000:0000:0000:0000:0000:0000:0001
  if (!lower.includes("::")) {
    const groups = lower.split(":");
    if (groups.length === 8) {
      const allZero = groups.every((g) => /^0{1,4}$/.test(g));
      const isLoopback = groups.slice(0, 7).every((g) => /^0{1,4}$/.test(g)) && /^0{0,3}1$/.test(groups[7] ?? "");
      if (allZero || isLoopback) return true;
    }
  }
  if (/^::?$/.test(lower)) return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // ULA fc00::/7
  if (lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb")) {
    return true; // link-local fe80::/10
  }
  // Transition ranges that can embed arbitrary IPv4 addresses (6to4, Teredo, NAT64)
  if (lower.startsWith("2002:") || lower.startsWith("2001:0000:") || lower.startsWith("2001:0:") || lower.startsWith("64:ff9b:")) {
    return true;
  }
  // IPv4-mapped IPv6: ::ffff:127.0.0.1 or ::ffff:7f00:1
  const mappedDotted = lower.match(/(?:^|:)ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedDotted && mappedDotted[1]) {
    return isPrivateIpv4(mappedDotted[1]);
  }
  const mappedHex = lower.match(/(?:^|:)ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex && mappedHex[1] && mappedHex[2]) {
    return isPrivateIpv4(hexPairToIpv4(mappedHex[1], mappedHex[2]));
  }
  // Deprecated IPv4-compatible IPv6: ::127.0.0.1 (or URL-normalized ::7f00:1)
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

export function validateProbeUrlEdge(
  rawUrl: string
): { ok: true } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "Invalid URL format" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: "Only http:// and https:// probes are allowed" };
  }
  const host = parsed.hostname.toLowerCase();
  const unwrapped = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  // Strip trailing DNS root dot(s) so "localhost." cannot bypass hostname checks
  const bareHost = unwrapped.replace(/\.+$/, "");
  if (
    !bareHost ||
    bareHost === "localhost" ||
    bareHost.endsWith(".localhost") ||
    bareHost.endsWith(".local") ||
    bareHost.endsWith(".internal")
  ) {
    return { ok: false, reason: "Private or localhost probe URLs are blocked" };
  }
  if (bareHost.includes(":") && isPrivateIpv6Bare(bareHost)) {
    return { ok: false, reason: "Private, loopback, or mapped IPv6 addresses are blocked" };
  }
  if (IPV4_RE.test(bareHost) && isPrivateIpv4(bareHost)) {
    return { ok: false, reason: "Private, loopback, or metadata IP addresses are blocked" };
  }
  return { ok: true };
}
