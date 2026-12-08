#!/usr/bin/env node
/**
 * Exercises the public WooCommerce storefront over HTTP with a cookie jar.
 * This is an HTTP lifecycle test, not a full browser automation test.
 */
const base = (process.env.WP_ENV_TESTS_URL || "http://localhost:8888").replace(/\/$/, "");
const productId = process.env.BIZFLOW_FIXTURE_PRODUCT_ID;
const productUrl = process.env.BIZFLOW_FIXTURE_PRODUCT_URL;
const cookies = new Map();

function absorbCookies(response) {
  for (const item of response.headers.getSetCookie()) {
    const pair = item.split(";", 1)[0];
    const separator = pair.indexOf("=");
    if (separator > 0) cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
  }
}

function cookieHeader() {
  return [...cookies.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
}

async function main() {
  if (!/^\d+$/.test(productId || "") || !productUrl) {
    throw new Error("Fixture product ID and URL must be supplied by the isolated WordPress test setup.");
  }
  const productResponse = await fetch(productUrl, {
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
  });
  absorbCookies(productResponse);
  if (!productResponse.ok) throw new Error(`Storefront product page returned HTTP ${productResponse.status}`);
  const html = await productResponse.text();
  if (!html.includes("BizFlow Runtime HTTP Fixture")) {
    throw new Error("Storefront response did not render the disposable fixture product.");
  }

  const addResponse = await fetch(`${base}/?wc-ajax=add_to_cart`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      ...(cookieHeader() ? { cookie: cookieHeader() } : {}),
      "x-requested-with": "XMLHttpRequest",
    },
    body: new URLSearchParams({ product_id: productId, quantity: "1" }),
    signal: AbortSignal.timeout(20_000),
  });
  absorbCookies(addResponse);
  if (!addResponse.ok) throw new Error(`WooCommerce add-to-cart returned HTTP ${addResponse.status}`);
  const payload = await addResponse.json();
  if (payload.error || !payload.cart_hash || !payload.fragments) {
    throw new Error("WooCommerce did not confirm the storefront add-to-cart operation.");
  }
  const hasSession = [...cookies.keys()].some((name) => name.startsWith("wp_woocommerce_session_"));
  if (!hasSession) throw new Error("WooCommerce did not issue a customer session cookie.");
  console.log("PASS: storefront product page rendered the disposable fixture over HTTP.");
  console.log("PASS: WooCommerce AJAX add-to-cart returned a cart hash and fragments.");
  console.log("PASS: WooCommerce customer session cookie was issued.");
}

main().catch((error) => {
  console.error(`FAIL: ${error instanceof Error ? error.message : "storefront HTTP test failed"}`);
  process.exitCode = 1;
});
