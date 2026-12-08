<?php
/**
 * Plugin Name: BizFlow AI — WooCommerce Abandoned Checkout
 * Description: Detects inactive WooCommerce carts and securely sends consent-aware abandonment events to BizFlow AI.
 * Version: 0.1.0
 * Requires at least: 6.2
 * Requires PHP: 7.4
 * Requires Plugins: woocommerce
 * Author: BizFlow AI
 * License: GPL-2.0-or-later
 * Text Domain: bizflow-woocommerce
 */

if (!defined('ABSPATH')) {
    exit;
}

final class BizFlow_WooCommerce_Abandonment {
    const VERSION = '0.1.0';
    const OPTION = 'bizflow_wc_abandonment_settings';
    const CRON_HOOK = 'bizflow_wc_check_abandoned_checkout';
    const CLEANUP_HOOK = 'bizflow_wc_cleanup_abandoned_checkouts';
    const DB_VERSION_OPTION = 'bizflow_wc_abandonment_db_version';

    public static function init() {
        add_action('plugins_loaded', array(__CLASS__, 'boot'));
        register_activation_hook(__FILE__, array(__CLASS__, 'activate'));
        register_deactivation_hook(__FILE__, array(__CLASS__, 'deactivate'));
    }

    public static function activate() {
        self::create_table();
        if (!wp_next_scheduled(self::CLEANUP_HOOK)) {
            wp_schedule_event(time() + HOUR_IN_SECONDS, 'daily', self::CLEANUP_HOOK);
        }
        update_option(self::DB_VERSION_OPTION, self::VERSION);
    }

    public static function deactivate() {
        $cleanup = wp_next_scheduled(self::CLEANUP_HOOK);
        while ($cleanup) {
            wp_unschedule_event($cleanup, self::CLEANUP_HOOK);
            $cleanup = wp_next_scheduled(self::CLEANUP_HOOK);
        }
        $timestamp = wp_next_scheduled(self::CRON_HOOK);
        while ($timestamp) {
            wp_unschedule_event($timestamp, self::CRON_HOOK);
            $timestamp = wp_next_scheduled(self::CRON_HOOK);
        }
    }

    private static function table_name() {
        global $wpdb;
        return $wpdb->prefix . 'bizflow_abandoned_checkouts';
    }

