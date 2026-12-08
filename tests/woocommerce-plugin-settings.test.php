<?php
/**
 * Isolated contract tests for the WooCommerce adapter settings sanitizer.
 *
 * These tests stub the small WordPress API surface used by sanitize_settings().
 * They are not a substitute for running the plugin inside WordPress/WooCommerce.
 */

define('ABSPATH', __DIR__ . '/');
$GLOBALS['bizflow_test_options'] = array();
$GLOBALS['bizflow_test_settings_errors'] = array();
$GLOBALS['bizflow_test_hooks'] = array();

function __($text, $domain = null) {
    return $text;
}
function add_action($hook, $callback, $priority = 10, $accepted_args = 1) {
    $GLOBALS['bizflow_test_hooks'][] = array($hook, $callback, $priority, $accepted_args);
}
function register_activation_hook($file, $callback) {}
function register_deactivation_hook($file, $callback) {}
function get_option($name, $default = false) {
    return array_key_exists($name, $GLOBALS['bizflow_test_options'])
        ? $GLOBALS['bizflow_test_options'][$name]
        : $default;
}
function wp_parse_args($args, $defaults = array()) {
    return array_merge($defaults, is_array($args) ? $args : array());
}
function esc_url_raw($url) {
    return trim((string) $url);
}
function wp_http_validate_url($url) {
    $parts = parse_url($url);
    return is_array($parts)
        && !empty($parts['host'])
        && isset($parts['scheme'])
        && in_array(strtolower($parts['scheme']), array('http', 'https'), true);
}
function wp_parse_url($url, $component = -1) {
    return parse_url($url, $component);
}
function absint($value) {
    return abs((int) $value);
}
function add_settings_error($setting, $code, $message) {
    $GLOBALS['bizflow_test_settings_errors'][] = array($setting, $code, $message);
}

require_once __DIR__ . '/../integrations/woocommerce-bizflow-abandonment/bizflow-woocommerce-abandonment.php';

function expect_same($expected, $actual, $message) {
    if ($expected !== $actual) {
        fwrite(STDERR, "FAIL: {$message}\nExpected: " . var_export($expected, true) . "\nActual: " . var_export($actual, true) . "\n");
        exit(1);
    }
}
function expect_true($actual, $message) {
    expect_same(true, (bool) $actual, $message);
}
function reset_settings_fixture($saved = array()) {
    $GLOBALS['bizflow_test_options'][BizFlow_WooCommerce_Abandonment::OPTION] = $saved;
    $GLOBALS['bizflow_test_settings_errors'] = array();
}

// Blank secret retains the existing value; HTTPS is accepted and minutes are clamped.
$existing_secret = str_repeat('s', 40);
reset_settings_fixture(array('secret' => $existing_secret));
$result = BizFlow_WooCommerce_Abandonment::sanitize_settings(array(
    'enabled' => '1',
    'endpoint' => 'https://staging.example.test/api/webhooks/commerce/org/connection',
    'secret' => '',
    'inactivity_minutes' => '3',
));
expect_same('yes', $result['enabled'], 'tracking can be enabled explicitly');
expect_same('https://staging.example.test/api/webhooks/commerce/org/connection', $result['endpoint'], 'valid HTTPS endpoint is retained');
expect_same($existing_secret, $result['secret'], 'blank secret preserves the configured secret');
expect_same(15, $result['inactivity_minutes'], 'minimum inactivity threshold is enforced');
expect_same(0, count($GLOBALS['bizflow_test_settings_errors']), 'valid HTTPS configuration emits no settings error');

// HTTP endpoints are rejected and a previously saved secret is not erased.
reset_settings_fixture(array('secret' => $existing_secret));
$result = BizFlow_WooCommerce_Abandonment::sanitize_settings(array(
    'enabled' => '1',
    'endpoint' => 'http://staging.example.test/webhook',
    'secret' => '',
    'inactivity_minutes' => '30',
));
expect_same('', $result['endpoint'], 'non-HTTPS endpoint is cleared');
expect_same($existing_secret, $result['secret'], 'invalid endpoint does not erase the saved secret');
expect_same('invalid_endpoint', $GLOBALS['bizflow_test_settings_errors'][0][1], 'invalid endpoint reports a settings error');

// A short replacement secret is rejected without replacing the existing secret.
reset_settings_fixture(array('secret' => $existing_secret));
$result = BizFlow_WooCommerce_Abandonment::sanitize_settings(array(
    'endpoint' => 'https://staging.example.test/webhook',
    'secret' => 'too-short',
    'inactivity_minutes' => '30',
));
expect_same($existing_secret, $result['secret'], 'short replacement secret cannot overwrite the saved secret');
expect_same('invalid_secret', $GLOBALS['bizflow_test_settings_errors'][0][1], 'short secret reports a settings error');

// A sufficiently long replacement secret is accepted.
$new_secret = str_repeat('n', 48);
reset_settings_fixture(array('secret' => $existing_secret));
$result = BizFlow_WooCommerce_Abandonment::sanitize_settings(array(
    'endpoint' => 'https://staging.example.test/webhook',
    'secret' => $new_secret,
    'inactivity_minutes' => '9999',
));
expect_same($new_secret, $result['secret'], 'valid replacement secret is accepted');
expect_same(1440, $result['inactivity_minutes'], 'maximum inactivity threshold is enforced');

// Tracking remains disabled unless the submitted settings explicitly enable it.
reset_settings_fixture(array('secret' => $existing_secret));
$result = BizFlow_WooCommerce_Abandonment::sanitize_settings(array(
    'endpoint' => '',
    'secret' => '',
    'inactivity_minutes' => '60',
));
expect_same('no', $result['enabled'], 'omitted enabled flag defaults to disabled');

fwrite(STDOUT, "PASS WooCommerce settings contract tests (5 scenarios)\n");
