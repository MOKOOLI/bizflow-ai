import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { stripSensitiveWebhookFields } from "../src/lib/integrations/webhook-payload.ts";
import { verifyWebhookSignature } from "../src/lib/integrations/crypto.ts";
import { normalizeExternalCustomerId } from "../src/lib/integrations/customer-identity.ts";

test("removes customer PII recursively while retaining useful event facts", () => {
  const cleaned = stripSensitiveWebhookFields({
    id: 842,
    status: "processing",
    total: "29.95",
    customer_id: 17,
    billing: { email: "buyer@example.com", first_name: "Ada" },
    billing_email: "buyer@example.com",
    phone_number: "+4912345",
    shipping_address: { address_1: "Example street 1", postcode: "12345" },
    line_items: [
      { product_id: 4, name: "Notebook", metadata: { phone: "+4912345", color: "blue" } }
    ]
  });

  assert.deepEqual(cleaned, {
    id: 842,
    status: "processing",
    total: "29.95",
    line_items: [
      { product_id: 4, name: "Notebook", metadata: { color: "blue" } }
    ]
  });
});

test("accepts the exact WooCommerce adapter signature header format", () => {
  const secret = "test-webhook-secret";
  const rawBody = '{"event_type":"checkout.abandoned","checkout_id":"wc_test_123"}';
  const digest = createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");

  // The companion WordPress adapter sends this prefix in X-BizFlow-Signature.
  assert.equal(verifyWebhookSignature(secret, rawBody, `sha256=${digest}`), true);
  assert.equal(verifyWebhookSignature(secret, rawBody, digest), true);
  assert.equal(verifyWebhookSignature(secret, rawBody + " ", `sha256=${digest}`), false);
  assert.equal(verifyWebhookSignature(secret, rawBody, "sha256=not-a-signature"), false);
});


test("does not treat WooCommerce guest customer ID zero as a shared identity", () => {
  assert.equal(normalizeExternalCustomerId(0), null);
  assert.equal(normalizeExternalCustomerId("0"), null);
  assert.equal(normalizeExternalCustomerId(" 0 "), null);
  assert.equal(normalizeExternalCustomerId(null), null);
  assert.equal(normalizeExternalCustomerId(42), "42");
  assert.equal(normalizeExternalCustomerId("customer-42"), "customer-42");
});


test("WooCommerce completion marks one matching checkout instead of every same-email cart", () => {
  const adapter = readFileSync(
    new URL("../integrations/woocommerce-bizflow-abandonment/bizflow-woocommerce-abandonment.php", import.meta.url),
    "utf8"
  );

  assert.match(adapter, /\$session_completed = self::mark_current_session_completed\(\);[\s\S]*?if \(!\$session_completed && \$order_id\)/);
  assert.match(adapter, /WHERE id = \([\s\S]*?WHERE customer_email = %s AND completed_at IS NULL[\s\S]*?ORDER BY last_activity DESC, id DESC[\s\S]*?LIMIT 1[\s\S]*?\) AS latest_checkout/);
});