    private static function create_table() {
        global $wpdb;
        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        $table = self::table_name();
        $charset = $wpdb->get_charset_collate();
        $sql = "CREATE TABLE {$table} (
            id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
            session_hash char(64) NOT NULL,
            checkout_id varchar(80) NOT NULL,
            customer_id varchar(80) NULL,
            customer_email varchar(190) NULL,
            cart_hash varchar(64) NOT NULL DEFAULT '',
            total decimal(18,4) NOT NULL DEFAULT 0,
            currency char(3) NOT NULL DEFAULT '',
            last_activity datetime NOT NULL,
            completed_at datetime NULL,
            sent_at datetime NULL,
            delivery_attempts smallint(5) unsigned NOT NULL DEFAULT 0,
            created_at datetime NOT NULL,
            updated_at datetime NOT NULL,
            PRIMARY KEY  (id),
            UNIQUE KEY session_hash (session_hash),
            KEY pending_check (completed_at, sent_at, last_activity)
        ) {$charset};";
        dbDelta($sql);
    }

    public static function boot() {
        if (!class_exists('WooCommerce')) {
            return;
        }

        add_action('woocommerce_cart_updated', array(__CLASS__, 'capture_cart'), 20);
        // Capture immediately when a shopper adds the first item to the cart.
        add_action('woocommerce_add_to_cart', array(__CLASS__, 'capture_cart'), 20, 0);
        add_action('woocommerce_checkout_update_order_review', array(__CLASS__, 'capture_checkout_review'), 20, 1);
        add_action('woocommerce_checkout_order_processed', array(__CLASS__, 'mark_order_completed'), 20, 3);
        add_action('woocommerce_store_api_checkout_order_processed', array(__CLASS__, 'mark_store_api_order_completed'), 20, 1);
        add_action(self::CRON_HOOK, array(__CLASS__, 'check_abandoned_checkout'), 10, 1);
        add_action(self::CLEANUP_HOOK, array(__CLASS__, 'cleanup_old_records'));

        add_action('admin_menu', array(__CLASS__, 'admin_menu'));
        add_action('admin_init', array(__CLASS__, 'register_settings'));

        if (get_option(self::DB_VERSION_OPTION) !== self::VERSION) {
            self::create_table();
            update_option(self::DB_VERSION_OPTION, self::VERSION);
        }
        if (!wp_next_scheduled(self::CLEANUP_HOOK)) {
            wp_schedule_event(time() + HOUR_IN_SECONDS, 'daily', self::CLEANUP_HOOK);
        }
    }

    private static function settings() {
        $defaults = array(
            'enabled' => 'no',
            'endpoint' => '',
            'secret' => '',
            'inactivity_minutes' => 30,
        );
        return wp_parse_args(get_option(self::OPTION, array()), $defaults);
    }

    private static function session_hash() {
        if (!function_exists('WC') || !WC() || !WC()->session) {
            return '';
        }
        $session_id = WC()->session->get_customer_id();
        if (!$session_id) {
            return '';
        }
        return hash_hmac('sha256', (string) $session_id, wp_salt('auth'));
    }

    public static function capture_checkout_review($posted_data) {
        parse_str((string) $posted_data, $data);
        $email = isset($data['billing_email']) ? sanitize_email($data['billing_email']) : '';
        self::capture_cart($email);
    }

    public static function capture_cart($email_override = '') {
        $settings = self::settings();
        if ($settings['enabled'] !== 'yes' || !function_exists('WC') || !WC() || !WC()->cart) {
            return;
        }

        if (WC()->cart->is_empty()) {
            self::mark_current_session_completed();
            return;
        }

        $session_hash = self::session_hash();
        if (!$session_hash) {
            return;
        }

        $email = $email_override ? sanitize_email($email_override) : '';
        if (!$email && WC()->customer) {
            $email = sanitize_email(WC()->customer->get_billing_email());
        }

        $customer_id = get_current_user_id();
        if (!$customer_id && WC()->session) {
            $customer_id = absint(WC()->session->get('customer_id'));
        }
        $cart_hash = WC()->cart->get_cart_hash();
        $total = wc_format_decimal(WC()->cart->get_total('edit'), 4);
        $currency = strtoupper(get_woocommerce_currency());
        $checkout_id = 'wc_' . substr($session_hash, 0, 40);
        $now = current_time('mysql', true);

        global $wpdb;
        $table = self::table_name();
        $wpdb->query(
            $wpdb->prepare(
                "INSERT INTO {$table}
                    (session_hash, checkout_id, customer_id, customer_email, cart_hash, total, currency, last_activity, created_at, updated_at)
                 VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                 ON DUPLICATE KEY UPDATE
                    checkout_id = VALUES(checkout_id),
                    customer_id = VALUES(customer_id),
                    customer_email = COALESCE(NULLIF(VALUES(customer_email), ''), customer_email),
                    cart_hash = VALUES(cart_hash),
                    total = VALUES(total),
                    currency = VALUES(currency),
                    last_activity = VALUES(last_activity),
                    completed_at = NULL,
                    sent_at = NULL,
                    delivery_attempts = 0,
                    updated_at = VALUES(updated_at)",
                $session_hash,
                $checkout_id,
                $customer_id ? (string) $customer_id : null,
                $email,
                $cart_hash,
                $total,
                $currency,
                $now,
                $now,
                $now
            )
        );

        $args = array($session_hash);
        $next = wp_next_scheduled(self::CRON_HOOK, $args);
        if ($next) {
            wp_unschedule_event($next, self::CRON_HOOK, $args);
        }
        $minutes = max(15, min(1440, absint($settings['inactivity_minutes'])));
        wp_schedule_single_event(time() + ($minutes * MINUTE_IN_SECONDS), self::CRON_HOOK, $args);
    }

    public static function mark_order_completed($order_id, $posted_data = array(), $order = null) {
        $session_completed = self::mark_current_session_completed();
        if (!$session_completed && $order_id) {
            self::mark_order_email_completed(wc_get_order($order_id));
        }
    }

    public static function mark_store_api_order_completed($order) {
        $session_completed = self::mark_current_session_completed();
        if (!$session_completed) {
            self::mark_order_email_completed($order);
        }
    }

    private static function mark_current_session_completed() {
        $hash = self::session_hash();
        if (!$hash) {
            return false;
        }
        global $wpdb;
        $updated = $wpdb->update(
            self::table_name(),
            array('completed_at' => current_time('mysql', true), 'updated_at' => current_time('mysql', true)),
            array('session_hash' => $hash, 'completed_at' => null),
            array('%s', '%s'),
            array('%s', '%s')
        );
        return $updated !== false && $updated > 0;
    }

    private static function mark_order_email_completed($order) {
        if (!$order || !is_a($order, 'WC_Order')) {
            return;
        }
        $email = sanitize_email($order->get_billing_email());
        if (!$email) {
            return;
        }
        global $wpdb;
        $wpdb->query(
            $wpdb->prepare(
                "UPDATE " . self::table_name() . "
                 SET completed_at = %s, updated_at = %s
                 WHERE id = (
                    SELECT id FROM (
                        SELECT id FROM " . self::table_name() . "
                        WHERE customer_email = %s AND completed_at IS NULL
                          AND created_at >= %s
                        ORDER BY last_activity DESC, id DESC
                        LIMIT 1
                    ) AS latest_checkout
                 )",
                current_time('mysql', true),
                current_time('mysql', true),
                $email,
                gmdate('Y-m-d H:i:s', time() - DAY_IN_SECONDS)
            )
        );
    }

    public static function check_abandoned_checkout($session_hash) {
        $settings = self::settings();
        if ($settings['enabled'] !== 'yes' || !$settings['endpoint'] || !$settings['secret']) {
            return;
        }

        global $wpdb;
        $row = $wpdb->get_row(
            $wpdb->prepare("SELECT * FROM " . self::table_name() . " WHERE session_hash = %s LIMIT 1", $session_hash),
            ARRAY_A
        );
        if (!$row || $row['completed_at'] || $row['sent_at'] || (int) $row['delivery_attempts'] >= 5) {
            return;
        }

        $minutes = max(15, min(1440, absint($settings['inactivity_minutes'])));
        $last_activity = strtotime($row['last_activity'] . ' UTC');
        if (!$last_activity || (time() - $last_activity) < ($minutes * MINUTE_IN_SECONDS)) {
            wp_schedule_single_event(time() + ($minutes * MINUTE_IN_SECONDS), self::CRON_HOOK, array($session_hash));
            return;
        }

        if ((float) $row['total'] <= 0 || !preg_match('/^[A-Z]{3}$/', $row['currency'])) {
            return;
        }

        $payload = array(
            'event_type' => 'checkout.abandoned',
            'checkout_id' => $row['checkout_id'],
            'customer_id' => $row['customer_id'] ? (string) $row['customer_id'] : null,
            'email' => $row['customer_email'] ? (string) $row['customer_email'] : null,
            'total' => (string) $row['total'],
            'currency' => $row['currency'],
            'created_at' => gmdate('c', $last_activity),
            'source' => 'bizflow_woocommerce_adapter',
        );
        $body = wp_json_encode($payload);
        if (!$body) {
            return;
        }

        $signature = base64_encode(hash_hmac('sha256', $body, $settings['secret'], true));
        // Use WordPress's safe HTTP API to reject private/local targets and unsafe redirects.
        // Endpoint validation at settings-save time is not sufficient for stored or tampered options.
        $response = wp_safe_remote_post($settings['endpoint'], array(
            'timeout' => 15,
            'redirection' => 0,
            'blocking' => true,
            'headers' => array(
                'Content-Type' => 'application/json',
                'X-BizFlow-Signature' => 'sha256=' . $signature,
                'X-WC-Webhook-Delivery-ID' => 'bizflow-' . $row['checkout_id'] . '-' . (string) $last_activity,
                'X-WC-Webhook-Topic' => 'checkout.abandoned',
                'User-Agent' => 'BizFlow-WooCommerce/' . self::VERSION,
            ),
            'body' => $body,
            'data_format' => 'body',
        ));

        $status = is_wp_error($response) ? 0 : (int) wp_remote_retrieve_response_code($response);
        if ($status >= 200 && $status < 300) {
            $wpdb->update(
                self::table_name(),
                array('sent_at' => current_time('mysql', true), 'updated_at' => current_time('mysql', true)),
                array('id' => (int) $row['id']),
                array('%s', '%s'),
                array('%d')
            );
            return;
        }

        $attempts = (int) $row['delivery_attempts'] + 1;
        $wpdb->update(
            self::table_name(),
            array('delivery_attempts' => $attempts, 'updated_at' => current_time('mysql', true)),
            array('id' => (int) $row['id']),
            array('%d', '%s'),
            array('%d')
        );
        if ($attempts < 5) {
            $delay = min(21600, 900 * (2 ** ($attempts - 1)));
            wp_schedule_single_event(time() + $delay, self::CRON_HOOK, array($session_hash));
        }
    }

    public static function cleanup_old_records() {
        global $wpdb;
        $wpdb->query(
            "DELETE FROM " . self::table_name() . "
             WHERE ((sent_at IS NOT NULL OR completed_at IS NOT NULL)
                    AND COALESCE(sent_at, completed_at) < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY))
                OR created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 90 DAY)"
        );
    }

    public static function admin_menu() {
        add_submenu_page(
            'woocommerce',
            __('BizFlow AI', 'bizflow-woocommerce'),
            __('BizFlow AI', 'bizflow-woocommerce'),
            'manage_woocommerce',
            'bizflow-woocommerce',
            array(__CLASS__, 'settings_page')
        );
    }

    public static function register_settings() {
        register_setting('bizflow_wc_settings', self::OPTION, array(
            'type' => 'array',
            'sanitize_callback' => array(__CLASS__, 'sanitize_settings'),
            'default' => array(),
        ));
    }

    public static function sanitize_settings($input) {
        $input = is_array($input) ? $input : array();
        $endpoint = isset($input['endpoint']) ? esc_url_raw(trim($input['endpoint'])) : '';
        $submitted_secret = isset($input['secret']) ? trim((string) $input['secret']) : '';
        $existing = self::settings();
        $secret = $submitted_secret !== '' ? $submitted_secret : (string) $existing['secret'];
        $minutes = isset($input['inactivity_minutes']) ? absint($input['inactivity_minutes']) : 30;

        if ($endpoint && (!wp_http_validate_url($endpoint) || strtolower((string) wp_parse_url($endpoint, PHP_URL_SCHEME)) !== 'https')) {
            add_settings_error(self::OPTION, 'invalid_endpoint', __('The BizFlow endpoint must be a valid HTTPS URL.', 'bizflow-woocommerce'));
            $endpoint = '';
        }
        if ($submitted_secret !== '' && strlen($submitted_secret) < 32) {
            add_settings_error(self::OPTION, 'invalid_secret', __('The signing secret appears too short. Copy the full secret from BizFlow.', 'bizflow-woocommerce'));
            $secret = (string) $existing['secret'];
        }

        return array(
            'enabled' => !empty($input['enabled']) ? 'yes' : 'no',
            'endpoint' => $endpoint,
            'secret' => $secret,
            'inactivity_minutes' => max(15, min(1440, $minutes ?: 30)),
        );
    }

    public static function settings_page() {
        if (!current_user_can('manage_woocommerce')) {
            return;
        }
        $settings = self::settings();
        ?>
        <div class="wrap">
            <h1><?php esc_html_e('BizFlow AI — Abandoned Checkout', 'bizflow-woocommerce'); ?></h1>
            <p><?php esc_html_e('Send signed, server-to-server checkout abandonment events to your BizFlow workspace. No customer message is sent by this plugin.', 'bizflow-woocommerce'); ?></p>
            <?php settings_errors(self::OPTION); ?>
            <form method="post" action="options.php">
                <?php settings_fields('bizflow_wc_settings'); ?>
                <table class="form-table" role="presentation">
                    <tr>
                        <th scope="row"><?php esc_html_e('Enable tracking', 'bizflow-woocommerce'); ?></th>
                        <td><label><input type="checkbox" name="<?php echo esc_attr(self::OPTION); ?>[enabled]" value="1" <?php checked($settings['enabled'], 'yes'); ?> /> <?php esc_html_e('Monitor cart and checkout activity', 'bizflow-woocommerce'); ?></label></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="bizflow-endpoint"><?php esc_html_e('BizFlow webhook endpoint', 'bizflow-woocommerce'); ?></label></th>
                        <td><input id="bizflow-endpoint" class="regular-text" type="url" name="<?php echo esc_attr(self::OPTION); ?>[endpoint]" value="<?php echo esc_attr($settings['endpoint']); ?>" placeholder="https://your-app.example/api/webhooks/commerce/ORG_ID/CONNECTION_ID" required /></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="bizflow-secret"><?php esc_html_e('Webhook signing secret', 'bizflow-woocommerce'); ?></label></th>
                        <td><input id="bizflow-secret" class="regular-text" type="password" autocomplete="new-password" name="<?php echo esc_attr(self::OPTION); ?>[secret]" value="" placeholder="<?php echo esc_attr($settings['secret'] !== '' ? __('Configured — leave blank to keep current secret', 'bizflow-woocommerce') : __('Paste the BizFlow signing secret', 'bizflow-woocommerce')); ?>" <?php echo $settings['secret'] === '' ? 'required' : ''; ?> /><p class="description"><?php esc_html_e('The saved secret is never displayed here. Leave this field blank to keep it, or enter a new secret to rotate it. It is stored in WordPress options and used only on the server.', 'bizflow-woocommerce'); ?></p></td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="bizflow-minutes"><?php esc_html_e('Inactivity threshold (minutes)', 'bizflow-woocommerce'); ?></label></th>
                        <td><input id="bizflow-minutes" type="number" min="15" max="1440" step="5" name="<?php echo esc_attr(self::OPTION); ?>[inactivity_minutes]" value="<?php echo esc_attr((string) $settings['inactivity_minutes']); ?>" /></td>
                    </tr>
                </table>
                <?php submit_button(); ?>
            </form>
            <hr />
            <p><strong><?php esc_html_e('Privacy and safety:', 'bizflow-woocommerce'); ?></strong> <?php esc_html_e('The adapter stores a pseudonymous session hash and checkout contact details locally so it can process the event. BizFlow does not treat an abandoned checkout as marketing consent. Unknown or denied consent creates a review-only opportunity; outbound messaging remains disabled until separately configured and approved.', 'bizflow-woocommerce'); ?></p>
        </div>
        <?php
    }
}

BizFlow_WooCommerce_Abandonment::init();
