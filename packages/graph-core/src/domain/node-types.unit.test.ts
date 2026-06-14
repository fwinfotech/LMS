import { ValidationFailedError } from '@novaflow/shared-kernel';
import { describe, expect, it } from 'vitest';

import { NodeTypeRegistry } from './node-types';

describe('NodeTypeRegistry.validate', () => {
  const reg = new NodeTypeRegistry();

  it('applies defaults (Task.status → open)', () => {
    expect(reg.validate('Task', { title: 'Ship' })).toEqual({ title: 'Ship', status: 'open' });
  });

  it('rejects a missing required property', () => {
    expect(() => reg.validate('Task', {})).toThrow(ValidationFailedError);
    try {
      reg.validate('Task', {});
    } catch (err) {
      expect((err as ValidationFailedError).details).toEqual({ errors: { title: 'required' } });
    }
  });

  it('rejects an out-of-enum value', () => {
    expect(() => reg.validate('Task', { title: 'x', status: 'bogus' })).toThrow(
      ValidationFailedError,
    );
  });

  it('passes through custom/unknown properties', () => {
    expect(reg.validate('Task', { title: 'x', sprint: 'S1' })).toMatchObject({ sprint: 'S1' });
  });

  it('throws on an unknown node type', () => {
    expect(() => reg.validate('Nope', {})).toThrow(/Unknown node type/);
  });

  it('supports registering a custom type', () => {
    reg.register({ name: 'Risk', properties: { level: { type: 'enum', enum: ['low', 'high'] } } });
    expect(reg.has('Risk')).toBe(true);
    expect(reg.validate('Risk', { level: 'high' })).toEqual({ level: 'high' });
  });
});
