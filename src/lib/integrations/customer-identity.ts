/**
 * Normalize provider customer identifiers. WooCommerce represents guest
 * customers with numeric ID 0; treating that as a real ID would merge every
 * guest checkout into one customer record within a store.
 */
export function normalizeExternalCustomerId(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const normalized = String(value).trim();
  return normalized && normalized !== "0" ? normalized.slice(0, 250) : null;
}
