import { beforeAll, describe, expect, it } from 'vitest';
import type { SchemaEdge } from '../common/types/model/schema/schema';
import { initI18n } from '../i18n';
import { getEdgeType } from '../model/registry';
import { edgeLabel, ownName } from './edge-style';

beforeAll(() => {
  initI18n('en');
});

const edge = (name: string | undefined, type = 'http'): SchemaEdge =>
  ({
    id: 'e',
    type,
    ...(name === undefined ? {} : { name }),
    from: { node: 'a' },
    to: { node: 'b' },
  }) as SchemaEdge;

/** The rule as it stood before the move (BASE flow-edges.ts `edgeLabel`), written out as the oracle. */
function baseLabel(e: SchemaEdge): string {
  const name = e.name?.trim();

  return name !== undefined && name !== '' ? name : getEdgeType(e.type).label;
}

describe('ownName', () => {
  it('is no name for a missing, empty or blank name', () => {
    expect(ownName(edge(undefined))).toBeUndefined();
    expect(ownName(edge(''))).toBeUndefined();
    expect(ownName(edge('   '))).toBeUndefined();
    expect(ownName(edge('\t\n'))).toBeUndefined();
  });

  it('is the trimmed name otherwise', () => {
    expect(ownName(edge('Orders'))).toBe('Orders');
    expect(ownName(edge(' x '))).toBe('x');
    expect(ownName(edge('a  b'))).toBe('a  b');
  });
});

describe('edgeLabel', () => {
  it('is the label of the type for an empty or blank name', () => {
    expect(edgeLabel(edge(undefined))).toBe('HTTP');
    expect(edgeLabel(edge(''))).toBe('HTTP');
    expect(edgeLabel(edge('  '))).toBe('HTTP');
  });

  it('is the trimmed name for a name with spaces at its ends', () => {
    expect(edgeLabel(edge(' x '))).toBe('x');
    expect(edgeLabel(edge('Orders'))).toBe('Orders');
  });

  it('gives the key of an unknown type for a blank name', () => {
    expect(edgeLabel(edge('  ', 'mystery'))).toBe(getEdgeType('mystery').label);
  });

  it('equals the rule before the move for every kind of name', () => {
    for (const name of [undefined, '', ' ', '  ', '\t', ' x ', 'x', 'a b', ' a b ', '0']) {
      for (const type of ['http', 'async', 'mystery']) {
        expect(edgeLabel(edge(name, type))).toBe(baseLabel(edge(name, type)));
      }
    }
  });
});
