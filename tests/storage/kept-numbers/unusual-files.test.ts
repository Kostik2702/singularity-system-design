// @vitest-environment node
// Files with no such numbers, with unusual ones or of an older version, and a large schema, are read and written whole.
import { describe, expect, it } from 'vitest';
import { parseSchemaFile, serializeSchema } from '@/storage/serialization';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { normalize, BIG, pretty, docOf, small, read, rewritten } from './documents';
import { openWorld, renameNodeC, renamedNodeC, outcome, expectRefused } from './world';

it('files without such numbers are read and written as before', async () => {
  const odd = {
    '12345678901234567890': '1e400',
    json: `{"a": "\\"", "b": 12345678901234567890}`,
    slash: 'ends with \\',
  };
  const source = {
    ...odd,
    u1: normalize('1.0'),
    u2: normalize('1E5'),
    u3: normalize('1e23'),
    u4: normalize('5e-324'),
  };
  const written = { ...odd, u1: 1, u2: 100000, u3: normalize('1e+23'), u4: normalize('5e-324') };
  const file = (props: RawRecord) => (id: string) => {
    const doc = docOf(id, []);

    doc.nodes[0]!.props = props;

    return pretty(doc);
  };

  const world = await openWorld(file(source));

  world.storage.writeText = new Proxy(world.storage.writeText, {
    apply: () => {
      throw new Error('a write');
    },
  });

  await world.reopen();
  expect(world.snapshot().session!.persistence.status).toBe('saved');
  await world.save();
  expect(await world.disk()).toBe(world.text);
  const again = await openWorld(file(source));

  renameNodeC(again, 'C2');
  await again.save();
  expect(await again.disk()).toBe(renamedNodeC(file(written)(again.firstEntry.id), 'C2'));
});

describe('an unusual file with a dangerous number', () => {
  const lines = ['{', '"formatVersion":1,', `"a":${BIG},`, '"b":-0,', '"c":1,', '"d":1,'];
  const broken = [...lines, '"e":1e400x', '}'];

  it.each([
    ['LF', broken.join('\n')],
    ['a BOM and CRLF', `\uFEFF${broken.join('\r\n')}`],
  ])('the line of the error, %s', async (_name, text) => {
    // The place is counted in the file as it lies on the disk
    expect(outcome(parseSchemaFile(text))).toEqual(['invalid_json 7']);
    await expectRefused(text, ['invalid_json 7']);
  });

  it('formatVersion of 20 digits is a newer version', async () => {
    const text = small({ version: BIG });
    const [first] = outcome(parseSchemaFile(text));

    expect(first).toMatch(/^newer_version/);
    const world = await openWorld(() => text);

    expect(world.snapshot().notice).toMatchObject({ kind: 'load' });
    expect(await world.disk()).toBe(text);
  });

  it('an entry of layout without its node goes, with its number and the warning', () => {
    const text = small({
      props: '{"z":-0}',
      layout: '{"nodes":{"gone":{"x":1,"y":1,"f":1e400},"n":{"x":1,"y":1,"f":-0}},"edges":{}}',
    });

    expect(outcome(read(text))).toEqual(['orphan_layout layout.nodes.gone']);
    expect(rewritten(text)).not.toContain('gone');
    expect(rewritten(text)).not.toContain('1e400');
    expect(rewritten(text).match(/: -0\n/g)).toHaveLength(2);
  });

  it('of repeated keys the last one stays, whichever is dangerous', () => {
    const props =
      '{"a":1e400,"a":5,"b":5,"b":-0,"c":{"d":1e400},"c":{"d":7},"10":1e400,"9":-0,"e":[-0,1],"e":[2,-0]}';
    const { nodes } = { nodes: rewritten(small({ props })) };

    expect(nodes).toContain(
      pretty({
        '10': normalize('1e400'),
        '9': normalize('-0'),
        a: 5,
        b: normalize('-0'),
        c: { d: 7 },
        e: [2, normalize('-0')],
      })
        .trimEnd()
        // JSON.stringify of the test lists `9` first; the file is by code units
        .replace(/ {2}"9": -0,\n {2}"10": 1e400,\n/, '  "10": 1e400,\n  "9": -0,\n')
        .replaceAll('\n', '\n      '),
    );
  });

  // The write recurses and ends with a RangeError past some thousands of nesting levels; the reading has no such
  // limit, so the deeper rows look at the model.
  const nested = (open: string, close: string, depth: number) =>
    small({ props: `{"a":${open.repeat(depth)}1e400${close.repeat(depth)}}` });

  it.each([
    ['2000 lists', nested('[', ']', 2000)],
    ['1000 objects', nested('{"k":', '}', 1000)],
  ])('%s deep: read and written', (_name, text) => {
    const written = rewritten(text);

    expect(written).toMatch(/^ +("k": )?1e400$/m);
    expect(rewritten(written)).toBe(written);
  });

  it.each([
    ['lists', nested('[', ']', 6000)],
    ['objects', nested('{"k":', '}', 6000)],
  ])('6000 %s deep: read, the number keeps its characters in the model', (_name, text) => {
    let value: unknown = read(text).data.nodes[0]!.props!['a'];

    for (let i = 0; i < 6000; i++) {
      value = Object.values(value as object)[0];
    }

    expect(JSON.stringify(value)).toContain('"1e400"');
  });
});

