// SSD-892 (tester): S-2, S-4 (model level) and S-6 of the ticket. Expectations are typed from the scenarios by hand.
// e1 is `o -> q`: `forward` publishes, `backward` reads. e2 is `q -> b`: `forward` reads, `backward` publishes.
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '../../../src/common/types/model/contracts/selection';
import { chainMessages } from '../../../src/model/contracts';

type Raw = Record<string, unknown>;
const N = (id: string, type: string) => ({ id, type, name: id });
const E = (id: string, from: string, to: string) => ({
  id,
  type: 'async',
  from: { node: from },
  to: { node: to },
});
const nodes = [N('o', 'service'), N('q', 'queue'), N('b', 'service'), N('z', 'service')];
const edges = [E('e1', 'o', 'q'), E('e2', 'q', 'b'), E('e3', 'q', 'z')];
const graph = { nodes, edges } as unknown as SchemaGraph;
const reversed = { nodes, edges: [...edges].reverse() } as unknown as SchemaGraph;

type Role = 'pub' | 'read';
type M = [Role, string, string, (string | undefined)?, Raw?];
let seq = 0;

const rec = (edge: 'e1' | 'e2' | 'e3', [role, name, content, channel, extra]: M) => {
  // on `e1` the publisher writes forward, on the other edges backward
  const forwardRole: Role = edge === 'e1' ? 'pub' : 'read';

  return {
    id: `m${seq++}`,
    form: 'async',
    name,
    direction: role === forwardRole ? 'forward' : 'backward',
    description: content,
    ...(channel === undefined ? {} : { channel }),
    ...extra,
  };
};

const run = (first: M[], second: M[], third: M[] = [], g: SchemaGraph = graph) =>
  chainMessages(
    g,
    {
      formatVersion: 1,
      schemaId: 's',
      edges: {
        e1: first.map((m) => rec('e1', m)),
        e2: second.map((m) => rec('e2', m)),
        e3: third.map((m) => rec('e3', m)),
      },
    } as unknown as ContractsFile,
    { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] },
  );

const [X, Y, Z] = ['X', 'Y', 'Z'];
const P = 'pub' as const;
const R = 'read' as const;

describe('SSD-892 S-2: a key counts once, in any roles', () => {
  const rows: [string, M[], M[], number][] = [
    ['r01 read/read', [[R, 'M', X]], [[R, 'M', Y]], 1],
    ['r02 publish/read', [[P, 'M', X]], [[R, 'M', Y]], 1],
    [
      'r03 two channels both differ',
      [
        [P, 'M', X, 'a'],
        [P, 'M', X, 'b'],
      ],
      [
        [P, 'M', Y, 'a'],
        [P, 'M', Y, 'b'],
      ],
      2,
    ],
    [
      'r04 two channels one differs',
      [
        [P, 'M', X, 'a'],
        [P, 'M', X, 'b'],
      ],
      [
        [P, 'M', Y, 'a'],
        [P, 'M', X, 'b'],
      ],
      1,
    ],
    [
      'r05 publishes and reads on both',
      [
        [P, 'M', X],
        [R, 'M', X],
      ],
      [
        [P, 'M', Y],
        [R, 'M', Y],
      ],
      1,
    ],
    [
      'r06 second edge reads differently',
      [[P, 'M', X]],
      [
        [P, 'M', X],
        [R, 'M', Y],
      ],
      1,
    ],
    [
      'r07 first edge reads differently',
      [
        [P, 'M', X],
        [R, 'M', Y],
      ],
      [[P, 'M', X]],
      1,
    ],
    [
      'r08 repeat',
      [
        [P, 'M', X],
        [P, 'M', Y],
      ],
      [[P, 'M', X]],
      0,
    ],
    [
      'r09 separators',
      [
        [P, 'b:c', X, 'a'],
        [P, 'c', X, 'a:b'],
      ],
      [
        [P, 'b:c', Y, 'a'],
        [P, 'c', Y, 'a:b'],
      ],
      2,
    ],
    [
      'r10 __proto__ / constructor',
      [
        [P, '__proto__', X],
        [P, 'constructor', X],
      ],
      [
        [P, '__proto__', Y],
        [P, 'constructor', Y],
      ],
      2,
    ],
  ];

  it.each(rows)('%s', (_, first, second, n) => {
    expect(run(first, second).conflicts).toBe(n);
    expect(run(second, first).conflicts).toBe(n); // swapped contents: the same count
  });
  it('three different contents on one key still count once', () => {
    expect(
      run(
        [
          [P, 'M', X],
          [R, 'M', Z],
        ],
        [[P, 'M', Y]],
      ).conflicts,
    ).toBe(1);
  });
  it('__proto__ as a channel', () => {
    expect(run([[P, 'M', X, '__proto__']], [[P, 'M', Y, '__proto__']]).conflicts).toBe(1);
  });
  it('other separators do not glue keys together', () => {
    for (const s of ['.', '/', '|', ' ', ',', '"', ':', '\u0000']) {
      const first: M[] = [
        [P, `b${s}c`, X, 'a'],
        [P, 'c', Y, `a${s}b`],
      ];

      expect(run(first, first).conflicts, JSON.stringify(s)).toBe(0);
    }
  });
});

