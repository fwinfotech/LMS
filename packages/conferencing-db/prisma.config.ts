// Prisma 7 configuration.
//
// - Prisma no longer auto-loads .env files, so we load them explicitly here
//   before reading DATABASE_URL.
// - Prisma 7 also removed `url = env(...)` from schema datasource blocks;
//   the connection URL for CLI commands (migrate/introspect/studio) is
//   provided below. The runtime client gets its URL via the pg driver
//   adapter in src/index.ts (createPrismaClient).
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const databaseUrl = process.env['DATABASE_URL'];

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  // Omit the datasource entirely when DATABASE_URL is unset so that
  // `prisma generate` (which needs no database) still works, e.g. during
  // postinstall on CI machines without a database.
  ...(databaseUrl === undefined ? {} : { datasource: { url: databaseUrl } }),
});
