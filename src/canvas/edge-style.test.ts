import { beforeAll, describe, expect, it } from 'vitest';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { initI18n } from '@/i18n';
import { getEdgeType } from '@/model/registry';
import { edgeLabel, ownName } from './edge-style';

beforeAll(() => {
  initI18n('en');
});

function createEdge(name: string | undefined, type = 'http'): SchemaEdge {
  return {
    id: 'e',
    type,
    ...(name === undefined ? {} : { name }),
    from: { node: 'a' },
    to: { node: 'b' },
  } as SchemaEdge;
}

/** The rule as it stood before the move (BASE flow-edges.ts `edgeLabel`), written out as the oracle. */
function baseLabel(edge: SchemaEdge): string {
  const name = edge.name?.trim();

  return name !== undefined && name !== '' ? name : getEdgeType(edge.type).label;
}

describe('ownName', () => {
  it('is no name for a missing, empty or blank name', () => {
    expect(ownName(createEdge(undefined))).toBeUndefined();
    expect(ownName(createEdge(''))).toBeUndefined();
    expect(ownName(createEdge('   '))).toBeUndefined();
    expect(ownName(createEdge('\t\n'))).toBeUndefined();
  });

  it('is the trimmed name otherwise', () => {
    expect(ownName(createEdge('Orders'))).toBe('Orders');
    expect(ownName(createEdge(' x '))).toBe('x');
    expect(ownName(createEdge('a  b'))).toBe('a  b');
  });
});

describe('edgeLabel', () => {
  it('is the label of the type for an empty or blank name', () => {
    expect(edgeLabel(createEdge(undefined))).toBe('HTTP');
    expect(edgeLabel(createEdge(''))).toBe('HTTP');
    expect(edgeLabel(createEdge('  '))).toBe('HTTP');
  });

  it('is the trimmed name for a name with spaces at its ends', () => {
    expect(edgeLabel(createEdge(' x '))).toBe('x');
    expect(edgeLabel(createEdge('Orders'))).toBe('Orders');
  });

  it('gives the key of an unknown type for a blank name', () => {
    expect(edgeLabel(createEdge('  ', 'mystery'))).toBe(getEdgeType('mystery').label);
  });

  it('equals the rule before the move for every kind of name', () => {
    for (const name of [undefined, '', ' ', '  ', '\t', ' x ', 'x', 'a b', ' a b ', '0']) {
      for (const type of ['http', 'async', 'mystery']) {
        expect(edgeLabel(createEdge(name, type))).toBe(baseLabel(createEdge(name, type)));
      }
    }
  });
});
