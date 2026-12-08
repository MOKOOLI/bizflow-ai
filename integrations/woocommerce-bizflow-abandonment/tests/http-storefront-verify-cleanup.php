<?php
/**
 * Verify a successful HTTP capture when present, then always clean the fixture.
 */
if (!defined('ABSPATH') || !class_exists('WooCommerce') || !class_exists('BizFlow_WooCommerce_Abandonment')) {
    throw new RuntimeException('WordPress, WooCommerce, and BizFlow adapter are required.');
}
global $wpdb;
$table = $wpdb->prefix . 'bizflow_abandoned_checkouts';
$row = $wpdb->get_row(
    "SELECT session_hash, checkout_id, cart_hash, total FROM {$table} ORDER BY id DESC LIMIT 1",
    ARRAY_A
);
if ($row) {
    if (strpos($row['checkout_id'], 'wc_') !== 0 || !$row['cart_hash'] || (float) $row['total'] <= 0) {
        throw new RuntimeException('Latest storefront capture record is incomplete.');
    }
    $args = array($row['session_hash']);
    if (!wp_next_scheduled(BizFlow_WooCommerce_Abandonment::CRON_HOOK, $args)) {
        throw new RuntimeException('Storefront HTTP cart capture did not schedule abandonment processing.');
    }
    echo "PASS: storefront HTTP request persisted a checkout record and scheduled processing.\n";
    $wpdb->delete($table, array('session_hash' => $row['session_hash']), array('%s'));
    wp_clear_scheduled_hook(BizFlow_WooCommerce_Abandonment::CRON_HOOK, $args);
} else {
    echo "No storefront capture record found; cleaning disposable fixture after an earlier test failure.\n";
}
foreach (array('bizflow-runtime-http-fixture', 'bizflow-runtime-browser-fixture') as $fixture_slug) {
    $product = get_page_by_path($fixture_slug, OBJECT, 'product');
    if ($product) {
        wp_delete_post($product->ID, true);
    }
}
delete_option(BizFlow_WooCommerce_Abandonment::OPTION);
