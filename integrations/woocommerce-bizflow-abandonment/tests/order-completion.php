<?php
/**
 * Exercises both classic checkout and Store API order-completion callbacks
 * against a real WooCommerce order and a persisted checkout row.
 */
if (!defined('ABSPATH') || !class_exists('WooCommerce') || !class_exists('BizFlow_WooCommerce_Abandonment')) {
    throw new RuntimeException('WordPress, WooCommerce, and the BizFlow adapter are required.');
}

global $wpdb;
$table = $wpdb->prefix . 'bizflow_abandoned_checkouts';
$order = null;
$session_hash = '';

function bizflow_order_assert($condition, $message) {
    if (!$condition) {
        throw new RuntimeException('FAIL: ' . $message);
    }
    echo "PASS: {$message}\n";
}

try {
    if (!function_exists('wc_load_cart')) {
        throw new RuntimeException('WooCommerce cart/session loader is unavailable.');
    }
    wc_load_cart();
    if (!(WC()->session instanceof WC_Session)) {
        throw new RuntimeException('WooCommerce session is unavailable for order-completion testing.');
    }

    WC()->session->set_customer_session_cookie(true);
    $session_id = WC()->session->get_customer_id();
    if (!$session_id) {
        throw new RuntimeException('WooCommerce did not provide a customer session identifier.');
    }
    $session_hash = hash_hmac('sha256', (string) $session_id, wp_salt('auth'));

    $order = wc_create_order();
    if (is_wp_error($order) || !($order instanceof WC_Order)) {
        throw new RuntimeException('Could not create a WooCommerce order fixture.');
    }
    $order->set_billing_email('runtime-order@example.test');
    $order->set_total(12.50);
    $order->save();

    $now = current_time('mysql', true);
    $inserted = $wpdb->insert($table, array(
        'session_hash' => $session_hash,
        'checkout_id' => 'wc_runtime_order_completion',
        'customer_email' => 'runtime-order@example.test',
        'cart_hash' => 'runtime-order-cart-hash',
        'total' => '12.5000',
        'currency' => strtoupper(get_woocommerce_currency()),
        'last_activity' => $now,
        'created_at' => $now,
        'updated_at' => $now,
    ));
    bizflow_order_assert($inserted === 1, 'Order-completion checkout fixture was persisted');

    BizFlow_WooCommerce_Abandonment::mark_order_completed($order->get_id(), array(), $order);
    $classic_completed = $wpdb->get_var($wpdb->prepare(
        "SELECT completed_at FROM {$table} WHERE session_hash = %s",
        $session_hash
    ));
    bizflow_order_assert(!empty($classic_completed), 'Classic checkout callback marks the matching checkout as completed');

    $wpdb->update(
        $table,
        array('completed_at' => null, 'updated_at' => $now),
        array('session_hash' => $session_hash),
        array('%s', '%s'),
        array('%s')
    );

    BizFlow_WooCommerce_Abandonment::mark_store_api_order_completed($order);
    $store_api_completed = $wpdb->get_var($wpdb->prepare(
        "SELECT completed_at FROM {$table} WHERE session_hash = %s",
        $session_hash
    ));
    bizflow_order_assert(!empty($store_api_completed), 'Store API checkout callback marks the matching checkout as completed');

    // Simulate a checkout whose original WooCommerce session is no longer present.
    $fallback_session_hash = hash('sha256', 'bizflow-order-fallback-' . wp_generate_uuid4());
    $moved = $wpdb->update(
        $table,
        array('session_hash' => $fallback_session_hash, 'completed_at' => null, 'updated_at' => $now),
        array('session_hash' => $session_hash),
        array('%s', '%s', '%s'),
        array('%s')
    );
    bizflow_order_assert($moved === 1, 'Checkout fixture can be detached from the current WooCommerce session');

    BizFlow_WooCommerce_Abandonment::mark_order_completed($order->get_id(), array(), $order);
    $classic_email_completed = $wpdb->get_var($wpdb->prepare(
        "SELECT completed_at FROM {$table} WHERE session_hash = %s",
        $fallback_session_hash
    ));
    bizflow_order_assert(!empty($classic_email_completed), 'Classic checkout callback falls back to billing-email matching when the session is unavailable');

    $wpdb->update(
        $table,
        array('completed_at' => null, 'updated_at' => $now),
        array('session_hash' => $fallback_session_hash),
        array('%s', '%s'),
        array('%s')
    );

    BizFlow_WooCommerce_Abandonment::mark_store_api_order_completed($order);
    $store_api_email_completed = $wpdb->get_var($wpdb->prepare(
        "SELECT completed_at FROM {$table} WHERE session_hash = %s",
        $fallback_session_hash
    ));
    bizflow_order_assert(!empty($store_api_email_completed), 'Store API checkout callback falls back to billing-email matching when the session is unavailable');
    $session_hash = $fallback_session_hash;
} finally {
    if ($session_hash !== '') {
        $wpdb->delete($table, array('session_hash' => $session_hash), array('%s'));
    }
    if ($order instanceof WC_Order) {
        $order->delete(true);
    }
}

echo "WooCommerce order-completion integration passed.\n";
