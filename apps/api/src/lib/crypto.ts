import crypto from "node:crypto";

const SCRYPT_KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 3) return false;
  const [scheme, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, "hex");
  let derived: Buffer;
  if (scheme === "scrypt") {
    derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
  } else if (scheme === "pbkdf2") {
    // Interop with passwords hashed by apps/worker (Web Crypto PBKDF2-SHA256, 100k rounds, hex salt).
    derived = crypto.pbkdf2Sync(password, Buffer.from(salt, "hex"), 100_000, 32, "sha256");
  } else {
    return false;
  }
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function generateApiKey(): { plaintext: string; prefix: string; hash: string } {
  const secret = crypto.randomBytes(24).toString("base64url");
  const plaintext = `sp_live_${secret}`;
  const prefix = plaintext.slice(0, 14);
  return { plaintext, prefix, hash: hashToken(plaintext) };
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}