describe('SSD-892 S-4 (model): no false difference', () => {
  const field = (id: string) => ({ payload: [{ id, name: 'orderId', type: 'string' }] });
  const rows: [string, M[], M[], M[]][] = [
    [
      'field ids differ',
      [[P, 'M', X, undefined, field('p1')]],
      [[P, 'M', X, undefined, field('p9')]],
      [],
    ],
    [
      'responsibility differs',
      [[P, 'M', X, undefined, { responsibility: { from: 'a' } }]],
      [[P, 'M', X, undefined, { responsibility: { to: 'b' } }]],
      [],
    ],
    ['different channels', [[P, 'M', X, 'a']], [[P, 'M', Y, 'b']], []],
    ['channel differs by a space', [[P, 'M', X, 'a']], [[P, 'M', Y, 'a ']], []],
    [
      'only on the first edge',
      [
        [P, 'M', X],
        [R, 'M', Y],
      ],
      [],
      [],
    ],
    [
      'unnamed and blank names',
      [
        [P, '', X],
        [P, '   ', X],
      ],
      [
        [P, '', Y],
        [P, '   ', Y],
      ],
      [],
    ],
    ['third edge differs', [[P, 'M', X]], [[P, 'M', X]], [[P, 'M', Y]]],
    ['second edge empty', [[P, 'M', X]], [], []],
  ];

  it.each(rows)('%s', (_, first, second, third) => {
    expect(run(first, second, third).conflicts).toBe(0);
  });
  it('control: the same pair with real different payload is counted', () => {
    const other = { payload: [{ id: 'p1', name: 'orderId', type: 'integer' }] };

    expect(
      run([[P, 'M', X, undefined, field('p1')]], [[P, 'M', X, undefined, other]]).conflicts,
    ).toBe(1);
  });
});

describe('SSD-892 S-6 and neighbours', () => {
  it('schema edge order changes nothing; a difference is not an item', () => {
    for (const g of [graph, reversed]) {
      const got = run([[P, 'OrderCreated', X]], [[P, 'OrderCreated', Y]], [], g);

      expect(got).toEqual({ items: [], conflicts: 1 });
    }
  });
  it('items keep order by name, channel, publisher on the first edge', () => {
    const first: M[] = [
      [P, 'b', X],
      [P, 'a', X, 'z'],
      [R, 'a', X, 'a'],
      [R, 'b', X],
    ];
    const second: M[] = [
      [R, 'b', X],
      [R, 'a', X, 'z'],
      [P, 'a', X, 'a'],
      [P, 'b', Y],
    ];
    const got = run(first, second);

    expect(got.items.map((i) => [i.key.name, i.key.channel, i.publisher.edgeId])).toEqual([
      ['a', 'a', 'e2'],
      ['a', 'z', 'e1'],
      ['b', '', 'e1'],
      ['b', '', 'e2'],
    ]);
    expect(got.conflicts).toBe(1);
  });
});
