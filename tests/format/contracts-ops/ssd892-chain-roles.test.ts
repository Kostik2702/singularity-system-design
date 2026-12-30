// SSD-892 (tester): S-2, S-4 (model level) and S-6 of the ticket. Expectations are typed from the scenarios by hand.
// e1 is `o -> q`: `forward` publishes, `backward` reads. e2 is `q -> b`: `forward` reads, `backward` publishes.
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { chainMessages } from '@/model/contracts';

type Raw = Record<string, unknown>;

function nodeOf(id: string, type: string) {
  return { id, type, name: id };
}

function edgeOf(id: string, from: string, to: string) {
  return {
    id,
    type: 'async',
    from: { node: from },
    to: { node: to },
  };
}

const nodes = [
  nodeOf('o', 'service'),
  nodeOf('q', 'queue'),
  nodeOf('b', 'service'),
  nodeOf('z', 'service'),
];
const edges = [edgeOf('e1', 'o', 'q'), edgeOf('e2', 'q', 'b'), edgeOf('e3', 'q', 'z')];
const graph = { nodes, edges } as unknown as SchemaGraph;
const reversed = { nodes, edges: [...edges].reverse() } as unknown as SchemaGraph;

type Role = 'pub' | 'read';
type MessageRow = [Role, string, string, (string | undefined)?, Raw?];
let sequenceNumber = 0;

function record(edge: 'e1' | 'e2' | 'e3', [role, name, content, channel, extra]: MessageRow) {
  // on `e1` the publisher writes forward, on the other edges backward
  const forwardRole: Role = edge === 'e1' ? 'pub' : 'read';

  return {
    id: `m${sequenceNumber++}`,
    form: 'async',
    name,
    direction: role === forwardRole ? 'forward' : 'backward',
    description: content,
    ...(channel === undefined ? {} : { channel }),
    ...extra,
  };
}

function run(
  first: MessageRow[],
  second: MessageRow[],
  third: MessageRow[] = [],
  schemaGraph: SchemaGraph = graph,
) {
  return chainMessages(
    schemaGraph,
    {
      formatVersion: 1,
      schemaId: 's',
      edges: {
        e1: first.map((message) => record('e1', message)),
        e2: second.map((message) => record('e2', message)),
        e3: third.map((message) => record('e3', message)),
      },
    } as unknown as ContractsFile,
    { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] },
  );
}

const [labelX, labelY, labelZ] = ['X', 'Y', 'Z'];
const PUBLISH = 'pub' as const;
const READ = 'read' as const;

describe('SSD-892 S-2: a key counts once, in any roles', () => {
  const rows: [string, MessageRow[], MessageRow[], number][] = [
    ['r01 read/read', [[READ, 'M', labelX]], [[READ, 'M', labelY]], 1],
    ['r02 publish/read', [[PUBLISH, 'M', labelX]], [[READ, 'M', labelY]], 1],
    [
      'r03 two channels both differ',
      [
        [PUBLISH, 'M', labelX, 'a'],
        [PUBLISH, 'M', labelX, 'b'],
      ],
      [
        [PUBLISH, 'M', labelY, 'a'],
        [PUBLISH, 'M', labelY, 'b'],
      ],
      2,
    ],
    [
      'r04 two channels one differs',
      [
        [PUBLISH, 'M', labelX, 'a'],
        [PUBLISH, 'M', labelX, 'b'],
      ],
      [
        [PUBLISH, 'M', labelY, 'a'],
        [PUBLISH, 'M', labelX, 'b'],
      ],
      1,
    ],
    [
      'r05 publishes and reads on both',
      [
        [PUBLISH, 'M', labelX],
        [READ, 'M', labelX],
      ],
      [
        [PUBLISH, 'M', labelY],
        [READ, 'M', labelY],
      ],
      1,
    ],
    [
      'r06 second edge reads differently',
      [[PUBLISH, 'M', labelX]],
      [
        [PUBLISH, 'M', labelX],
        [READ, 'M', labelY],
      ],
      1,
    ],
    [
      'r07 first edge reads differently',
      [
        [PUBLISH, 'M', labelX],
        [READ, 'M', labelY],
      ],
      [[PUBLISH, 'M', labelX]],
      1,
    ],
    [
      'r08 repeat',
      [
        [PUBLISH, 'M', labelX],
        [PUBLISH, 'M', labelY],
      ],
      [[PUBLISH, 'M', labelX]],
      0,
    ],
    [
      'r09 separators',
      [
        [PUBLISH, 'b:c', labelX, 'a'],
        [PUBLISH, 'c', labelX, 'a:b'],
      ],
      [
        [PUBLISH, 'b:c', labelY, 'a'],
        [PUBLISH, 'c', labelY, 'a:b'],
      ],
      2,
    ],
    [
      'r10 __proto__ / constructor',
      [
        [PUBLISH, '__proto__', labelX],
        [PUBLISH, 'constructor', labelX],
      ],
      [
        [PUBLISH, '__proto__', labelY],
        [PUBLISH, 'constructor', labelY],
      ],
      2,
    ],
  ];

  it.each(rows)('%s', (_, first, second, count) => {
    expect(run(first, second).conflicts).toBe(count);
    expect(run(second, first).conflicts).toBe(count); // swapped contents: the same count
  });
  it('three different contents on one key still count once', () => {
    expect(
      run(
        [
          [PUBLISH, 'M', labelX],
          [READ, 'M', labelZ],
        ],
        [[PUBLISH, 'M', labelY]],
      ).conflicts,
    ).toBe(1);
  });
  it('__proto__ as a channel', () => {
    expect(
      run([[PUBLISH, 'M', labelX, '__proto__']], [[PUBLISH, 'M', labelY, '__proto__']]).conflicts,
    ).toBe(1);
  });
  it('other separators do not glue keys together', () => {
    for (const separator of ['.', '/', '|', ' ', ',', '"', ':', '\u0000']) {
      const first: MessageRow[] = [
        [PUBLISH, `b${separator}c`, labelX, 'a'],
        [PUBLISH, 'c', labelY, `a${separator}b`],
      ];

      expect(run(first, first).conflicts, JSON.stringify(separator)).toBe(0);
    }
  });
});

