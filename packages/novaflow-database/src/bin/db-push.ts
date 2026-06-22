import { runMigrations } from '../migrate';
import { createPool } from '../pool';

const url = process.env.DATABASE_URL ?? process.env.TEST_DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL or TEST_DATABASE_URL to push the schema.');
  process.exit(1);
}

const pool = createPool(url);
try {
  const applied = await runMigrations(pool);
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Schema already up to date.');
} finally {
  await pool.end();
}
