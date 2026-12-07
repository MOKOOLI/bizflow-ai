import { createHash } from "node:crypto";

/** Stable SHA-256 binding for an exact recovery-draft body. */
export function hashRecoveryDraft(message: string): string {
  return createHash("sha256").update(message, "utf8").digest("hex");
}
