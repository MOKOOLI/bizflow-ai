#!/usr/bin/env node
/**
 * Browser-driven WooCommerce storefront smoke test.
 * Uses a disposable product in the isolated wp-env environment.
 */
import { chromium } from "playwright";

const base = (process.env.WP_ENV_TESTS_URL || "http://localhost:8888").replace(/\/$/, "");
const productId = process.env.BIZFLOW_FIXTURE_PRODUCT_ID;
const productUrl = process.env.BIZFLOW_FIXTURE_PRODUCT_URL;

async function main() {
  if (!/^\d+$/.test(productId || "") || !productUrl) {
    throw new Error("Fixture product ID and URL must be supplied by the isolated WordPress setup.");
  }

  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));

  try {
    const response = await page.goto(productUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    if (!response?.ok()) {
      throw new Error(`Product page returned HTTP ${response?.status() ?? "no response"}.`);
    }

    // Classic templates and block themes render the product title differently.
    const title = page.locator("h1").filter({ hasText: "BizFlow Runtime HTTP Fixture" }).first();
    try {
      await title.waitFor({ state: "visible", timeout: 15000 });
    } catch {
      const diagnostics = await page.evaluate(() => ({
        url: location.href,
        documentTitle: document.title,
        headings: [...document.querySelectorAll("h1")].map((node) => node.textContent?.trim()),
        bodyText: document.body.innerText.slice(0, 600),
      }));
      throw new Error(`WooCommerce product title was not visible: ${JSON.stringify(diagnostics)}`);
    }

    const renderedTitle = (await title.innerText()).trim();
    if (!renderedTitle.includes("BizFlow Runtime HTTP Fixture")) {
      throw new Error(`Unexpected WooCommerce product title: ${renderedTitle}`);
    }

    const addButton = page.locator("form.cart button.single_add_to_cart_button").first();
    await addButton.waitFor({ state: "visible", timeout: 15000 });

    // Observe the actual storefront request before clicking. WooCommerce may
    // use AJAX, a GET query parameter, or a classic form POST whose
    // add-to-cart product ID is in the request body rather than the URL.
    const addRequestPromise = page.waitForRequest((request) => {
      const url = request.url();
      if (url.includes("wc-ajax=add_to_cart") ||
          new RegExp(`[?&]add-to-cart=${productId}(?:&|$)`).test(url)) {
        return true;
      }

      const postData = request.postData() || "";
      return request.method() === "POST" &&
        new RegExp(`(?:^|&)add-to-cart=${productId}(?:&|$)`).test(postData);
    }, { timeout: 15000 }).catch(() => null);

    await addButton.click();
    const addRequest = await addRequestPromise;
    const addResponse = addRequest ? await addRequest.response() : null;
    if (!addResponse) {
      const diagnostics = await page.evaluate(() => ({
        url: location.href,
        buttonText: document.querySelector("form.cart button.single_add_to_cart_button")?.textContent?.trim(),
        formAction: document.querySelector("form.cart")?.getAttribute("action"),
        bodyText: document.body.innerText.slice(0, 500),
      }));
      throw new Error(`Native Add to cart click produced no WooCommerce add request: ${JSON.stringify({ diagnostics, browserErrors })}`);
    }
    if (!addResponse.ok()) {
      throw new Error(`WooCommerce add-to-cart request returned HTTP ${addResponse.status()} at ${addResponse.url()}.`);
    }

    if (addResponse.url().includes("wc-ajax=add_to_cart")) {
      const payload = await addResponse.json();
      if (payload.error || !payload.cart_hash || !payload.fragments) {
        throw new Error(`WooCommerce AJAX add-to-cart did not confirm the product: ${JSON.stringify(payload)}`);
      }
    }

    const cartUrl = new URL("/cart/", base).toString();
    const cartResponse = await page.goto(cartUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    if (!cartResponse?.ok()) {
      throw new Error(`WooCommerce cart page returned HTTP ${cartResponse?.status() ?? "no response"}.`);
    }

    const cartText = (await page.locator("body").innerText()).toLowerCase();
    if (!cartText.includes("bizflow runtime http fixture")) {
      throw new Error(`WooCommerce received the add request but the shopper cart did not show the fixture: ${JSON.stringify({
        addRequestUrl: addResponse.url(),
        cartUrl: page.url(),
        cartText: cartText.slice(0, 900),
        browserErrors,
      })}`);
    }

    const cookies = await context.cookies(base);
    const sessionCookie = cookies.find((cookie) => cookie.name.startsWith("wp_woocommerce_session_"));
    if (!sessionCookie?.value) {
      throw new Error("Browser did not receive a WooCommerce customer session cookie.");
    }

    console.log("PASS: Chromium rendered the disposable WooCommerce product page.");
    console.log("PASS: Shopper clicked the native single-product Add to cart control.");
    console.log("PASS: WooCommerce processed the browser add-to-cart request.");
    console.log("PASS: WooCommerce cart contains the product added through the native storefront control.");
    console.log("PASS: Browser received a WooCommerce customer session cookie.");
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((error) => {
  console.error(`FAIL: ${error instanceof Error ? error.message : "browser storefront test failed"}`);
  process.exitCode = 1;
});
