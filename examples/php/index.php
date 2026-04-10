<?php
/**
 * JanusPlatform SDK Example — PHP
 *
 * Demonstrates the full lifecycle including real-time flag subscriptions:
 *   1. Register a tenant and authenticate
 *   2. Create an application, environment, and feature flag
 *   3. Connect to NATS using environment credentials
 *   4. Subscribe to flag change events
 *   5. Toggle a flag via the API and watch the subscriber react
 *
 * Requirements: PHP 8.1+, curl extension, composer
 *
 * Usage:
 *   composer install
 *   php index.php [base_url] [nats_host]
 */

require_once __DIR__ . '/vendor/autoload.php';

use Basis\Nats\Client;
use Basis\Nats\Configuration;

$BASE = $argv[1] ?? 'http://localhost:3000';
$NATS_HOST = $argv[2] ?? 'localhost';
$NATS_PORT = 4222;

// --- HTTP helpers ---

function request(string $method, string $path, ?array $body = null, ?string $token = null): array
{
    global $BASE;

    $ch = curl_init($BASE . $path);
    curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
    curl_setopt($ch, CURLOPT_CUSTOMREQUEST, $method);

    $headers = ['Content-Type: application/json'];
    if ($token) {
        $headers[] = 'Authorization: Bearer ' . $token;
    }
    curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);

    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
    }

    $response = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);

    $data = json_decode($response, true);

    if ($status >= 400) {
        throw new RuntimeException("$method $path → $status: $response");
    }

    return $data;
}

echo "\n--- JanusPlatform PHP SDK Example ---\n";
echo "API: {$BASE}  |  NATS: {$NATS_HOST}:{$NATS_PORT}\n\n";

// ── 1. Register & authenticate ──────────────────────────

$tenant = request('POST', '/tenants', ['name' => 'Acme Corp PHP']);
echo "[setup] Registered tenant \"{$tenant['name']}\" ({$tenant['id']})\n";

$auth = request('POST', '/auth/token', ['apiKey' => $tenant['apiKey']]);
$token = $auth['accessToken'];
echo "[setup] Authenticated — JWT acquired\n";

// ── 2. Create application + environment + flag ──────────

$app = request('POST', '/applications', ['name' => 'php-app'], $token);
echo "[setup] Created application \"{$app['name']}\" ({$app['id']})\n";

echo "[setup] Waiting 10s for operator to provision streams...\n";
sleep(10);

$env = request('POST', "/applications/{$app['id']}/environments", ['name' => 'staging'], $token);
echo "[setup] Created environment \"{$env['name']}\" ({$env['id']})\n";
echo "[setup] NATS credentials received (shown once — store securely)\n";

$flag = request('POST', "/applications/{$app['id']}/flags", [
    'key'         => 'maintenance-mode',
    'type'        => 'BOOLEAN',
    'description' => 'Enable maintenance page',
], $token);
echo "[setup] Created flag \"{$flag['key']}\"\n\n";

// Set initial state: disabled
$state = request('POST', "/applications/{$app['id']}/environments/{$env['id']}/flag-states", [
    'flagMetaId' => $flag['id'],
    'value'      => 'false',
    'enabled'    => false,
], $token);
$enabledStr = $state['enabled'] ? 'true' : 'false';
echo "[setup] Initial flag state: enabled={$enabledStr}, value={$state['value']}\n\n";

// ── 3. Connect to NATS as this environment ─────────────

$natsJwt  = $env['credentials']['natsUserJwt'];
$natsSeed = $env['credentials']['natsUserSeed'];

$config = new Configuration([
    'host' => $NATS_HOST,
    'port' => $NATS_PORT,
    'jwt'  => $natsJwt,
    'nkey' => $natsSeed,
]);

$client = new Client($config);
$client->connect();
echo "[nats] Connected to {$NATS_HOST}:{$NATS_PORT} as environment \"{$env['name']}\"\n";

// ── 4. Subscribe to flag state changes ──────────────────

$tenantId = str_replace('-', '_', $tenant['id']);
$appId    = str_replace('-', '_', $app['id']);
$envId    = str_replace('-', '_', $env['id']);
$subject  = "{$tenantId}.{$appId}.{$envId}.flags.state.>";

echo "[nats] Subscribing to: {$subject}\n";
echo "[nats] Waiting for flag changes...\n\n";

$client->subscribe($subject, function ($message) {
    $data = json_decode($message->body, true);
    $subject = $message->subject;
    $parts = explode('.', $subject);
    $eventType = end($parts);

    echo "[subscriber] Flag event received: {$eventType}\n";
    echo "[subscriber]   key={$data['key']}, value={$data['value']}, enabled=" . ($data['enabled'] ? 'true' : 'false') . "\n";

    // ── This is where your app reacts to flag changes ──
    if ($data['key'] === 'maintenance-mode' && $data['enabled']) {
        echo "[subscriber]   → Action: showing maintenance page to users\n";
    } elseif ($data['key'] === 'maintenance-mode' && !$data['enabled']) {
        echo "[subscriber]   → Action: maintenance page disabled, resuming normal service\n";
    }
    echo "\n";
});

// Give subscription a moment to set up
usleep(500_000);

// ── 5. Toggle flags via API — subscriber reacts ─────────

echo "[api] Toggling maintenance-mode ON...\n";
request('PATCH', "/applications/{$app['id']}/environments/{$env['id']}/flag-states/{$state['id']}", [
    'enabled' => true,
    'value'   => 'true',
], $token);

// Process incoming NATS messages
for ($i = 0; $i < 20; $i++) {
    $client->process(0);
    usleep(100_000);
}

echo "[api] Toggling maintenance-mode OFF...\n";
request('PATCH', "/applications/{$app['id']}/environments/{$env['id']}/flag-states/{$state['id']}", [
    'enabled' => false,
    'value'   => 'false',
], $token);

for ($i = 0; $i < 20; $i++) {
    $client->process(0);
    usleep(100_000);
}

// ── Cleanup ─────────────────────────────────────────────

echo "[cleanup] Disconnecting from NATS...\n";
$client->disconnect();
echo "[cleanup] Done\n\n";
