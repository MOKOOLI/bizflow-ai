(function (global) {
  "use strict";
  var config = null;
  function init(options) {
    if (!options || typeof options.endpoint !== "string" || typeof options.trackingKey !== "string") {
      throw new Error("BizFlow.init requires endpoint and trackingKey.");
    }
    var endpoint = new URL(options.endpoint, global.location.href);
    if (endpoint.protocol !== "https:" && endpoint.hostname !== "localhost") {
      throw new Error("BizFlow tracking endpoint must use HTTPS.");
    }
    config = { endpoint: endpoint.toString(), trackingKey: options.trackingKey };
  }
  function trackAbandonedCheckout(data) {
    if (!config) return Promise.reject(new Error("Call BizFlow.init before tracking events."));
    if (!data || typeof data !== "object") return Promise.reject(new Error("Checkout data is required."));
    var payload = {
      event_type: "checkout.abandoned",
      checkout_id: String(data.checkoutId || data.cartId || ""),
      customer_id: data.customerId ? String(data.customerId) : undefined,
      email: data.email ? String(data.email) : undefined,
      total: data.total != null ? String(data.total) : undefined,
      currency: data.currency ? String(data.currency).toUpperCase() : undefined,
      page_url: global.location.origin + global.location.pathname
    };
    if (!payload.checkout_id) return Promise.reject(new Error("checkoutId or cartId is required."));
    return global.fetch(config.endpoint, {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        "X-BizFlow-Tracking-Key": config.trackingKey
      },
      body: JSON.stringify(payload)
    }).then(function (response) {
      if (!response.ok) throw new Error("BizFlow tracking request failed (" + response.status + ").");
      return response.json();
    });
  }
  global.BizFlow = { init: init, trackAbandonedCheckout: trackAbandonedCheckout };
})(window);
