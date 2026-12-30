import { describe, expect, it } from 'vitest';
import { ID_PREFIX, RESERVED_IDS, isReservedId, newId } from './ids';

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
  const COUNT = 5000;
  const ids = Array.from({ length: COUNT }, () => newId('n'));
  const randomPart = ids.map((id) => id.slice('n_'.length));

  it('does not return a constant or a barely varying id', () => {
    // Expected number of colliding pairs is N^2 / (2 * 36^8) = 4.4e-6, so P(3 or more) is about
    // (4.4e-6)^3 / 3! = 1.4e-17. A constant generator gives N - 1 collisions.
    expect(COUNT - new Set(ids).size).toBeLessThanOrEqual(2);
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

describe('ID_PREFIX', () => {
  it('keeps the prefixes that existing files and the format docs rely on', () => {
    expect(ID_PREFIX).toEqual({
      project: 'prj',
      schema: 'sch',
      node: 'n',
      edge: 'e',
      gesture: 'g',
      contract: 'c',
      part: 'p',
    });
  });

  it('every prefix gives an id that newId builds in the documented shape', () => {
    for (const prefix of Object.values(ID_PREFIX)) {
      expect(newId(prefix)).toMatch(new RegExp(`^${prefix}_[a-z0-9]{8}$`));
    }
  });

  it('a generated id is never a reserved id', () => {
    for (const prefix of Object.values(ID_PREFIX)) {
      expect(isReservedId(newId(prefix))).toBe(false);
    }
  });
});

describe('RESERVED_IDS', () => {
  it('holds exactly the three names that break layout maps and Immer patches', () => {
    expect([...RESERVED_IDS].sort()).toEqual(['__proto__', 'constructor', 'prototype']);
  });

  it('isReservedId matches the set and nothing near it', () => {
    for (const id of RESERVED_IDS) {
      expect(isReservedId(id)).toBe(true);
    }

    for (const id of ['', 'Constructor', 'proto', '__proto__ ', 'toString', 'n_abc12345']) {
      expect(isReservedId(id), JSON.stringify(id)).toBe(false);
    }
  });
});
