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
  // Applied in order. append_only.sql = Lumen/VideoMeet (public); novaflow.sql = NovaFlow graph store
  // (novaflow schema: append-only triggers, GIN/partial/functional indexes, title_tsv generated column,
  // shares.kind CHECK). Both idempotent — re-runnable after every `db push`.
  const files = ['append_only.sql', 'novaflow.sql'];

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    for (const file of files) {
      const sql = readFileSync(join(here, '..', 'prisma', 'migrations-extra', file), 'utf8');
      await client.query(sql);
      process.stdout.write(`Applied migrations-extra/${file}\n`);
    }
  } finally {
    await client.end();
  }
}

void main();
