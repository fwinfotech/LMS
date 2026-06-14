import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Client } from 'pg';

/** Applies the non-declarative migrations-extra SQL after `prisma migrate deploy` (idempotent). */
async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (url === undefined || url === '') {
    throw new Error('DATABASE_URL is required to apply migrations-extra');
  }
  const here = dirname(new URL(import.meta.url).pathname);
  const sql = readFileSync(
    join(here, '..', 'prisma', 'migrations-extra', 'append_only.sql'),
    'utf8',
  );

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(sql);
    process.stdout.write('Applied migrations-extra/append_only.sql\n');
  } finally {
    await client.end();
  }
}

void main();