describe('SSD-892 S-4 (model): no false difference', () => {
  const field = (id: string) => ({ payload: [{ id, name: 'orderId', type: 'string' }] });
  const rows: [string, MessageRow[], MessageRow[], MessageRow[]][] = [
    [
      'field ids differ',
      [[PUBLISH, 'M', labelX, undefined, field('p1')]],
      [[PUBLISH, 'M', labelX, undefined, field('p9')]],
      [],
    ],
    [
      'responsibility differs',
      [[PUBLISH, 'M', labelX, undefined, { responsibility: { from: 'a' } }]],
      [[PUBLISH, 'M', labelX, undefined, { responsibility: { to: 'b' } }]],
      [],
    ],
    ['different channels', [[PUBLISH, 'M', labelX, 'a']], [[PUBLISH, 'M', labelY, 'b']], []],
    [
      'channel differs by a space',
      [[PUBLISH, 'M', labelX, 'a']],
      [[PUBLISH, 'M', labelY, 'a ']],
      [],
    ],
    [
      'only on the first edge',
      [
        [PUBLISH, 'M', labelX],
        [READ, 'M', labelY],
      ],
      [],
      [],
    ],
    [
      'unnamed and blank names',
      [
        [PUBLISH, '', labelX],
        [PUBLISH, '   ', labelX],
      ],
      [
        [PUBLISH, '', labelY],
        [PUBLISH, '   ', labelY],
      ],
      [],
    ],
    [
      'third edge differs',
      [[PUBLISH, 'M', labelX]],
      [[PUBLISH, 'M', labelX]],
      [[PUBLISH, 'M', labelY]],
    ],
    ['second edge empty', [[PUBLISH, 'M', labelX]], [], []],
  ];

  it.each(rows)('%s', (_, first, second, third) => {
    expect(run(first, second, third).conflicts).toBe(0);
  });
  it('control: the same pair with real different payload is counted', () => {
    const other = { payload: [{ id: 'p1', name: 'orderId', type: 'integer' }] };

    expect(
      run(
        [[PUBLISH, 'M', labelX, undefined, field('p1')]],
        [[PUBLISH, 'M', labelX, undefined, other]],
      ).conflicts,
    ).toBe(1);
  });
});

describe('SSD-892 S-6 and neighbours', () => {
  it('schema edge order changes nothing; a difference is not an item', () => {
    for (const schemaGraph of [graph, reversed]) {
      const got = run(
        [[PUBLISH, 'OrderCreated', labelX]],
        [[PUBLISH, 'OrderCreated', labelY]],
        [],
        schemaGraph,
      );

      expect(got).toEqual({ items: [], conflicts: 1 });
    }
  });
  it('items keep order by name, channel, publisher on the first edge', () => {
    const first: MessageRow[] = [
      [PUBLISH, 'b', labelX],
      [PUBLISH, 'a', labelX, 'z'],
      [READ, 'a', labelX, 'a'],
      [READ, 'b', labelX],
    ];
    const second: MessageRow[] = [
      [READ, 'b', labelX],
      [READ, 'a', labelX, 'z'],
      [PUBLISH, 'a', labelX, 'a'],
      [PUBLISH, 'b', labelY],
    ];
    const got = run(first, second);

    expect(
      got.items.map((item) => [item.key.name, item.key.channel, item.publisher.edgeId]),
    ).toEqual([
      ['a', 'a', 'e2'],
      ['a', 'z', 'e1'],
      ['b', '', 'e1'],
      ['b', '', 'e2'],
    ]);
    expect(got.conflicts).toBe(1);
  });
});
