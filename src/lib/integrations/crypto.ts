import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function encryptionKey(): Buffer {
  const value = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (!value || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new Error("CREDENTIAL_ENCRYPTION_KEY must be a 32-byte hex value");
  }
  return Buffer.from(value, "hex");
}

export function encryptSecret(secret: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from([1]), iv, tag, encrypted]);
}

export function decryptSecret(payload: Buffer): string {
  if (!Buffer.isBuffer(payload) || payload.length < 30 || payload[0] !== 1) {
    throw new Error("Unsupported or invalid encrypted credential");
  }
  const iv = payload.subarray(1, 13);
  const tag = payload.subarray(13, 29);
  const encrypted = payload.subarray(29);
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

export function verifyWebhookSignature(secret: string, rawBody: string, signature: string): boolean {
  const supplied = signature.replace(/^sha256=/i, "").trim();
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const candidates = [
    Buffer.from(supplied, "base64"),
    /^[a-f0-9]{64}$/i.test(supplied) ? Buffer.from(supplied, "hex") : Buffer.alloc(0)
  ];
  return candidates.some(candidate =>
    candidate.length === expected.length && timingSafeEqual(candidate, expected)
  );
}

export function newWebhookSecret(): string {
  return randomBytes(32).toString("base64url");
}
