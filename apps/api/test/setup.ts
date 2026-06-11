import 'reflect-metadata';

// Keep request logs out of test output.
process.env['LOG_LEVEL'] = 'silent';

// Deterministic test environment (T015 env loader reads these once per
// worker). The dev Postgres container backs the integration suites.
process.env['NODE_ENV'] ??= 'test';
process.env['DATABASE_URL'] ??=
  'postgresql://videomeet:videomeet@localhost:5434/videomeet';
process.env['JWT_SECRET'] ??= Buffer.alloc(32, 7).toString('base64');
process.env['MFA_ENC_KEY'] ??= Buffer.alloc(32, 9).toString('base64');
process.env['EMAIL_TRANSPORT'] = 'dev';
process.env['TERMS_CURRENT_VERSION'] ??= '2026-06-01';

// argon2id stays argon2id in tests, but with reduced cost so suites finish
// quickly (the PHC string records parameters, so verification still works).
process.env['ARGON2_M_KIB'] ??= '64';
process.env['ARGON2_T'] ??= '1';
process.env['ARGON2_P'] ??= '1';
