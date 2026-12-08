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

  try {
    const response = await page.goto(productUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    if (!response?.ok()) {
      throw new Error(`Product page returned HTTP ${response?.status() ?? "no response"}.`);
    }

    // Classic WooCommerce templates use .product_title; block themes can render
    // the product title as a normal H1 instead. Target the visible H1 by text.
    const title = page.locator("h1").filter({ hasText: "BizFlow Runtime HTTP Fixture" }).first();
    try {
      await title.waitFor({ state: "visible", timeout: 15000 });
    } catch {
      const diagnostics = await page.evaluate(() => ({
        url: location.href,
        documentTitle: document.title,
        productTitle: document.querySelector("h1")?.textContent?.trim() || null,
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
    await addButton.click();

    // Storefront themes expose add-to-cart feedback differently. Verify the
    // shopper-visible result against the actual cart instead of depending on
    // the classic .woocommerce-message markup.
    const cartUrl = new URL("/cart/", base).toString();
    const cartResponse = await page.goto(cartUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    if (!cartResponse?.ok()) {
      throw new Error(`WooCommerce cart page returned HTTP ${cartResponse?.status() ?? "no response"}.`);
    }

    const cartText = (await page.locator("body").innerText()).toLowerCase();
    if (!cartText.includes("bizflow runtime http fixture")) {
      throw new Error(`Added product was not present in the shopper cart: ${cartText.slice(0, 900)}`);
    }

    const cookies = await context.cookies(base);
    const sessionCookie = cookies.find((cookie) => cookie.name.startsWith("wp_woocommerce_session_"));
    if (!sessionCookie?.value) {
      throw new Error("Browser did not receive a WooCommerce customer session cookie.");
    }

    console.log("PASS: Chromium rendered the disposable WooCommerce product page.");
    console.log("PASS: A shopper clicked the native single-product Add to cart control.");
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
