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

  // 046 T007: Sprint is registered as a system node type with name/start/end (FR-023).
  it('resolves the Sprint type with name/start/end from the registry', () => {
    expect(reg.has('Sprint')).toBe(true);
    const out = reg.validate('Sprint', {
      name: 'Sprint 12',
      start: '2026-06-01T00:00:00.000Z',
      end: '2026-06-14T00:00:00.000Z',
    });
    expect(out).toEqual({
      name: 'Sprint 12',
      start: '2026-06-01T00:00:00.000Z',
      end: '2026-06-14T00:00:00.000Z',
    });
  });

  it('requires Sprint.name and validates start/end as ISO dates', () => {
    expect(() => reg.validate('Sprint', {})).toThrow(ValidationFailedError);
    expect(() => reg.validate('Sprint', { name: 'S', start: 'not-a-date' })).toThrow(
      ValidationFailedError,
    );
  });

  // 046 T007: registering Sprint must not disturb the existing system types.
  it('leaves existing system types (Task/Goal) unchanged', () => {
    expect(reg.validate('Task', { title: 'x' })).toEqual({ title: 'x', status: 'open' });
    expect(reg.validate('Goal', { title: 'g' })).toEqual({ title: 'g', progress: 0 });
  });
});
