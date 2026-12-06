#!/usr/bin/env node
/**
 * Safe, synthetic WooCommerce webhook smoke test for a staging connection.
 *
 * Required environment:
 *   BIZFLOW_WEBHOOK_URL=https://<staging-host>/api/webhooks/commerce/<org-uuid>/<connection-uuid>
 *   BIZFLOW_WEBHOOK_SECRET=<secret stored locally; never paste into chat>
 *   BIZFLOW_WEBHOOK_ENV=staging
 *   BIZFLOW_WEBHOOK_STAGING_HOST=<exact staging hostname, without scheme or path>
 *   BIZFLOW_WEBHOOK_SMOKE_TEST=1
 *
 * Sends one synthetic order, replays the same delivery ID, then sends an
 * invalid signature. No customer PII is included. This script never prints
 * the webhook URL, secret, request body, or response body.
 */

import { createHmac, randomUUID } from "node:crypto";

const required = [
  "BIZFLOW_WEBHOOK_URL",
  "BIZFLOW_WEBHOOK_SECRET",
  "BIZFLOW_WEBHOOK_ENV",
  "BIZFLOW_WEBHOOK_STAGING_HOST",
  "BIZFLOW_WEBHOOK_SMOKE_TEST",
];

for (const key of required) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`);
    process.exit(2);
  }
}

if (process.env.BIZFLOW_WEBHOOK_ENV !== "staging") {
  console.error("Safety stop: BIZFLOW_WEBHOOK_ENV must be exactly 'staging'.");
  process.exit(2);
}

if (process.env.BIZFLOW_WEBHOOK_SMOKE_TEST !== "1") {
  console.error("Safety stop: set BIZFLOW_WEBHOOK_SMOKE_TEST=1 to confirm this test.");
  process.exit(2);
}

const endpoint = new URL(process.env.BIZFLOW_WEBHOOK_URL);
const productionHosts = new Set([
  "bizflow-ai-ai-bio1.vercel.app",
  "bizflow-ai.vercel.app",
]);

if (endpoint.protocol !== "https:" && endpoint.hostname !== "localhost" && endpoint.hostname !== "127.0.0.1") {
  console.error("Safety stop: use HTTPS (or localhost for a local test).");
  process.exit(2);
}

if (productionHosts.has(endpoint.hostname.toLowerCase())) {
  console.error("Safety stop: the canonical production host is not allowed by this smoke test.");
  process.exit(2);
}

const expectedStagingHost = process.env.BIZFLOW_WEBHOOK_STAGING_HOST.trim().toLowerCase();
if (!expectedStagingHost || endpoint.hostname.toLowerCase() !== expectedStagingHost) {
  console.error("Safety stop: endpoint hostname must exactly match BIZFLOW_WEBHOOK_STAGING_HOST.");
  process.exit(2);
}

const pathParts = endpoint.pathname.split("/");
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
if (pathParts.length !== 6 || pathParts[1] !== "api" || pathParts[2] !== "webhooks" || pathParts[3] !== "commerce" || !uuidPattern.test(pathParts[4]) || !uuidPattern.test(pathParts[5])) {
  console.error("Safety stop: URL path must be the BizFlow commerce webhook endpoint with UUID identifiers.");
  process.exit(2);
}

const secret = process.env.BIZFLOW_WEBHOOK_SECRET;
const deliveryId = `bizflow-smoke-${randomUUID()}`;
const orderId = `smoke-${randomUUID()}`;
const rawBody = JSON.stringify({
  id: orderId,
  status: "processing",
  currency: "EUR",
  total: "1.00",
  subtotal: "1.00",
  date_created: new Date().toISOString(),
  date_modified: new Date().toISOString(),
});

function signature(body) {
  const digest = createHmac("sha256", secret).update(body, "utf8").digest("base64");
  return digest;
}

async function send(sig) {
  return fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-wc-webhook-signature": sig,
      "x-wc-webhook-source": `https://${endpoint.hostname}/`,
      "x-wc-webhook-topic": "order.created",
      "x-wc-webhook-resource": "order",
      "x-wc-webhook-event": "created",
      "x-wc-webhook-id": "9001",
      "x-wc-webhook-delivery-id": deliveryId,
    },
    body: rawBody,
    signal: AbortSignal.timeout(15_000),
  });
}

async function main() {
  console.log("Running synthetic staging webhook checks…");

  const valid = await send(signature(rawBody));
  if (valid.status !== 200) {
    console.error(`FAIL valid delivery: expected HTTP 200, received ${valid.status}.`);
    process.exitCode = 1;
    return;
  }
  const validBody = await valid.json().catch(() => ({}));
  if (validBody.accepted !== true || validBody.normalizedOrder !== true || validBody.duplicate !== false) {
    console.error("FAIL valid delivery: response did not confirm an accepted, normalized, first-time order.");
    process.exitCode = 1;
    return;
  }
  console.log("PASS valid synthetic order: HTTP 200; normalized once.");

  const duplicate = await send(signature(rawBody));
  if (duplicate.status !== 200) {
    console.error(`FAIL duplicate delivery: expected HTTP 200, received ${duplicate.status}.`);
    process.exitCode = 1;
    return;
  }
  const duplicateBody = await duplicate.json().catch(() => ({}));
  if (duplicateBody.accepted !== true || duplicateBody.duplicate !== true) {
    console.error("FAIL duplicate delivery: response did not identify the replay as a duplicate.");
    process.exitCode = 1;
    return;
  }
  console.log("PASS duplicate replay: HTTP 200; duplicate detected.");

  const invalid = await send("sha256=invalid-smoke-test-signature");
  if (invalid.status !== 401) {
    console.error(`FAIL invalid signature: expected HTTP 401, received ${invalid.status}.`);
    process.exitCode = 1;
    return;
  }
  console.log("PASS invalid signature: HTTP 401.");

  console.log("All smoke checks passed. Verify Integration Health counters in the authenticated BizFlow dashboard.");
}

main().catch((error) => {
  // Avoid printing request configuration or secrets from an error object.
  console.error(`Smoke test failed: ${error instanceof Error ? error.name : "unknown error"}.`);
  process.exitCode = 1;
});
