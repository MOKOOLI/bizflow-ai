<?php
/**
 * Prepare a disposable product and enable local cart capture for HTTP E2E.
 */
if (!defined('ABSPATH') || !class_exists('WooCommerce') || !class_exists('BizFlow_WooCommerce_Abandonment')) {
    throw new RuntimeException('WordPress, WooCommerce, and BizFlow adapter are required.');
}
// The disposable wp-env site may inherit WooCommerce's Coming Soon mode.
// Disable storefront gating so published fixture products are publicly rendered.
update_option('woocommerce_coming_soon', 'no');
update_option('woocommerce_store_pages_only', 'no');

$slug = 'bizflow-runtime-http-fixture';
$product = get_page_by_path($slug, OBJECT, 'product');
if ($product) {
    wp_delete_post($product->ID, true);
}
$fixture = new WC_Product_Simple();
$fixture->set_name('BizFlow Runtime HTTP Fixture');
$fixture->set_slug($slug);
$fixture->set_status('publish');
$fixture->set_regular_price('12.50');
$fixture->set_virtual(true);
$product_id = $fixture->save();
if (!$product_id) {
    throw new RuntimeException('Could not create HTTP fixture product.');
}

// Keep browser automation isolated from the HTTP test's cart/session lifecycle.
$browser_slug = 'bizflow-runtime-browser-fixture';
$browser_product = get_page_by_path($browser_slug, OBJECT, 'product');
if ($browser_product) {
    wp_delete_post($browser_product->ID, true);
}
$browser_fixture = new WC_Product_Simple();
$browser_fixture->set_name('BizFlow Runtime Browser Fixture');
$browser_fixture->set_slug($browser_slug);
$browser_fixture->set_status('publish');
$browser_fixture->set_regular_price('13.50');
$browser_fixture->set_virtual(true);
$browser_product_id = $browser_fixture->save();
if (!$browser_product_id) {
    throw new RuntimeException('Could not create browser fixture product.');
}
update_option(BizFlow_WooCommerce_Abandonment::OPTION, array(
    'enabled' => 'yes',
    'endpoint' => '',
    'secret' => '',
    'inactivity_minutes' => 15,
));
echo "Prepared disposable WooCommerce HTTP fixture product.\n";
