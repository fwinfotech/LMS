import { disconnectAll, getClient } from '../src/client';
import { DEMO_TENANT_ID } from '../src/testing/factories';

/** Idempotent seed: a deterministic demo tenant so dev/demos have a known org. Re-running is a no-op. */
async function main(): Promise<void> {
  const db = getClient('primary');
  await db.tenant.upsert({
    where: { id: DEMO_TENANT_ID },
    update: {},
    create: { id: DEMO_TENANT_ID, slug: 'demo', name: 'Demo University' },
  });
  process.stdout.write(`Seeded demo tenant ${DEMO_TENANT_ID}\n`);
  await disconnectAll();
}

void main();
