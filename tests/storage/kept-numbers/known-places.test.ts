// @vitest-environment node
// Numbers at and beside known places: what "Other properties" and the export show, and where a number is refused.
import { describe, expect, it } from 'vitest';
import { exportSchemaMarkdown } from '@/export/markdown';
import { otherNodeProperties } from '@/features/editor/inspector/other-properties';
import { openProject } from '@/storage/projects';
import { parseProjectFile } from '@/storage/serialization';
import { expectNoMark } from '@tests/storage/support';
import { BIG, small, edgeText, read, rewritten } from './documents';
import { AT, openWorld, outcome, expectRefused } from './world';

describe('what "Other properties" and the export show', () => {
  const LABELS = {
    nodes: 'Узлы',
    edges: 'Связи',
    notes: 'Заметки',
    schemas: 'Схемы',
    fields: { tech: 'Технология' },
  };
  const likeMark = JSON.stringify('{"\\u0000n": "1e400"}');

  const shownValues = [
    ['v', '1e400', 'v: 1e400.', '1e400'],
    ['v', '-0', 'v: -0.', '-0'],
    ['v', BIG, `v: ${BIG}.`, BIG],
    ['v', '1.0', 'v: 1.', '1'],
    ['v', '1E5', 'v: 100000.', '100000'],
    [
      'v',
      '{"a":[1e400,{"b":-0}]}',
      'v: {"a":\\[1e400,{"b":-0}\\]}.',
      '{\n  "a": [\n    1e400,\n    {\n      "b": -0\n    }\n  ]\n}',
    ],
    ['v', likeMark, 'v: {"\\\\u0000n": "1e400"}.', '{"\\u0000n": "1e400"}'],
    ['tech', '1e400', 'Технология: 1e400.', undefined],
  ] as const;

  it.each(shownValues.map(([key, value, spec, shown]) => [key, value, { spec, shown }] as const))(
    '%s = %s',
    (key, value, { spec, shown }) => {
      const { data } = read(small({ props: `{"${key}":${value}}` }));
      const text = exportSchemaMarkdown(data, LABELS);

      expect(text).toContain(` — d. ${spec}\n`);
      const items = otherNodeProperties(data.nodes[0]!, ['tech']).map((property) => property.text);

      expect(items).toEqual(shown === undefined ? [] : [shown]);
    },
  );

  it('below the window: an unknown key of the node, the props of an edge', () => {
    const { data } = read(
      small({
        node: ',"ext":{"l":[1e400,-0]}',
        edges: edgeText(`,"props":{"ratio":0.1234567890123456789}`),
      }),
    );
    const items = otherNodeProperties(data.nodes[0]!, ['tech']).map((property) => [
      property.key,
      property.text,
    ]);

    expect(items).toEqual([['ext', '{\n  "l": [\n    1e400,\n    -0\n  ]\n}']]);
    const spec = exportSchemaMarkdown(data, LABELS);

    expect(spec).toContain('ratio: 0.1234567890123456789.');
    expectNoMark(spec);
  });
});

