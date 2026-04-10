/**
 * JanusPlatform SDK Example — TypeScript / Node.js
 *
 * Demonstrates the full lifecycle including real-time flag subscriptions:
 *   1. Register a tenant and authenticate
 *   2. Create an application, environment, and feature flag
 *   3. Connect to NATS using environment credentials
 *   4. Subscribe to flag change events
 *   5. Toggle a flag via the API and watch the subscriber react
 *
 * Usage:
 *   pnpm install
 *   npx tsx index.ts [base_url] [nats_host]
 */

import { connect, jwtAuthenticator } from "@nats-io/transport-node";
import { jetstream } from "@nats-io/jetstream";

const BASE = process.argv[2] ?? "http://localhost:3000";
const NATS_HOST = process.argv[3] ?? "localhost:4222";

// --- HTTP helpers ---

async function request(
  method: string,
  path: string,
  body?: object,
  token?: string
): Promise<any> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

async function main() {
  console.log(`\n--- JanusPlatform TypeScript SDK Example ---`);
  console.log(`API: ${BASE}  |  NATS: ${NATS_HOST}\n`);

  // ── 1. Register & authenticate ──────────────────────────

  const tenant = await request("POST", "/tenants", { name: "Acme Corp" });
  console.log(`[setup] Registered tenant "${tenant.name}" (${tenant.id})`);

  const { accessToken: token } = await request("POST", "/auth/token", {
    apiKey: tenant.apiKey,
  });
  console.log(`[setup] Authenticated — JWT acquired`);

  // ── 2. Create application + environment + flag ──────────

  const app = await request("POST", "/applications", { name: "web-app" }, token);
  console.log(`[setup] Created application "${app.name}" (${app.id})`);

  console.log(`[setup] Waiting 10s for operator to provision streams...`);
  await new Promise((r) => setTimeout(r, 10000));

  const env = await request(
    "POST",
    `/applications/${app.id}/environments`,
    { name: "production" },
    token
  );
  console.log(`[setup] Created environment "${env.name}" (${env.id})`);
  console.log(`[setup] NATS credentials received (shown once — store securely)`);

  const flag = await request(
    "POST",
    `/applications/${app.id}/flags`,
    { key: "dark-mode", type: "BOOLEAN", description: "Enable dark mode" },
    token
  );
  console.log(`[setup] Created flag "${flag.key}"\n`);

  // Set initial state: disabled
  const state = await request(
    "POST",
    `/applications/${app.id}/environments/${env.id}/flag-states`,
    { flagMetaId: flag.id, value: "false", enabled: false },
    token
  );
  console.log(`[setup] Initial flag state: enabled=${state.enabled}, value=${state.value}\n`);

  // ── 3. Connect to NATS as this environment ─────────────

  const nc = await connect({
    servers: NATS_HOST,
    name: "sdk-example-subscriber",
    authenticator: jwtAuthenticator(
      env.credentials.natsUserJwt,
      new TextEncoder().encode(env.credentials.natsUserSeed)
    ),
  });
  console.log(`[nats] Connected to ${NATS_HOST} as environment "${env.name}"`);

  const js = jetstream(nc);

  // ── 4. Subscribe to flag state changes ──────────────────

  const tenantId = tenant.id.replaceAll("-", "_");
  const appId = app.id.replaceAll("-", "_");
  const envId = env.id.replaceAll("-", "_");
  const subject = `${tenantId}.${appId}.${envId}.flags.state.>`;

  console.log(`[nats] Subscribing to: ${subject}`);
  console.log(`[nats] Waiting for flag changes...\n`);

  // Ordered consumer — ephemeral, delivers from now, no ack needed
  const consumer = await js.consumers.get(`APP_${appId}_EVENTS`);
  const sub = await consumer.consume();

  const messageHandler = (async () => {
    for await (const msg of sub) {
      // Only react to flag state events, skip meta events
      if (!msg.subject.includes(".flags.state.")) {
        msg.ack();
        continue;
      }

      const data = msg.json<any>();
      const eventType = msg.subject.split(".").pop(); // "created" or "updated"

      console.log(`[subscriber] Flag event received: ${eventType}`);
      console.log(`[subscriber]   key=${data.key}, value=${data.value}, enabled=${data.enabled}`);

      // ── This is where your app reacts to flag changes ──
      if (data.key === "dark-mode" && data.enabled) {
        console.log(`[subscriber]   → Action: enabling dark mode stylesheet`);
      } else if (data.key === "dark-mode" && !data.enabled) {
        console.log(`[subscriber]   → Action: reverting to light mode`);
      }
      console.log();
      msg.ack();
    }
  })();

  // Give the consumer a moment to set up
  await new Promise((r) => setTimeout(r, 1000));

  // ── 5. Toggle flags via API — subscriber reacts ─────────

  console.log(`[api] Toggling dark-mode ON...`);
  await request(
    "PATCH",
    `/applications/${app.id}/environments/${env.id}/flag-states/${state.id}`,
    { enabled: true, value: "true" },
    token
  );

  // Wait for event to propagate
  await new Promise((r) => setTimeout(r, 2000));

  console.log(`[api] Toggling dark-mode OFF...`);
  await request(
    "PATCH",
    `/applications/${app.id}/environments/${env.id}/flag-states/${state.id}`,
    { enabled: false, value: "false" },
    token
  );

  await new Promise((r) => setTimeout(r, 2000));

  // ── Cleanup ─────────────────────────────────────────────

  console.log(`[cleanup] Disconnecting from NATS...`);
  sub.stop();
  await nc.drain();
  console.log(`[cleanup] Done\n`);
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
