#!/usr/bin/env node
/**
 * Browser-driven WooCommerce storefront smoke test.
 * Uses a disposable product in the isolated wp-env environment.
 */
import { chromium } from "playwright";

const base = (process.env.WP_ENV_TESTS_URL || "http://localhost:8888").replace(/\/$/, "");
const productId = process.env.BIZFLOW_FIXTURE_PRODUCT_ID;
const productUrl = process.env.BIZFLOW_FIXTURE_PRODUCT_URL;
const productTitle = process.env.BIZFLOW_FIXTURE_PRODUCT_TITLE || "BizFlow Runtime Browser Fixture";

async function main() {
  if (!/^\d+$/.test(productId || "") || !productUrl) {
    throw new Error("Fixture product ID and URL must be supplied by the isolated WordPress setup.");
  }

  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.setExtraHTTPHeaders({ "Cache-Control": "no-cache, no-store, max-age=0", Pragma: "no-cache" });
  const browserErrors = [];
  const observedRequests = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("request", (request) => observedRequests.push({
    method: request.method(),
    url: request.url(),
    postData: request.postData(),
    resourceType: request.resourceType(),
  }));

  try {
    const response = await page.goto(productUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    if (!response?.ok()) {
      throw new Error(`Product page returned HTTP ${response?.status() ?? "no response"}.`);
    }

    // Classic templates and block themes render the product title differently.
    const title = page.locator("h1").filter({ hasText: productTitle }).first();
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
    if (!renderedTitle.includes(productTitle)) {
      throw new Error(`Unexpected WooCommerce product title: ${renderedTitle}`);
    }

    // Assert a clean baseline. A stale WooCommerce session can otherwise make
    // the fixture appear in the cart before the shopper clicks the button.
    const cartUrl = new URL("/cart/", base).toString();
    await page.goto(`${cartUrl}?bizflow_cart_probe=${Date.now()}`, { waitUntil: "domcontentloaded", timeout: 30000 });
    const existingFixtureRow = page.locator(".woocommerce-cart-form .cart_item").filter({ hasText: productTitle }).first();
    if (await existingFixtureRow.count()) {
      const removeLink = existingFixtureRow.locator("a.remove").first();
      await removeLink.click();
      await page.waitForLoadState("domcontentloaded").catch(() => {});
    }
    const remainingFixtureRows = page.locator(".woocommerce-cart-form .cart_item").filter({ hasText: productTitle });
    if (await remainingFixtureRows.count()) {
      throw new Error(`Browser fixture remained in the WooCommerce cart before the native Add to cart click: ${JSON.stringify({ cartUrl: page.url(), cookies: await context.cookies(base), cartRows: await page.locator(".woocommerce-cart-form .cart_item").allTextContents() })}`);
    }

    await page.goto(productUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    const addButton = page.locator("form.cart button.single_add_to_cart_button").first();
    await addButton.waitFor({ state: "visible", timeout: 15000 });
    const preClickDiagnostics = await page.evaluate(() => {
      const form = document.querySelector("form.cart");
      const button = form?.querySelector("button.single_add_to_cart_button");
      return {
        url: location.href,
        buttonText: button?.textContent?.trim(),
        buttonType: button?.getAttribute("type"),
        buttonDisabled: button?.disabled,
        formMethod: form?.method,
        formAction: form?.action,
        formValid: form?.checkValidity(),
        noticeBeforeClick: document.querySelector(".woocommerce-message, .woocommerce-notices-wrapper")?.textContent?.trim() || null,
        cartCount: document.querySelector(".cart-contents .count, .wc-block-mini-cart__badge")?.textContent?.trim() || null,
      };
    });
    // Match WooCommerce's supported add-to-cart transports, including themes
    // that submit the native product form to its canonical URL.
    const addRequestPromise = page.waitForRequest((request) => {
      const url = new URL(request.url());
      const body = new URLSearchParams(request.postData() || "");
      return url.searchParams.get("wc-ajax") === "add_to_cart" ||
        url.searchParams.get("add-to-cart") === productId ||
        body.get("add-to-cart") === productId ||
        body.get("product_id") === productId;
    }, { timeout: 15000 }).catch(() => null);

    // Classic WooCommerce product forms submit by navigating to the product
    // permalink. Capture that navigation response as well as AJAX requests;
    // page-scoped JavaScript diagnostics are lost on a full-page navigation.
    const navigationPromise = page.waitForNavigation({
      waitUntil: "domcontentloaded",
      timeout: 15000,
    }).catch(() => null);

    await addButton.click();
    const [addRequest, navigationResponse] = await Promise.all([addRequestPromise, navigationPromise]);
    const navigationRequest = navigationResponse?.request() || null;
    const nativeFormSubmission = Boolean(
      navigationResponse && navigationRequest?.method() === "POST" &&
      navigationRequest.url() === preClickDiagnostics.formAction
    );
    const effectiveRequest = addRequest || (nativeFormSubmission ? navigationRequest : null);
    const addResponse = addRequest ? await addRequest.response() : (nativeFormSubmission ? navigationResponse : null);
    if (addResponse) await addResponse.finished();
    if (!addResponse || !effectiveRequest) {
      const diagnostics = await page.evaluate(() => ({
        url: location.href,
        buttonText: document.querySelector("form.cart button.single_add_to_cart_button")?.textContent?.trim(),
        formAction: document.querySelector("form.cart")?.getAttribute("action"),
        bodyText: document.body.innerText.slice(0, 500),
        cartNotice: document.querySelector(".woocommerce-message")?.textContent?.trim() || null,
        forms: [...document.forms].map((form) => ({ action: form.action, method: form.method, fields: [...new FormData(form).entries()] })),
      }));
      throw new Error(`Native Add to cart click produced no recognized WooCommerce add request: ${JSON.stringify({ preClickDiagnostics, navigation: navigationResponse ? { url: navigationResponse.url(), status: navigationResponse.status(), method: navigationRequest?.method(), postData: navigationRequest?.postData() } : null, diagnostics, browserErrors, observedRequests: observedRequests.slice(-60) })}`);
    }
    if (!addResponse.ok()) {
      throw new Error(`WooCommerce add-to-cart request returned HTTP ${addResponse.status()} at ${addResponse.url()}.`);
    }

    const requestDiagnostics = {
      method: effectiveRequest.method(),
      url: effectiveRequest.url(),
      postData: effectiveRequest.postData(),
      status: addResponse.status(),
      responseUrl: addResponse.url(),
      responseBody: (await addResponse.text()).slice(0, 1200),
      pageUrlAfterAdd: page.url(),
      cookiesAfterAdd: (await context.cookies(base)).map(({ name, value }) => ({ name, value: value.slice(0, 24) })),
    };

    if (addRequest && addResponse.url().includes("wc-ajax=add_to_cart")) {
      const payload = await addResponse.json();
      if (payload.error || !payload.cart_hash || !payload.fragments) {
        throw new Error(`WooCommerce AJAX add-to-cart did not confirm the product: ${JSON.stringify(payload)}`);
      }
    }

    const cartResponse = await page.goto(cartUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    if (!cartResponse?.ok()) {
      throw new Error(`WooCommerce cart page returned HTTP ${cartResponse?.status() ?? "no response"}.`);
    }

    // The active block theme may not render classic .cart_item markup.
    // Verify the shopper's persisted cart through WooCommerce Store API instead
    // of relying on theme-specific page text.
    const storeCart = await page.evaluate(async () => {
      const response = await fetch("/wp-json/wc/store/v1/cart", { credentials: "same-origin" });
      const body = await response.json().catch(() => null);
      return { status: response.status, body };
    });
    const cartItems = storeCart.body?.items || [];
    const fixtureInCart = cartItems.some((item) =>
      Number(item.product_id) === Number(productId) ||
      item.name?.toLowerCase() === productTitle.toLowerCase()
    );
    if (!storeCart.body || !fixtureInCart) {
      throw new Error(`WooCommerce received the native add request but Store API did not confirm the fixture in the shopper cart: ${JSON.stringify({
        requestDiagnostics,
        storeCartStatus: storeCart.status,
        cartItems: cartItems.map(({ product_id, name, quantity }) => ({ product_id, name, quantity })),
        cartUrl: page.url(),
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
