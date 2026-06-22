import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { CONFIG_ENV_VARS } from './config';

/**
 * The deploy slice owns the `.env.example` ↔ config drift gate (FR-024, SC-006): every variable the
 * server reads through `loadConfig` MUST be documented in the repo-root `.env.example`, and no real
 * secret value may be committed there.
 */
const envExamplePath = fileURLToPath(new URL('../../../.env.example', import.meta.url));
const text = readFileSync(envExamplePath, 'utf8');

describe('.env.example', () => {
  it('documents every variable loadConfig reads (no drift)', () => {
    for (const name of CONFIG_ENV_VARS) {
      expect(text, `${name} must be documented in .env.example`).toMatch(
        new RegExp(`^\\s*#?\\s*${name}=`, 'm'),
      );
    }
  });

  it('documents no variable the server does not read (no stray vars)', () => {
    const documented = [...text.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);
    for (const name of documented) {
      expect(CONFIG_ENV_VARS as readonly string[], `${name} is in .env.example but not read by loadConfig`).toContain(
        name,
      );
    }
  });

  it('commits no real secret value (placeholders only)', () => {
    // The example DATABASE_URL must be an obvious local/placeholder, not a real cloud host.
    const dbLine = text.split('\n').find((l) => l.startsWith('DATABASE_URL='));
    expect(dbLine).toBeDefined();
    expect(dbLine).toMatch(/localhost|novaflow|127\.0\.0\.1|example/);
    // No AWS-style or long opaque secret tokens.
    expect(text).not.toMatch(/AKIA[0-9A-Z]{16}/);
    expect(text).not.toMatch(/secret_[A-Za-z0-9]{20,}/);
  });
});
