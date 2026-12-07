const PAID_WOOCOMMERCE_STATUSES = new Set(["processing", "completed"]);

/**
 * WooCommerce's processing and completed states indicate payment has been
 * received (or the order has otherwise passed the paid-order transition).
 * Pending, on-hold, failed, cancelled and refunded orders must never be
 * counted as recovered revenue.
 */
export function isPaidCommerceOrderStatus(status: unknown): boolean {
  return typeof status === "string"
    && PAID_WOOCOMMERCE_STATUSES.has(status.trim().toLowerCase());
}
