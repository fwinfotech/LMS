import { afterEach, describe, expect, it } from 'vitest';

import { configure, getConfig, resetConfig } from './config';

afterEach(() => {
  resetConfig();
});

describe('app config', () => {
  it('defaults the API base URL to the /v1 origin', () => {
    expect(getConfig().apiBaseUrl).toBe('http://localhost:3000/v1');
    expect(getConfig().apiBaseUrl).toMatch(/\/v1$/);
  });

  it('configure overrides values and resetConfig restores defaults', () => {
    configure({ apiBaseUrl: 'https://prod.example/v1' });
    expect(getConfig().apiBaseUrl).toBe('https://prod.example/v1');
    expect(getConfig().loginOrgId).toBe('00000000-0000-7000-8000-000000000001'); // untouched
    resetConfig();
    expect(getConfig().apiBaseUrl).toBe('http://localhost:3000/v1');
  });
});
