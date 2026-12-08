<?php
/**
 * Runtime smoke test executed inside a real WordPress + WooCommerce install.
 * Outbound HTTP is intercepted by the companion delivery integration test.
 */
if (!defined('ABSPATH')) {
    fwrite(STDERR, "WordPress is not bootstrapped.\n");
    exit(1);
}
require_once ABSPATH . 'wp-admin/includes/plugin.php';
function bizflow_runtime_assert($condition, $message) {
    if (!$condition) {
        fwrite(STDERR, "FAIL: {$message}\n");
        exit(1);
    }
    echo "PASS: {$message}\n";
}
$plugin = 'bizflow-woocommerce-abandonment/bizflow-woocommerce-abandonment.php';
$table = $GLOBALS['wpdb']->prefix . 'bizflow_abandoned_checkouts';
bizflow_runtime_assert(is_plugin_active($plugin), 'BizFlow WooCommerce plugin is active');
bizflow_runtime_assert(class_exists('WooCommerce'), 'WooCommerce is loaded in WordPress');
$existing_table = $GLOBALS['wpdb']->get_var($GLOBALS['wpdb']->prepare(
    'SHOW TABLES LIKE %s',
    $GLOBALS['wpdb']->esc_like($table)
));
bizflow_runtime_assert($existing_table === $table, 'Plugin activation created the abandoned-checkout table');
bizflow_runtime_assert(wp_next_scheduled('bizflow_wc_cleanup_abandoned_checkouts') !== false, 'Plugin activation scheduled its cleanup event');
bizflow_runtime_assert(has_action('woocommerce_cart_updated', array('BizFlow_WooCommerce_Abandonment', 'capture_cart')) !== false, 'Cart update hook is registered');
bizflow_runtime_assert(has_action('woocommerce_add_to_cart', array('BizFlow_WooCommerce_Abandonment', 'capture_cart')) !== false, 'First add-to-cart event hook is registered');
bizflow_runtime_assert(has_action('woocommerce_checkout_order_processed', array('BizFlow_WooCommerce_Abandonment', 'mark_order_completed')) !== false, 'Classic checkout completion hook is registered');
bizflow_runtime_assert(has_action('woocommerce_store_api_checkout_order_processed', array('BizFlow_WooCommerce_Abandonment', 'mark_store_api_order_completed')) !== false, 'Store API checkout completion hook is registered');
// Exercise a real WooCommerce cart/session before testing outbound delivery.
require_once __DIR__ . '/cart-capture.php';

// Exercise classic checkout and Store API order-completion callbacks.
require_once __DIR__ . '/order-completion.php';

// Exercise delivery, payload signing, success state, and retry behavior before deactivation.
require_once __DIR__ . '/webhook-delivery.php';

deactivate_plugins($plugin);
bizflow_runtime_assert(!is_plugin_active($plugin), 'WordPress deactivated the plugin');
bizflow_runtime_assert(wp_next_scheduled('bizflow_wc_cleanup_abandoned_checkouts') === false, 'Plugin deactivation removed its cleanup event');
echo "WooCommerce runtime smoke integration passed.\n";
