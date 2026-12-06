import { describe, expect, it } from 'vitest';
import { newId } from './ids';

describe('newId', () => {
  it('has the prefix, an underscore and exactly 8 chars of [a-z0-9]', () => {
    for (const prefix of ['n', 'e', 'sch', 'prj']) {
      expect(newId(prefix)).toMatch(new RegExp(`^${prefix}_[a-z0-9]{8}$`));
    }
  });

  it('does not repeat on a large sample', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100_000; i++) seen.add(newId('n'));
    expect(seen.size).toBe(100_000);
  });
});
