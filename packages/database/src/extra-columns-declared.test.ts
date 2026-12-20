import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Every column that `prisma/migrations-extra/*.sql` adds must also be declared in `schema.prisma`
 * (as `Unsupported(...)` when Prisma has no type for it). `db:setup` runs `prisma db push` before the
 * extras; a column Prisma does not know about is dropped on the next push, and once it holds data the
 * push refuses to run at all — which is how a second `pnpm demo` against an existing database failed.
 */
const prismaDir = join(__dirname, '..', 'prisma');
const schema = readFileSync(join(prismaDir, 'schema.prisma'), 'utf8');
const extrasDir = join(prismaDir, 'migrations-extra');

const addedColumns = (): Array<{ file: string; table: string; column: string }> => {
  const found: Array<{ file: string; table: string; column: string }> = [];
  const re =
    /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?([\w."]+)\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?/gi;
  for (const file of readdirSync(extrasDir).filter((f) => f.endsWith('.sql'))) {
    const sql = readFileSync(join(extrasDir, file), 'utf8');
    for (const m of sql.matchAll(re)) {
      const table = m[1]!.replace(/"/g, '').split('.').pop()!;
      found.push({ file, table, column: m[2]! });
    }
  }
  return found;
};

/** The body of the model mapped to `table` (`@@map("table")`), or undefined if none. */
const modelBodyFor = (table: string): string | undefined => {
  for (const m of schema.matchAll(/^model\s+\w+\s*\{([\s\S]*?)^\}/gm)) {
    if (m[1]!.includes(`@@map("${table}")`)) return m[1];
  }
  return undefined;
};

describe('migrations-extra columns are declared in schema.prisma', () => {
  const columns = addedColumns();

  it('finds the columns the extras add (guards the parser itself)', () => {
    expect(columns.map((c) => `${c.table}.${c.column}`)).toContain('search_document.search_vector');
  });

  it.each(columns)(
    'column $column on $table ($file) is declared on its model',
    ({ table, column }) => {
      const body = modelBodyFor(table);
      expect(body, `no model maps to table "${table}"`).toBeDefined();
      const declared =
        body!.includes(`@map("${column}")`) || new RegExp(`^\\s+${column}\\s`, 'm').test(body!);
      expect(declared, `${table}.${column} is added in SQL but missing from schema.prisma`).toBe(
        true,
      );
    },
  );
});
