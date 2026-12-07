import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isWorkerUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function getWorkerAuthorizationStatus(
  request: NextRequest
): "not_configured" | "unauthorized" | "authorized" {
  const configuredSecret = process.env.BIZFLOW_WORKER_SECRET;
  if (!configuredSecret || configuredSecret.length < 32) {
    return "not_configured";
  }

  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) {
    return "unauthorized";
  }

  const suppliedSecret = authorization.slice(7);
  const expectedDigest = createHash("sha256").update(configuredSecret).digest();
  const suppliedDigest = createHash("sha256").update(suppliedSecret).digest();
  return timingSafeEqual(expectedDigest, suppliedDigest) ? "authorized" : "unauthorized";
}
