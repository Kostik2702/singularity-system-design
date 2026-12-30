// Expectations are typed by hand. e1 is `o -> q`: forward publishes, backward reads. e2 is `q -> b`: forward reads,
// backward publishes.
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { chainMessages } from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode } from '@/model/fixtures-graph';

function edgeOf(id: string, from: string, to: string) {
  return {
    id,
    type: 'async',
    from: { node: from },
    to: { node: to },
  };
}

const nodes = [
  createNode('o', 'service'),
  createNode('q', 'queue'),
  createNode('b', 'service'),
  createNode('z', 'service'),
];
const edges = [edgeOf('e1', 'o', 'q'), edgeOf('e2', 'q', 'b'), edgeOf('e3', 'q', 'z')];
const graph = { nodes, edges } as unknown as SchemaGraph;
const reversed = { nodes, edges: [...edges].reverse() } as unknown as SchemaGraph;

type Role = 'pub' | 'read';
type MessageRow = [Role, string, string, (string | undefined)?, RawRecord?];
let sequenceNumber = 0;

function record(edge: 'e1' | 'e2' | 'e3', [role, name, content, channel, extra]: MessageRow) {
  // on `e1` the publisher writes forward, on the other edges backward
  const forwardRole: Role = edge === 'e1' ? 'pub' : 'read';

  const sent: RawRecord = {
    id: `m${sequenceNumber++}`,
    form: 'async',
    name,
    direction: role === forwardRole ? 'forward' : 'backward',
    description: content,
  };

  if (channel !== undefined) {
    sent['channel'] = channel;
  }

  return { ...sent, ...extra };
}

interface Rows {
  first: MessageRow[];
  second: MessageRow[];
  third?: MessageRow[];
}

function run({ first, second, third = [] }: Rows, schemaGraph: SchemaGraph = graph) {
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
  const rows: [string, { first: MessageRow[]; second: MessageRow[]; count: number }][] = [
    ['r01 read/read', { first: [[READ, 'M', labelX]], second: [[READ, 'M', labelY]], count: 1 }],
    [
      'r02 publish/read',
      { first: [[PUBLISH, 'M', labelX]], second: [[READ, 'M', labelY]], count: 1 },
    ],
    [
      'r03 two channels both differ',
      {
        first: [
          [PUBLISH, 'M', labelX, 'a'],
          [PUBLISH, 'M', labelX, 'b'],
        ],
        second: [
          [PUBLISH, 'M', labelY, 'a'],
          [PUBLISH, 'M', labelY, 'b'],
        ],
        count: 2,
      },
    ],
    [
      'r04 two channels one differs',
      {
        first: [
          [PUBLISH, 'M', labelX, 'a'],
          [PUBLISH, 'M', labelX, 'b'],
        ],
        second: [
          [PUBLISH, 'M', labelY, 'a'],
          [PUBLISH, 'M', labelX, 'b'],
        ],
        count: 1,
      },
    ],
    [
      'r05 publishes and reads on both',
      {
        first: [
          [PUBLISH, 'M', labelX],
          [READ, 'M', labelX],
        ],
        second: [
          [PUBLISH, 'M', labelY],
          [READ, 'M', labelY],
        ],
        count: 1,
      },
    ],
    [
      'r06 second edge reads differently',
      {
        first: [[PUBLISH, 'M', labelX]],
        second: [
          [PUBLISH, 'M', labelX],
          [READ, 'M', labelY],
        ],
        count: 1,
      },
    ],
    [
      'r07 first edge reads differently',
      {
        first: [
          [PUBLISH, 'M', labelX],
          [READ, 'M', labelY],
        ],
        second: [[PUBLISH, 'M', labelX]],
        count: 1,
      },
    ],
    [
      'r08 repeat',
      {
        first: [
          [PUBLISH, 'M', labelX],
          [PUBLISH, 'M', labelY],
        ],
        second: [[PUBLISH, 'M', labelX]],
        count: 0,
      },
    ],
    [
      'r09 separators',
      {
        first: [
          [PUBLISH, 'b:c', labelX, 'a'],
          [PUBLISH, 'c', labelX, 'a:b'],
        ],
        second: [
          [PUBLISH, 'b:c', labelY, 'a'],
          [PUBLISH, 'c', labelY, 'a:b'],
        ],
        count: 2,
      },
    ],
    [
      'r10 __proto__ / constructor',
      {
        first: [
          [PUBLISH, '__proto__', labelX],
          [PUBLISH, 'constructor', labelX],
        ],
        second: [
          [PUBLISH, '__proto__', labelY],
          [PUBLISH, 'constructor', labelY],
        ],
        count: 2,
      },
    ],
  ];

  it.each(rows)('%s', (_label, { first, second, count }) => {
    expect(run({ first, second }).conflicts).toBe(count);
    expect(run({ first: second, second: first }).conflicts).toBe(count); // swapped contents: the same count
  });

  it('three different contents on one key still count once', () => {
    expect(
      run({
        first: [
          [PUBLISH, 'M', labelX],
          [READ, 'M', labelZ],
        ],
        second: [[PUBLISH, 'M', labelY]],
      }).conflicts,
    ).toBe(1);
  });

  it('__proto__ as a channel', () => {
    expect(
      run({
        first: [[PUBLISH, 'M', labelX, '__proto__']],
        second: [[PUBLISH, 'M', labelY, '__proto__']],
      }).conflicts,
    ).toBe(1);
  });

  it('other separators do not glue keys together', () => {
    for (const separator of ['.', '/', '|', ' ', ',', '"', ':', '\u0000']) {
      const first: MessageRow[] = [
        [PUBLISH, `b${separator}c`, labelX, 'a'],
        [PUBLISH, 'c', labelY, `a${separator}b`],
      ];

      expect(run({ first, second: first }).conflicts, JSON.stringify(separator)).toBe(0);
    }
  });
});

