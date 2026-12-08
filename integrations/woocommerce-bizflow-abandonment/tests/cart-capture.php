<?php
/**
 * Exercises a real WooCommerce product/cart/session and verifies that the
 * adapter persists the first add-to-cart event into its custom table.
 */
if (!defined('ABSPATH') || !class_exists('WooCommerce') || !class_exists('BizFlow_WooCommerce_Abandonment')) {
    fwrite(STDERR, "WordPress, WooCommerce, and the BizFlow adapter are required.\n");
    exit(1);
}

global $wpdb;
$table = $wpdb->prefix . 'bizflow_abandoned_checkouts';
$option = BizFlow_WooCommerce_Abandonment::OPTION;
$original_settings = get_option($option, false);
update_option($option, array(
    'enabled' => 'yes',
    'endpoint' => '',
    'secret' => '',
    'inactivity_minutes' => 15,
));

function bizflow_cart_assert($condition, $message) {
    if (!$condition) {
        fwrite(STDERR, "FAIL: {$message}\n");
        exit(1);
    }
    echo "PASS: {$message}\n";
}

$product = new WC_Product_Simple();
$product->set_name('BizFlow Runtime Cart Fixture');
$product->set_status('publish');
$product->set_regular_price('19.95');
$product->set_virtual(true);
$product_id = $product->save();
bizflow_cart_assert($product_id > 0, 'WooCommerce test product was created');

try {
    WC()->session->init();
    WC()->session->set_customer_session_cookie(true);
    $session_id = WC()->session->get_customer_id();
    bizflow_cart_assert(is_string($session_id) && $session_id !== '', 'WooCommerce session has a customer identifier');

    WC()->cart->empty_cart(true);
    $added = WC()->cart->add_to_cart($product_id, 1);
    bizflow_cart_assert($added !== false, 'A product was added through the real WooCommerce cart API');

    $session_hash = hash_hmac('sha256', (string) $session_id, wp_salt('auth'));
    $row = $wpdb->get_row($wpdb->prepare(
        "SELECT checkout_id, total, currency, cart_hash FROM {$table} WHERE session_hash = %s",
        $session_hash
    ), ARRAY_A);
    bizflow_cart_assert(is_array($row), 'The first add-to-cart event persisted a checkout record');
    bizflow_cart_assert(strpos($row['checkout_id'], 'wc_') === 0, 'The persisted checkout has a generated identifier');
    bizflow_cart_assert((float) $row['total'] > 0, 'The persisted checkout includes a positive cart total');
    bizflow_cart_assert((bool) $row['cart_hash'], 'The persisted checkout includes a cart hash');
    bizflow_cart_assert(wp_next_scheduled(BizFlow_WooCommerce_Abandonment::CRON_HOOK, array($session_hash)) !== false, 'The captured cart has an abandonment check scheduled');

    $wpdb->delete($table, array('session_hash' => $session_hash), array('%s'));
    wp_clear_scheduled_hook(BizFlow_WooCommerce_Abandonment::CRON_HOOK, array($session_hash));
} finally {
    WC()->cart->empty_cart(true);
    wp_delete_post($product_id, true);
    if ($original_settings === false) {
        delete_option($option);
    } else {
        update_option($option, $original_settings);
    }
}

echo "WooCommerce cart capture integration passed.\n";
