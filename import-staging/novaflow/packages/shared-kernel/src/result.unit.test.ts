import { describe, expect, it } from 'vitest';

import { Err, isErr, isOk, map, Ok, unwrap } from './result';

describe('Result', () => {
  it('Ok carries a value', () => {
    const r = Ok(3);
    expect(isOk(r)).toBe(true);
    expect(unwrap(r)).toBe(3);
  });

  it('Err carries an error and unwrap throws it', () => {
    const r = Err(new Error('boom'));
    expect(isErr(r)).toBe(true);
    expect(() => unwrap(r)).toThrow('boom');
  });

  it('map transforms Ok and passes Err through', () => {
    expect(unwrap(map(Ok(2), (n) => n * 10))).toBe(20);
    const e = map(Err(new Error('x')), (n: number) => n * 10);
    expect(isErr(e)).toBe(true);
  });
});
