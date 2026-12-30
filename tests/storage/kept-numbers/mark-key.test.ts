// @vitest-environment node
// The app marks a kept number with a key of its own: a file that already holds that key is not opened or written.
import { describe, expect, it } from 'vitest';
import { openProject } from '@/storage/projects';
import { parseProjectFile, parseSchemaFile } from '@/storage/serialization';
import { pretty, MARK_KEY, docOf, small, edgeText, rewritten } from './documents';
import {
  manifestOf,
  undated,
  openWorld,
  renameNodeC,
  renamedNodeC,
  outcome,
  expectRefused,
} from './world';

describe('a file with the key of the mark is not opened and not written', () => {
  it.each([
    ['props, a number in it', small({ props: `{"o":{${MARK_KEY}:"1e400"}}` }), 'nodes[0].props.o'],
    ['props, a word in it', small({ props: `{"o":{${MARK_KEY}:"привет"}}` }), 'nodes[0].props.o'],
    [
      'an unknown key of an edge, an object beside others',
      small({ edges: edgeText(`,"o":{"a":1,${MARK_KEY}:{}}`) }),
      'edges[0].o',
    ],
    ['the root', small({ root: `,${MARK_KEY}:1` }), ''],
    [
      'an entry of layout without its node',
      small({ layout: `{"nodes":{"gone":{"x":1,"y":1,${MARK_KEY}:1}},"edges":{}}` }),
      'layout.nodes.gone',
    ],
    [
      'the key of an entry of layout',
      small({ layout: `{"nodes":{${MARK_KEY}:{"x":1,"y":1}},"edges":{}}` }),
      'layout.nodes',
    ],
    [
      'a list, spelled another way',
      small({ props: String.raw`{"l":[{"\u0000\u006e":"1"}]}` }),
      'nodes[0].props.l[0]',
    ],
  ])('%s', async (_name, text, path) => {
    await expectRefused(text, [`reserved_key ${path}`]);
  });

  const projectPlaces = [
    ['an unknown key of the root', '"list": [', `"list": [\n    {${MARK_KEY}: "1"},`, 'list[0]'],
    ['an entry', '"name": "Alpha",', `"name": "Alpha",\n      ${MARK_KEY}: 1,`, 'schemas[0]'],
  ] as const;

  it.each(projectPlaces.map(([name, from, to, path]) => [name, { from, to, path }] as const))(
    'project.json, %s',
    async (_name, { from, to, path }) => {
      const world = await openWorld();
      const text = world.manifest.replace(from, to);

      expect(outcome(parseProjectFile(text))).toEqual([`reserved_key ${path}`]);
      await world.storage.writeText(world.manifestPath, text);
      expect(await openProject(world.storage, world.dir)).toMatchObject({
        ok: false,
        error: { code: 'corrupt' },
      });
      expect(await world.disk(world.manifestPath)).toBe(text);
    },
  );
});

describe('the name of the mark that is not a key, and the order of the reasons', () => {
  it.each([
    ['a text', small({ description: MARK_KEY, props: `{"v":${MARK_KEY},"z":-0}` }), MARK_KEY],
    [
      'an escaped backslash, in a key too',
      small({ props: String.raw`{"\\u0000n":1,"v":"\\u0000n","z":-0}` }),
      String.raw`"\\u0000n"`,
    ],
  ])('%s stays', (_name, text, value) => {
    const written = rewritten(text);

    expect(written).toContain(`"v": ${value}`);
    expect(written).toContain('"z": -0\n');
    expect(rewritten(written)).toBe(written);
  });

  it('a newer version and broken JSON are told before the key', () => {
    const props = `{${MARK_KEY}:1}`;

    expect(outcome(parseSchemaFile(small({ props, version: '2' })))[0]).toMatch(/^newer_version/);
    const text = ['{', '"formatVersion":1,', `${MARK_KEY}:1,`, '"a":1,', '"b":1,', '"c":1,', ',}'];

    expect(outcome(parseSchemaFile(text.join('\n')))).toEqual(['invalid_json 7']);
  });
});

it('the key of the mark came into project.json while the project is open', async () => {
  const world = await openWorld();
  const broken = world.manifest.replace(
    '"list": [',
    `"o": {\n    ${MARK_KEY}: "1"\n  },\n  "list": [`,
  );

  await world.storage.writeText(world.manifestPath, broken);
  renameNodeC(world, 'C2');
  await world.save();
  expect(await world.disk()).toBe(renamedNodeC(world.text, 'C2'));
  expect(await world.disk(world.manifestPath)).toBe(broken);
  expect(world.snapshot().session!.persistence.status).toBe('error');
  await world.storage.writeText(world.manifestPath, world.manifest);
  renameNodeC(world, 'C3');
  await world.save();
  expect(world.snapshot().session!.persistence.status).toBe('saved');
  expect(await world.disk()).toBe(renamedNodeC(world.text, 'C3'));
  await world.expectManifest(world.firstEntry, world.secondEntry);
});

describe('an id equal to the name of the mark', () => {
  it.each([
    ['a node', small({ nodeId: MARK_KEY }), 'nodes[0].id'],
    ['an edge', small({ edges: edgeText('', '{"node":"m"}', MARK_KEY) }), 'edges[0].id'],
  ])('%s is refused', async (_name, text, path) => {
    await expectRefused(text, [`reserved_key ${path}`]);
  });

  it('of the schema and of the project it is a value like any other: saved, opened again, the numbers stay', async () => {
    const world = await openWorld();
    const mark = '\u0000n';
    const file = pretty(docOf(mark));
    const manifest = pretty(
      manifestOf(mark, [{ ...world.firstEntry, id: mark }, world.secondEntry]),
    );

    await world.storage.writeText(world.path, file);
    await world.storage.writeText(world.manifestPath, manifest);
    await world.reopen(mark);
    renameNodeC(world, 'C2');
    await world.save();
    await world.reopen(mark);
    renameNodeC(world, 'C3');
    await world.save();
    expect(world.snapshot().session!.persistence.status).toBe('saved');
    expect(await world.disk()).toBe(renamedNodeC(file, 'C3'));
    expect(undated(await world.disk(world.manifestPath))).toBe(manifest);
  });
});