describe('SSD-892 S-4 (model): no false difference', () => {
  const field = (id: string) => ({ payload: [{ id, name: 'orderId', type: 'string' }] });
  const rows: [string, { first: MessageRow[]; second: MessageRow[]; third: MessageRow[] }][] = [
    [
      'field ids differ',
      {
        first: [[PUBLISH, 'M', labelX, undefined, field('p1')]],
        second: [[PUBLISH, 'M', labelX, undefined, field('p9')]],
        third: [],
      },
    ],
    [
      'responsibility differs',
      {
        first: [[PUBLISH, 'M', labelX, undefined, { responsibility: { from: 'a' } }]],
        second: [[PUBLISH, 'M', labelX, undefined, { responsibility: { to: 'b' } }]],
        third: [],
      },
    ],
    [
      'different channels',
      { first: [[PUBLISH, 'M', labelX, 'a']], second: [[PUBLISH, 'M', labelY, 'b']], third: [] },
    ],
    [
      'channel differs by a space',
      { first: [[PUBLISH, 'M', labelX, 'a']], second: [[PUBLISH, 'M', labelY, 'a ']], third: [] },
    ],
    [
      'only on the first edge',
      {
        first: [
          [PUBLISH, 'M', labelX],
          [READ, 'M', labelY],
        ],
        second: [],
        third: [],
      },
    ],
    [
      'unnamed and blank names',
      {
        first: [
          [PUBLISH, '', labelX],
          [PUBLISH, '   ', labelX],
        ],
        second: [
          [PUBLISH, '', labelY],
          [PUBLISH, '   ', labelY],
        ],
        third: [],
      },
    ],
    [
      'third edge differs',
      {
        first: [[PUBLISH, 'M', labelX]],
        second: [[PUBLISH, 'M', labelX]],
        third: [[PUBLISH, 'M', labelY]],
      },
    ],
    ['second edge empty', { first: [[PUBLISH, 'M', labelX]], second: [], third: [] }],
  ];

  it.each(rows)('%s', (_label, { first, second, third }) => {
    expect(run({ first, second, third }).conflicts).toBe(0);
  });

  it('control: the same pair with real different payload is counted', () => {
    const other = { payload: [{ id: 'p1', name: 'orderId', type: 'integer' }] };

    expect(
      run({
        first: [[PUBLISH, 'M', labelX, undefined, field('p1')]],
        second: [[PUBLISH, 'M', labelX, undefined, other]],
      }).conflicts,
    ).toBe(1);
  });
});

describe('SSD-892 S-6 and neighbours', () => {
  it('schema edge order changes nothing; a difference is not an item', () => {
    for (const schemaGraph of [graph, reversed]) {
      const got = run(
        {
          first: [[PUBLISH, 'OrderCreated', labelX]],
          second: [[PUBLISH, 'OrderCreated', labelY]],
          third: [],
        },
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
    const got = run({ first, second });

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
