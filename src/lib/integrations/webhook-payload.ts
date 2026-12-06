const SENSITIVE_WEBHOOK_KEYS = new Set([
  "billing",
  "shipping",
  "customer",
  "customer_id",
  "email",
  "phone",
  "first_name",
  "last_name",
  "full_name",
  "address_1",
  "address_2",
  "postcode",
  "company",
  "username",
  "ip_address"
]);

/**
 * Keep the event ledger useful for debugging while avoiding a second copy of
 * customer contact and address data. Normalized customer/order records retain
 * only the fields needed by their tenant-scoped workflows.
 */
export function stripSensitiveWebhookFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripSensitiveWebhookFields);
  }
  if (!value || typeof value !== "object") {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !SENSITIVE_WEBHOOK_KEYS.has(key.toLowerCase()))
      .map(([key, nested]) => [key, stripSensitiveWebhookFields(nested)])
  );
}