function numberedSchema() {
  let count = 0;
  // 20 digits, the last one is 1: no two are equal, and the application would round each of them
  const next = () => normalize(`${1000000000000000 + ++count}0001`);
  const nodeIds = Array.from({ length: 500 }, (_, i) => `n${i}`);
  const edgeIds = Array.from({ length: 700 }, (_, i) => `e${i}`);
  const text = pretty({
    formatVersion: 1,
    id: 's',
    kind: 'architecture',
    name: 'S',
    nodes: nodeIds.map((id) => ({
      id,
      type: 'service',
      name: id,
      props: { list: [next(), { deep: next() }], ticket: next() },
      ext: next(),
    })),
    edges: edgeIds.map((id, i) => ({
      id,
      type: 'http',
      from: { node: nodeIds[i % 500], ext: next() },
      to: { node: nodeIds[(i * 7 + 1) % 500], ext: next() },
      props: { ticket: next() },
      ext: next(),
    })),
    layout: {
      nodes: Object.fromEntries(nodeIds.map((id, i) => [id, { x: i, y: -i || 0, ext: next() }])),
      edges: Object.fromEntries(
        edgeIds.map((id, i) => [
          id,
          {
            waypoints: [
              { x: i, y: 1, ext: next() },
              { x: i, y: 2, ext: next() },
            ],
            ext: next(),
          },
        ]),
      ),
    },
    ext: next(),
  });

  return { text, count };
}

it('a schema of 500 nodes and 700 edges: a number of its own at every place, all where they were', () => {
  const { text, count } = numberedSchema();

  expect(count).toBe(500 * 5 + 700 * 7 + 1);
  expect(new Set(text.match(/\b\d{20}\b/g)).size).toBe(count);
  const written = rewritten(text).split('\n');
  // The first lines that differ, not a diff of the whole file
  const lines = text.split('\n');
  const wrong = lines.flatMap((line, i) => (line === written[i] ? [] : [[i, line, written[i]]]));

  expect(wrong.slice(0, 3)).toEqual([]);
  expect(written).toHaveLength(lines.length);
});

describe('a file of an older version is read as JSON.parse reads it', () => {
  type Raw = Record<string, unknown> & { nodes: { props: RawRecord }[] };
  const onProps = (change: (props: RawRecord) => RawRecord) => (raw: RawRecord) => {
    const { nodes } = raw as Raw;

    return { ...raw, nodes: [{ ...nodes[0]!, props: change(nodes[0]!.props) }, nodes[1]!] };
  };

  const migrations = [
    ['nothing', onProps((properties) => properties), { a: null, b: 5 }, {}],
    [
      'props go into a new key',
      onProps((properties) => ({ inner: properties })),
      { inner: { a: null, b: 5 } },
      {},
    ],
    [
      'a and b change places',
      onProps((properties) => ({ a: properties['b'], b: properties['a'] })),
      { a: 5, b: null },
      {},
    ],
    [
      'a new object with a number',
      (raw: RawRecord) => ({ ...raw, o: { k: 7 } }),
      { a: null, b: 5 },
      { o: { k: 7 } },
    ],
    [
      'b is doubled',
      onProps((properties) => ({ ...properties, b: (properties['b'] as number) * 2 })),
      { a: null, b: 10 },
      {},
    ],
  ] as const;

  it.each(migrations.map(([name, step, props, root]) => [name, { step, props, root }] as const))(
    '%s',
    (_name, { step, props, root }) => {
      const result = parseSchemaFile(small({ version: '0', props: '{"a":1e400,"b":5}' }), {
        0: step as never,
      });

      if (!result.ok) {
        throw new Error(JSON.stringify(result.errors));
      }

      expect(serializeSchema(result.data)).toBe(
        pretty({
          formatVersion: 1,
          id: 's',
          kind: 'architecture',
          name: 'S',
          nodes: [
            { id: 'n', type: 'service', name: 'N', description: 'd', props },
            { id: 'm', type: 'service', name: 'M' },
          ],
          edges: [],
          layout: { nodes: {}, edges: {} },
          ...root,
        }),
      );
    },
  );
});