test("does not register a duplicate payment-complete email matcher", () => {
  const adapter = readFileSync(
    new URL("../integrations/woocommerce-bizflow-abandonment/bizflow-woocommerce-abandonment.php", import.meta.url),
    "utf8"
  );

  assert.doesNotMatch(adapter, /woocommerce_payment_complete/);
  assert.doesNotMatch(adapter, /function\s+mark_order_by_email\s*\(/);
});


test("empty WooCommerce carts cancel pending abandonment tracking", () => {
  const adapter = readFileSync(
    new URL("../integrations/woocommerce-bizflow-abandonment/bizflow-woocommerce-abandonment.php", import.meta.url),
    "utf8"
  );
  const captureStart = adapter.indexOf("public static function capture_cart");
  const completionStart = adapter.indexOf("public static function mark_order_completed", captureStart);
  const captureCart = adapter.slice(captureStart, completionStart);

  assert.match(captureCart, /if \(WC\(\)->cart->is_empty\(\)\)\s*\{\s*self::mark_current_session_completed\(\);\s*return;/);
});

test("storefront email identity matching is scoped to the originating store", () => {
  const route = readFileSync(
    new URL("../src/app/api/storefront/[organizationId]/[connectionId]/events/route.ts", import.meta.url),
    "utf8"
  );

  assert.match(
    route,
    /SELECT id FROM customers WHERE organization_id = \$1 AND store_connection_id = \$2\s+AND email_normalized = \$3 ORDER BY created_at ASC LIMIT 1/
  );
  assert.match(route, /\[organizationId, connectionId, customerEmail\]/);
});


test("records privacy-safe aggregate webhook delivery diagnostics", () => {
  const route = readFileSync(
    new URL("../src/app/api/webhooks/commerce/[organizationId]/[connectionId]/route.ts", import.meta.url),
    "utf8"
  );
  const migration = readFileSync(
    new URL("../db/migrations/0014_webhook_delivery_observability.sql", import.meta.url),
    "utf8"
  );

  assert.match(route, /invalid_signature_count = invalid_signature_count \+ 1/);
  assert.match(route, /last_invalid_signature_at = now\(\)/);
  assert.match(route, /duplicate_delivery_count = duplicate_delivery_count \+ 1/);
  assert.match(route, /last_duplicate_delivery_at = now\(\)/);
  assert.match(route, /if \(!verifyWebhookSignature\(secret, rawBody, signature\)\)/);
  assert.match(migration, /invalid_signature_count bigint NOT NULL DEFAULT 0/);
  assert.match(migration, /duplicate_delivery_count bigint NOT NULL DEFAULT 0/);
  assert.doesNotMatch(route, /request\.headers\.get\(["']x-forwarded-for["']\)/);
});


test("staging smoke test requires an explicit host allowlist and blocks production", () => {
  const script = readFileSync(
    new URL("../scripts/woocommerce-webhook-smoke.mjs", import.meta.url),
    "utf8"
  );

  assert.match(script, /BIZFLOW_WEBHOOK_ENV/);
  assert.match(script, /"x-wc-webhook-signature": sig/);
  assert.match(script, /"x-wc-webhook-source":/);
  assert.match(script, /"x-wc-webhook-topic": "order.created"/);
  assert.match(script, /"x-wc-webhook-resource": "order"/);
  assert.match(script, /"x-wc-webhook-event": "created"/);
  assert.match(script, /"x-wc-webhook-id": "9001"/);
  assert.doesNotMatch(script, /event_type: "order\.created"/);
  assert.match(script, /return digest;/);
  assert.doesNotMatch(script, /return `sha256=\$\{digest\}`/);
  assert.match(script, /BIZFLOW_WEBHOOK_SMOKE_TEST/);
  assert.match(script, /BIZFLOW_WEBHOOK_STAGING_HOST/);
  assert.match(script, /endpoint\.hostname\.toLowerCase\(\) !== expectedStagingHost/);
  assert.match(script, /productionHosts\.has\(endpoint\.hostname\.toLowerCase\(\)\)/);
  assert.match(script, /AbortSignal\.timeout\(15_000\)/);
  assert.doesNotMatch(script, /console\.(?:log|error)\([^\n]*(?:secret|rawBody|endpoint\.href)/i);
});


test("smoke helper refuses unsafe targets before making a network request", () => {
  const scriptPath = new URL("../scripts/woocommerce-webhook-smoke.mjs", import.meta.url);
  const baseEnv = {
    ...process.env,
    BIZFLOW_WEBHOOK_SECRET: "synthetic-test-secret",
    BIZFLOW_WEBHOOK_ENV: "staging",
    BIZFLOW_WEBHOOK_STAGING_HOST: "staging.example.test",
    BIZFLOW_WEBHOOK_SMOKE_TEST: "1",
  };
  const run = (url, overrides = {}) => spawnSync(
    process.execPath,
    [scriptPath.pathname],
    {
      encoding: "utf8",
      env: { ...baseEnv, BIZFLOW_WEBHOOK_URL: url, ...overrides },
      timeout: 5_000,
    }
  );

  const validPath = "/api/webhooks/commerce/123e4567-e89b-12d3-a456-426614174000/123e4567-e89b-12d3-a456-426614174001";

  const production = run(`https://bizflow-ai-ai-bio1.vercel.app${validPath}`, {
    BIZFLOW_WEBHOOK_STAGING_HOST: "bizflow-ai-ai-bio1.vercel.app",
  });
  assert.equal(production.status, 2);
  assert.match(production.stderr, /canonical production host/);

  const hostMismatch = run(`https://other.example.test${validPath}`);
  assert.equal(hostMismatch.status, 2);
  assert.match(hostMismatch.stderr, /exactly match BIZFLOW_WEBHOOK_STAGING_HOST/);

  const badPath = run("https://staging.example.test/api/not-a-webhook");
  assert.equal(badPath.status, 2);
  assert.match(badPath.stderr, /URL path must be the BizFlow commerce webhook endpoint/);

  const wrongEnvironment = run(`https://staging.example.test${validPath}`, {
    BIZFLOW_WEBHOOK_ENV: "production",
  });
  assert.equal(wrongEnvironment.status, 2);
  assert.match(wrongEnvironment.stderr, /must be exactly 'staging'/);
});


test("smoke helper completes valid, duplicate, and invalid-signature checks against a local mock receiver", { timeout: 10_000 }, async () => {
  const scriptPath = new URL("../scripts/woocommerce-webhook-smoke.mjs", import.meta.url);
  const secret = "local-contract-test-secret";
  const seenDeliveries = new Set();
  const observed = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const signature = request.headers["x-wc-webhook-signature"];
      const deliveryId = request.headers["x-wc-webhook-delivery-id"];
      const nativeHeadersPresent =
        request.headers["x-wc-webhook-source"] === `http://127.0.0.1:${address.port}/` &&
        request.headers["x-wc-webhook-topic"] === "order.created" &&
        request.headers["x-wc-webhook-resource"] === "order" &&
        request.headers["x-wc-webhook-event"] === "created" &&
        request.headers["x-wc-webhook-id"] === "9001";
      const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
      observed.push({ signatureValid: signature === expected, nativeHeadersPresent, deliveryId, rawBody });

      response.setHeader("content-type", "application/json");
      if (signature !== expected) {
        response.writeHead(401).end(JSON.stringify({ error: "Invalid webhook signature" }));
        return;
      }

      if (seenDeliveries.has(deliveryId)) {
        response.writeHead(200).end(JSON.stringify({ accepted: true, duplicate: true }));
        return;
      }

      seenDeliveries.add(deliveryId);
      response.writeHead(200).end(JSON.stringify({
        accepted: true,
        normalizedOrder: true,
        duplicate: false,
      }));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const validPath = "/api/webhooks/commerce/123e4567-e89b-12d3-a456-426614174000/123e4567-e89b-12d3-a456-426614174001";

  try {
    const child = spawn(process.execPath, [scriptPath.pathname], {
      env: {
        ...process.env,
        BIZFLOW_WEBHOOK_URL: `http://127.0.0.1:${address.port}${validPath}`,
        BIZFLOW_WEBHOOK_SECRET: secret,
        BIZFLOW_WEBHOOK_ENV: "staging",
        BIZFLOW_WEBHOOK_STAGING_HOST: "127.0.0.1",
        BIZFLOW_WEBHOOK_SMOKE_TEST: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });

    const exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });

    assert.equal(exitCode, 0, stderr);
    assert.match(stdout, /PASS valid synthetic order/);
    assert.match(stdout, /PASS duplicate replay/);
    assert.match(stdout, /PASS invalid signature/);
    assert.equal(observed.length, 3);
    assert.equal(observed[0].signatureValid, true);
    assert.equal(observed[0].nativeHeadersPresent, true);
    assert.equal(observed[1].nativeHeadersPresent, true);
    assert.equal(observed[2].nativeHeadersPresent, true);
    assert.equal(observed[1].signatureValid, true);
    assert.equal(observed[2].signatureValid, false);
    const nativeOrder = JSON.parse(observed[0].rawBody);
    assert.equal(typeof nativeOrder.id, "string");
    assert.equal(nativeOrder.status, "processing");
    assert.equal(nativeOrder.currency, "EUR");
    assert.equal(nativeOrder.total, "1.00");
    assert.equal("event_type" in nativeOrder, false);
    assert.equal(observed[0].deliveryId, observed[1].deliveryId);
    assert.equal(observed[1].deliveryId, observed[2].deliveryId);
    assert.equal(seenDeliveries.size, 1);
    assert.doesNotMatch(stdout + stderr, new RegExp(secret));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test("enforces the webhook payload cap while streaming instead of buffering the full request", () => {
  const route = readFileSync(
    new URL("../src/app/api/webhooks/commerce/[organizationId]/[connectionId]/route.ts", import.meta.url),
    "utf8"
  );

  assert.match(route, /const maxBodyBytes = 512 \* 1024/);
  assert.match(route, /request\.body\?\.getReader\(\)/);
  assert.match(route, /totalBytes \+= value\.byteLength/);
  assert.match(route, /if \(totalBytes > maxBodyBytes\)/);
  assert.match(route, /await reader\.cancel\(\)/);
  assert.doesNotMatch(route, /await\s+request\.text\(\)/);
  assert.ok(route.indexOf("totalBytes > maxBodyBytes") < route.indexOf("JSON.parse(rawBody)"));
});


test("WooCommerce admin settings never render the saved webhook secret", () => {
  const plugin = readFileSync(
    new URL("../integrations/woocommerce-bizflow-abandonment/bizflow-woocommerce-abandonment.php", import.meta.url),
    "utf8"
  );

  assert.match(plugin, /\$submitted_secret !== '' \? \$submitted_secret : \(string\) \$existing\['secret'\]/);
  assert.match(plugin, /\$submitted_secret !== '' && strlen\(\$submitted_secret\) < 32/);
  assert.match(plugin, /value=\"\" placeholder=/);
  assert.doesNotMatch(plugin, /name=\"<\?php echo esc_attr\(self::OPTION\); \?>\[secret\]\" value=\"<\?php echo esc_attr\(\$settings\['secret'\]\); \?>\"/);
  assert.match(plugin, /leave blank to keep current secret/i);
});


test("WooCommerce adapter uses WordPress safe HTTP egress for webhook delivery", () => {
  const adapter = readFileSync(
    new URL("../integrations/woocommerce-bizflow-abandonment/bizflow-woocommerce-abandonment.php", import.meta.url),
    "utf8"
  );

  assert.match(adapter, /wp_safe_remote_post\(\$settings\['endpoint'\], array\(/);
  assert.match(adapter, /'redirection'\s*=>\s*0/);
  assert.doesNotMatch(adapter, /\bwp_remote_post\(\$settings\['endpoint'\]/);
});