describe('one name at its own place and at another', () => {
  const layout = ({ entry = '"x":0,"y":0', bend = '"x":1,"y":1', edge = '', rest = '' } = {}) =>
    `{"nodes":{"n":{${entry}}},"edges":{"e":{"waypoints":[{${bend}}]${edge}}}${rest}}`;
  const withEdge = (own = '', at = layout()) => small({ edges: edgeText(own), layout: at });

  const places: [string, string, string, string | undefined][] = [
    [
      'x of a node',
      withEdge('', layout({ entry: '"x":72.12345678901234567890,"y":0' })),
      'x',
      '72.12345678901235',
    ],
    ['y of a node', withEdge('', layout({ entry: '"x":5,"y":-0' })), 'y', '0'],
    [
      'x of a bend',
      withEdge('', layout({ bend: `"x":${BIG},"y":1` })),
      'x',
      '12345678901234567000',
    ],
    ['contractCount', withEdge(',"contractCount":3.0000000000000000001'), 'contractCount', '3'],
    ['contractCount 1e400', withEdge(',"contractCount":1e400'), 'contractCount', undefined],
    [`contractCount ${BIG}`, withEdge(`,"contractCount":${BIG}`), 'contractCount', undefined],
    ['formatVersion', small({ version: '1.0000000000000000001' }), 'formatVersion', '1'],
    ['x of props', small({ props: '{"x":-0}' }), 'x', '-0'],
    [
      'x of an object of an entry',
      withEdge('', layout({ entry: '"x":5,"y":5,"o":{"x":-0}' })),
      'x',
      '-0',
    ],
    ['x of an edge entry', withEdge('', layout({ edge: ',"x":1e400' })), 'x', '1e400'],
    ['y of layout', withEdge('', layout({ edge: '', rest: ',"y":1e-400' })), 'y', '1e-400'],
    [
      'x of an object like nodes',
      withEdge('', layout({ entry: '"x":5,"y":5,"nodes":{"n":{"x":-0}}' })),
      'x',
      '-0',
    ],
    [
      'x in a list of a bend',
      withEdge('', layout({ bend: '"x":1,"y":1,"l":[{"x":-0}]' })),
      'x',
      '-0',
    ],
    ['contractCount of a node', small({ node: `,"contractCount":${BIG}` }), 'contractCount', BIG],
    [
      'contractCount of props',
      withEdge(',"props":{"contractCount":1e400}'),
      'contractCount',
      '1e400',
    ],
    [
      'contractCount of from',
      small({ edges: edgeText('', '{"node":"m","contractCount":-0}') }),
      'contractCount',
      '-0',
    ],
    ['formatVersion of props', small({ props: '{"formatVersion":-0}' }), 'formatVersion', '-0'],
  ];

  it.each(places.map(([name, text, key, expected]) => [name, { text, key, expected }] as const))(
    '%s',
    (_name, { text, key, expected }) => {
      const values = [...rewritten(text).matchAll(new RegExp(`"${key}": ([^,\n]+)`, 'g'))].map(
        (match) => match[1],
      );
      const usual = { x: ['0', '1', '5'], y: ['0', '1', '5'], formatVersion: ['1'] }[key] ?? [];

      if (expected === undefined) {
        expect(values).toEqual([]);
      } else if (usual.includes(expected)) {
        expect(values).toContain(expected);
      } else {
        expect(values.filter((value) => !usual.includes(value!))).toEqual([expected]);
      }
    },
  );

  it('a coordinate and contractCount are numbers in the model', () => {
    const at = layout({ entry: `"x":${BIG},"y":-0`, bend: `"x":0.1234567890123456789,"y":${BIG}` });
    const { data } = read(withEdge(',"contractCount":3.0000000000000000001', at));
    const point = data.layout.edges['e']!.waypoints[0]!;
    const all = [data.layout.nodes['n']!.x, data.layout.nodes['n']!.y, point.x, point.y];

    expect([...all, data.edges[0]!.contractCount, data.formatVersion]).toEqual([
      12345678901234567000, -0, 0.12345678901234568, 12345678901234567000, 3, 1,
    ]);
  });
});

describe('a number at a known place is refused as before', () => {
  it.each([
    ['name', small({ name: '1e400' }), 'name'],
    ['props', small({ props: '1e400' }), 'nodes[0].props'],
    ['description', small({ description: '1e400' }), 'nodes[0].description'],
    ['from', small({ edges: edgeText('', '1e400') }), 'edges[0].from'],
    ['layout', small({ layout: '1e400' }), 'layout'],
    [
      'x of a node',
      small({ layout: '{"nodes":{"n":{"x":1e400,"y":0}},"edges":{}}' }),
      'layout.nodes.n.x',
    ],
  ])('%s', async (_name, text, path) => {
    await expectRefused(text, [`invalid_shape ${path}`]);
  });

  it('updatedAt of an entry of project.json', async () => {
    const world = await openWorld();
    const text = world.manifest.replace(`"updatedAt": "${AT}"\n    }`, '"updatedAt": 1e400\n    }');

    expect(outcome(parseProjectFile(text))).toEqual(['invalid_shape schemas[0].updatedAt']);
    await world.storage.writeText(world.manifestPath, text);
    expect((await openProject(world.storage, world.dir)).ok).toBe(false);
    expect(await world.disk(world.manifestPath)).toBe(text);
  });
});
