import { PrismaPg } from '@prisma/adapter-pg';
import { defineConfig } from 'prisma/config';

// Prisma 7: connection lives here (not in schema) via the pg driver adapter (Art. IX).
// DATABASE_URL comes from the env (local .env / CI Postgres service); never committed.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // datasource.url is used by CLI schema commands (db push / migrate); the adapter is the runtime path.
  datasource: { url: process.env.DATABASE_URL ?? '' },
  adapter: () =>
    Promise.resolve(new PrismaPg({ connectionString: process.env.DATABASE_URL ?? '' })),
});
