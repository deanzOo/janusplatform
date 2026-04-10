import { createOperator, createAccount, createUser } from '@nats-io/nkeys';
import { encodeOperator, encodeAccount, encodeUser } from '@nats-io/jwt';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

function updateEnvFile(filePath: string, updates: Record<string, string>) {
  let content: string;
  try {
    content = readFileSync(filePath, 'utf-8');
  } catch {
    content = '';
  }

  for (const [key, value] of Object.entries(updates)) {
    const regex = new RegExp(`^${key}=.*$`, 'm');
    if (regex.test(content)) {
      content = content.replace(regex, `${key}=${value}`);
    } else {
      content = content.trimEnd() + `\n${key}=${value}\n`;
    }
  }

  writeFileSync(filePath, content);
  console.log(`  Updated ${filePath}`);
}

function generateNatsConfig(
  operatorJwt: string,
  systemPub: string,
  systemJwt: string,
  mgmtPub: string,
  mgmtJwt: string,
) {
  const configPath = resolve(ROOT, 'nats-cluster.conf');
  let content = readFileSync(configPath, 'utf-8');

  // Replace operator JWT
  content = content.replace(
    /^operator:\s+.+$/m,
    `operator: ${operatorJwt}`,
  );

  // Replace system_account
  content = content.replace(
    /^system_account:\s+.+$/m,
    `system_account: ${systemPub}`,
  );

  // Replace resolver_preload block
  content = content.replace(
    /resolver_preload:\s*\{[^}]*\}/s,
    `resolver_preload: {\n  ${systemPub}: ${systemJwt}\n  ${mgmtPub}: ${mgmtJwt}\n}`,
  );

  writeFileSync(configPath, content);
  console.log(`  Updated ${configPath}`);
}

async function generateOperator() {
  try {
    // 1. Operator
    const operatorKeyPair = createOperator();
    const operatorJwt = await encodeOperator('JanusPlatform', operatorKeyPair);
    const operatorSeed = new TextDecoder().decode(operatorKeyPair.getSeed());

    // 2. SYS Account (NATS Internal - NO JetStream allowed)
    const systemKeyPair = createAccount();
    const systemJwt = await encodeAccount(
      'SYS',
      systemKeyPair,
      {
        limits: {
            conn: -1,
            subs: -1,
            payload: -1,
            imports: -1,
            exports: -1
        },
        exports: [{
          name: "ClaimUpdate",
          subject: "$SYS.REQ.CLAIMS.UPDATE",
          type: "service"
        }]
      },
      { signer: operatorKeyPair }
    );
    const systemPub = systemKeyPair.getPublicKey();

    // 3. JANUS_MGMT Account (For our internal streams & KV)
    const mgmtKeyPair = createAccount();
    const mgmtJwt = await encodeAccount(
      'JANUS_MGMT',
      mgmtKeyPair,
      {
        limits: {
          conn: -1,
          subs: -1,
          payload: -1,
          imports: -1,
          exports: -1,
          mem_storage: 1024 * 1024 * 128, // 128MB
          disk_storage: 1024 * 1024 * 1024, // 1GB
          streams: 100,
          consumer: 100
        },
        imports: [{
          name: "ClaimUpdate",
          account: systemPub,
          subject: "$SYS.REQ.CLAIMS.UPDATE",
          type: "service"
        }]
      },
      { signer: operatorKeyPair }
    );
    const mgmtPub = mgmtKeyPair.getPublicKey();

    // 4. Control Plane User (In MGMT Account)
    const cpKeyPair = createUser();
    const cpJwt = await encodeUser(
      'janus-control-plane', cpKeyPair, mgmtKeyPair,
      {
        pub: { allow: ["ops.provision.>", "$JS.API.>", "$SYS.REQ.CLAIMS.UPDATE"] },
        sub: { allow: ["_INBOX.>", "$JS.API.>"] }
      }
    );
    const cpSeed = new TextDecoder().decode(cpKeyPair.getSeed());

    // 5. Provisioner Worker User (In MGMT Account)
    const pwKeyPair = createUser();
    const pwJwt = await encodeUser(
      'janus-provisioning-worker', pwKeyPair, mgmtKeyPair,
      {
        pub: { allow: ["$JS.API.>", "$JS.ACK.>"] },
        sub: { allow: ["ops.provision.>", "$JS.API.>", "_INBOX.>"] }
      }
    );
    const pwSeed = new TextDecoder().decode(pwKeyPair.getSeed());

    // Write files
    console.log('Generating NATS operator credentials...\n');

    console.log('[1/3] nats-cluster.conf');
    generateNatsConfig(operatorJwt, systemPub, systemJwt, mgmtPub, mgmtJwt);

    console.log('[2/3] control-plane/.env');
    updateEnvFile(resolve(ROOT, 'control-plane/.env'), {
      NATS_OPERATOR_SEED: operatorSeed,
      NATS_CONTROL_PLANE_USER_JWT: cpJwt,
      NATS_CONTROL_PLANE_USER_SEED: cpSeed,
    });

    console.log('[3/3] operator/.env');
    updateEnvFile(resolve(ROOT, 'operator/.env'), {
      NATS_PROVISIONER_USER_JWT: pwJwt,
      NATS_PROVISIONER_USER_SEED: pwSeed,
    });

    console.log('\nDone! All credentials regenerated.');

  } catch (err) {
    console.error('Script failed:', err);
    process.exit(1);
  }
}

generateOperator();
