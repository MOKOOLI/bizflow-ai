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
  "address",
  "address_1",
  "address_2",
  "postcode",
  "company",
  "username",
  "ip_address"
]);

const SENSITIVE_KEY_PART = /(^|_)(email|phone|phone_number|first_name|last_name|full_name|address|address_1|address_2|postcode|company|username|ip_address)(_|$)/;

/**
 * Keep the event ledger useful for debugging while avoiding a second copy of
 * customer contact and address data. Handles provider variants such as
 * billing_email, customer_email, email_address, and phone_number.
 */
function isSensitiveWebhookKey(key: string): boolean {
  const normalized = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  return SENSITIVE_WEBHOOK_KEYS.has(normalized) || SENSITIVE_KEY_PART.test(normalized);
}

export function stripSensitiveWebhookFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripSensitiveWebhookFields);
  }
  if (!value || typeof value !== "object") {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !isSensitiveWebhookKey(key))
      .map(([key, nested]) => [key, stripSensitiveWebhookFields(nested)])
  );
}
