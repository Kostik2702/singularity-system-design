import { describe, expect, it } from 'vitest';
import { newId } from './ids';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const LENGTH = 8;

describe('newId', () => {
  it('has the prefix, an underscore and exactly 8 chars of [a-z0-9]', () => {
    for (const prefix of ['n', 'e', 'sch', 'prj']) {
      expect(newId(prefix)).toMatch(new RegExp(`^${prefix}_[a-z0-9]{8}$`));
    }
  });

  // No assertion below can fail by chance. A fixed sample of N ids is checked only for things
  // whose probability of a false failure is far below 1e-12 for a correct generator
  // (36 symbols, 8 positions, so 36^8 = 2.8e12 distinct ids).
  const N = 5000;
  const ids = Array.from({ length: N }, () => newId('n'));
  const randomPart = ids.map((id) => id.slice('n_'.length));

  it('does not return a constant or a barely varying id', () => {
    // Expected number of colliding pairs is N^2 / (2 * 36^8) = 4.4e-6, so P(3 or more) is about
    // (4.4e-6)^3 / 3! = 1.4e-17. A constant generator gives N - 1 collisions.
    expect(N - new Set(ids).size).toBeLessThanOrEqual(2);
  });

  it('uses every symbol of the alphabet in every position (alphabet and padding)', () => {
    // P(a given symbol never appears in a given position over N ids) = (35/36)^5000 = 7e-62;
    // over 36 symbols x 8 positions the sum is still below 1e-58. A shorter alphabet, a fixed
    // suffix or a position that is not random leaves some pair (position, symbol) empty.
    for (let position = 0; position < LENGTH; position++) {
      const seen = new Set(randomPart.map((part) => part[position]));
      expect([...seen].sort().join(''), `position ${position}`).toBe(ALPHABET);
    }
  });

  it('puts the prefix before the random part and keeps it out of the random part', () => {
    for (const prefix of ['n', 'sch']) {
      const id = newId(prefix);
      expect(id.startsWith(`${prefix}_`)).toBe(true);
      expect(id.slice(prefix.length + 1)).toHaveLength(LENGTH);
    }
    expect(ids.every((id) => id.startsWith('n_'))).toBe(true);
  });
});
