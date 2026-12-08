<?php
/**
 * Exercises the real adapter delivery method against WordPress's HTTP API.
 *
 * Requests are intercepted before network I/O. No external endpoint, store
 * credentials, customer messaging, or production data is used.
 */
if (!defined('ABSPATH') || !class_exists('BizFlow_WooCommerce_Abandonment')) {
    fwrite(STDERR, "WordPress and the active BizFlow adapter are required.\n");
    exit(1);
}

global $wpdb;
$table = $wpdb->prefix . 'bizflow_abandoned_checkouts';
$secret = 'runtime-test-signing-secret-at-least-32-chars';
$endpoint = 'https://example.com/bizflow-test-webhook';
$option = BizFlow_WooCommerce_Abandonment::OPTION;
$original_settings = get_option($option, false);
update_option($option, array(
    'enabled' => 'yes',
    'endpoint' => $endpoint,
    'secret' => $secret,
    'inactivity_minutes' => 15,
));

function bizflow_delivery_assert($condition, $message) {
    if (!$condition) {
        fwrite(STDERR, "FAIL: {$message}\n");
        exit(1);
    }
    echo "PASS: {$message}\n";
}

function bizflow_delivery_fixture($hash, $checkout_id) {
    global $wpdb;
    $table = $wpdb->prefix . 'bizflow_abandoned_checkouts';
    $old = gmdate('Y-m-d H:i:s', time() - 3600);
    $wpdb->insert($table, array(
        'session_hash' => $hash,
        'checkout_id' => $checkout_id,
        'customer_id' => null,
        'customer_email' => 'runtime@example.test',
        'cart_hash' => 'runtime-cart-hash',
        'total' => '49.9500',
        'currency' => 'USD',
        'last_activity' => $old,
        'completed_at' => null,
        'sent_at' => null,
        'delivery_attempts' => 0,
        'created_at' => $old,
        'updated_at' => $old,
    ));
}

$GLOBALS['bizflow_runtime_http_response'] = 202;
$GLOBALS['bizflow_runtime_http_request'] = null;
$intercept = function ($preempt, $args, $url) {
    $GLOBALS['bizflow_runtime_http_request'] = array('args' => $args, 'url' => $url);
    return array(
        'headers' => array(),
        'body' => '{"accepted":true}',
        'response' => array(
            'code' => (int) $GLOBALS['bizflow_runtime_http_response'],
            'message' => 'Runtime test response',
        ),
        'cookies' => array(),
        'filename' => null,
    );
};
add_filter('pre_http_request', $intercept, 10, 3);

$success_hash = hash('sha256', 'bizflow-runtime-success');
bizflow_delivery_fixture($success_hash, 'wc_runtime_success');
BizFlow_WooCommerce_Abandonment::check_abandoned_checkout($success_hash);

$request = $GLOBALS['bizflow_runtime_http_request'];
bizflow_delivery_assert(is_array($request), 'Abandoned checkout invokes the WordPress HTTP API');
bizflow_delivery_assert($request['url'] === $endpoint, 'Delivery targets the configured HTTPS endpoint');
$payload = json_decode($request['args']['body'], true);
bizflow_delivery_assert(is_array($payload) && $payload['event_type'] === 'checkout.abandoned', 'Delivery contains the expected abandonment event');
bizflow_delivery_assert($payload['checkout_id'] === 'wc_runtime_success', 'Delivery preserves the checkout identifier');
bizflow_delivery_assert($payload['total'] === '49.9500' && $payload['currency'] === 'USD', 'Delivery preserves amount and currency');
$expected_signature = 'sha256=' . base64_encode(hash_hmac('sha256', $request['args']['body'], $secret, true));
bizflow_delivery_assert(
    isset($request['args']['headers']['X-BizFlow-Signature'])
        && hash_equals($expected_signature, $request['args']['headers']['X-BizFlow-Signature']),
    'Delivery includes a valid HMAC-SHA256 signature'
);
$success_row = $wpdb->get_row($wpdb->prepare(
    "SELECT sent_at, delivery_attempts FROM {$table} WHERE session_hash = %s",
    $success_hash
), ARRAY_A);
bizflow_delivery_assert(!empty($success_row['sent_at']) && (int) $success_row['delivery_attempts'] === 0, 'A 2xx response marks the checkout as delivered');

$GLOBALS['bizflow_runtime_http_response'] = 503;
$GLOBALS['bizflow_runtime_http_request'] = null;
$retry_hash = hash('sha256', 'bizflow-runtime-retry');
bizflow_delivery_fixture($retry_hash, 'wc_runtime_retry');
BizFlow_WooCommerce_Abandonment::check_abandoned_checkout($retry_hash);
$retry_row = $wpdb->get_row($wpdb->prepare(
    "SELECT sent_at, delivery_attempts FROM {$table} WHERE session_hash = %s",
    $retry_hash
), ARRAY_A);
bizflow_delivery_assert((int) $retry_row['delivery_attempts'] === 1 && empty($retry_row['sent_at']), 'A non-2xx response increments the delivery attempt count');
bizflow_delivery_assert(
    wp_next_scheduled(BizFlow_WooCommerce_Abandonment::CRON_HOOK, array($retry_hash)) !== false,
    'A failed delivery schedules a retry'
);

remove_filter('pre_http_request', $intercept, 10);
$wpdb->delete($table, array('session_hash' => $success_hash), array('%s'));
$wpdb->delete($table, array('session_hash' => $retry_hash), array('%s'));
wp_clear_scheduled_hook(BizFlow_WooCommerce_Abandonment::CRON_HOOK, array($retry_hash));
if ($original_settings === false) {
    delete_option($option);
} else {
    update_option($option, $original_settings);
}

echo "WooCommerce webhook delivery integration passed.\n";
