// @vitest-environment node
// A schema file and project.json keep every number the app does not understand. Texts are compared, built by an
// indenter of the test and exact decimal arithmetic, because `JSON.parse` loses such numbers.
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { Project } from '@/common/types/storage/project';
import { exportSchemaMarkdown } from '@/export/markdown';
import { otherNodeProperties } from '@/features/editor/inspector/other-properties';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  contractsFileOf,
  createProject,
  createSchema,
  deleteSchema,
  openProject,
  renameSchema,
  saveContracts,
  saveSchema,
  setAsideContracts,
} from '@/storage/projects';
import {
  parseProjectFile,
  parseSchemaFile,
  serializeProject,
  serializeSchema,
} from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';

type Json = Record<string, unknown>;

/** A number as it is spelled in the file: stands in a document of the test until `pretty` takes its quotes off. */
function normalize(text: string): string {
  return `§${text}§`;
}

const DANGEROUS = [
  '12345678901234567890',
  '9007199254740993',
  '0.1234567890123456789',
  '1e400',
  '-1e400',
  '1e-400',
  '-0',
];
const BIG = DANGEROUS[0]!;

/** `n0`…`n6`, a number under each key. */
function numbers(): Json {
  return Object.fromEntries(DANGEROUS.map((literal, i) => [`n${i}`, normalize(literal)]));
}

/** The canonical text: 2 spaces, LF; the keys must be given in the order of the file. */
function pretty(doc: unknown): string {
  return `${JSON.stringify(doc, null, 2).replace(/"§([^"§]*)§"/g, '$1')}\n`;
}

/** Every name the mark could be seen by. */
function expectNoMark(text: string) {
  expect(text).not.toContain('\\u0000');
  expect(text).not.toContain('\u0000');
  expect(text).not.toContain('[object Object]');
}

const MARK_KEY = String.raw`"\u0000n"`;

type Node = { id: string; type: string; name: string; description?: string; props?: Json } & Json;
interface Doc {
  formatVersion: number;
  id: string;
  kind: string;
  name: string;
  nodes: Node[];
  edges: Json[];
  layout: { nodes: Record<string, Json>; edges: Record<string, Json> } & Json;
  [key: string]: unknown;
}

const PLACES = [
  'props of a node',
  'a list in a list in an object of props',
  'props of an edge',
  'an unknown key of a node and of an edge',
  'an unknown key of from and to',
  'an unknown key of layout',
  'an unknown key of the layout entries of a node and of an edge',
  'an unknown key of a bend',
  'an unknown key of the root, straight and deep',
] as const;

type Place = (typeof PLACES)[number];

/** Nodes `a`, `b`, `c` and the edge `e` from `a` to `b`; the numbers stand at the places `has` names. */
function docOf(id: string, places: readonly Place[] = PLACES, name = 'Alpha'): Doc {
  const at = (place: Place, extra: Json): Json => (places.includes(place) ? extra : {});
  const extraKeys = () => ({ ext: numbers() });
  const props = {
    ...at('a list in a list in an object of props', {
      deep: { list: [[{ inner: DANGEROUS.map(normalize) }]] },
    }),
    ...at('props of a node', numbers()),
    tech: 'Go',
  };

  return {
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes: [
      {
        id: 'a',
        type: 'service',
        name: 'A',
        props,
        ...at('an unknown key of a node and of an edge', extraKeys()),
      },
      { id: 'b', type: 'service', name: 'B' },
      { id: 'c', type: 'service', name: 'C' },
    ],
    edges: [
      {
        id: 'e',
        type: 'http',
        from: { node: 'a', ...at('an unknown key of from and to', extraKeys()) },
        to: { node: 'b', ...at('an unknown key of from and to', { ext: { n0: normalize('-0') } }) },
        props: { ...at('props of an edge', numbers()), z: 1 },
        ...at('an unknown key of a node and of an edge', extraKeys()),
      },
    ],
    layout: {
      nodes: {
        a: {
          x: 0,
          y: 0,
          ...at('an unknown key of the layout entries of a node and of an edge', extraKeys()),
        },
        b: { x: 300, y: 0 },
        c: { x: 600, y: 0 },
      },
      edges: {
        e: {
          waypoints: [{ x: 150, y: 80, ...at('an unknown key of a bend', extraKeys()) }],
          ...at('an unknown key of the layout entries of a node and of an edge', extraKeys()),
        },
      },
      ...at('an unknown key of layout', extraKeys()),
    },
    ...at('an unknown key of the root, straight and deep', {
      ext: numbers(),
      zz: [[{ deep: numbers() }]],
    }),
  };
}

const AT = '2026-01-02T03:04:05.678Z';

type Entry = { id: string; file: string; name: string } & Json;

function entryOf(entry: { id: string; file: string; name: string }): Entry {
  return {
    id: entry.id,
    file: entry.file,
    name: entry.name,
    ticket: numbers(),
    updatedAt: AT,
  };
}

function manifestOf(id: string, schemas: Entry[]): Json {
  return {
    formatVersion: 1,
    id,
    name: 'Chat',
    createdAt: AT,
    updatedAt: AT,
    schemas,
    ext: numbers(),
    list: [DANGEROUS.map(normalize)],
  };
}

/** The dates are the only thing a save changes in project.json. */
function undated(text: string) {
  return text.replace(/"\d{4}-\d\d-\d\dT[\d:.]+Z"/g, `"${AT}"`);
}

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** A project on disk with the schemas Alpha (the text of the case) and Beta, numbers in project.json too. */
async function openWorld(textOf: (id: string) => string = (id) => pretty(docOf(id))) {
  const storage = new MemoryStorage();
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const alpha = unwrap(await createSchema({ adapter: storage, project }, 'Alpha'));
  const beta = unwrap(await createSchema({ adapter: storage, project: alpha.project }, 'Beta'));

  project = beta.project;
  const [firstEntry, secondEntry] = project.manifest.schemas.map(entryOf) as [Entry, Entry];
  const path = storage.join(project.dir, firstEntry.file);
  const manifestPath = storage.join(project.dir, 'project.json');
  const manifest = pretty(manifestOf(project.manifest.id, [firstEntry, secondEntry]));

  await storage.writeText(manifestPath, manifest);
  const text = textOf(firstEntry.id);

  await storage.writeText(path, text);
  const open = async () => unwrap(await openProject(storage, project.dir));

  const start = async (schemaId = firstEntry.id) => {
    const session = createProjectSession({
      storage,
      initial: await open(),
      isAutosaveOn: () => false,
      onLeave: () => {},
    });

    session.start();
    await settle();

    if (session.getSnapshot().session?.schemaId !== schemaId) {
      session.select(schemaId);
    }

    await settle();

    return session;
  };

  let session = await start();
  const store = () => session.getSnapshot().session!.store.getState();

  type Command = Parameters<ReturnType<typeof store>['dispatch']>[0];

  return {
    storage,
    dir: project.dir,
    projectId: project.manifest.id,
    firstEntry,
    secondEntry,
    path,
    text,
    manifest,
    manifestPath,
    open,
    store,
    snapshot: () => session.getSnapshot(),
    session: () => session,
    do: (command: Command) => {
      store().dispatch(command);
    },
    save: async () => {
      await session.getSnapshot().session!.persistence.save();
      await settle();
    },
    reopen: async (schemaId?: string) => {
      session = await start(schemaId);
    },
    disk: (file = path) => storage.readText(file),
    expectManifest: async (...entries: Json[]) =>
      expect(undated(await storage.readText(manifestPath))).toBe(
        pretty(manifestOf(project.manifest.id, entries as Entry[])),
      ),
  };
}

type World = Awaited<ReturnType<typeof openWorld>>;

function renameNodeC(world: World, name: string) {
  world.do({ type: 'updateNode', id: 'c', patch: { name } });
}

function renamedNodeC(text: string, name: string) {
  return text.replace('"name": "C"', `"name": "${name}"`);
}

describe('S-1: an edit of a neighbour node changes nothing else in the file', () => {
  it.each(PLACES)('%s', async (place) => {
    const world = await openWorld((id) => pretty(docOf(id, [place])));

    for (const literal of DANGEROUS) {
      expect(world.text).toMatch(new RegExp(`[ ]${literal.replace('.', '\\.')}[,\n]`));
    }

    renameNodeC(world, 'C2');
    await world.save();
    expect(await world.disk()).toBe(renamedNodeC(world.text, 'C2'));
    await world.expectManifest(world.firstEntry, world.secondEntry);
  });
});

describe('S-2: an action with the same element, a save and another opening', () => {
  const contract = { id: 'k', form: 'http', method: 'GET', path: '/x' };
  const tech = (world: World, value: string) =>
    world.do({
      type: 'updateNode',
      id: 'a',
      patch: { props: { ...world.store().schema.nodes[0]!.props, tech: value } },
    });
  const CASES: [string, (world: World) => unknown, ((doc: Doc) => void)?][] = [
    [
      'tech',
      (world) => tech(world, 'Rust'),
      (draft) => {
        draft.nodes[0]!.props!['tech'] = 'Rust';
      },
    ],
    [
      'name and description',
      (world) => world.do({ type: 'updateNode', id: 'a', patch: { name: 'A2', description: 'd' } }),
      (draft) => {
        const { id, type, props, ext: unknownKey } = draft.nodes[0]!;

        draft.nodes[0] = { id, type, name: 'A2', description: 'd', props: props!, ext: unknownKey };
      },
    ],
    [
      'the type of the node',
      (world) => world.do({ type: 'updateNode', id: 'a', patch: { type: 'database' } }),
      (draft) => {
        draft.nodes[0]!.type = 'database';
      },
    ],
    [
      'the type of the edge',
      (world) => world.do({ type: 'updateEdge', id: 'e', patch: { type: 'grpc' } }),
      (draft) => {
        draft.edges[0]!['type'] = 'grpc';
      },
    ],
    [
      'a note, the edge goes, undo',
      (world) => {
        world.do({ type: 'updateNode', id: 'a', patch: { type: 'note' } });
        expect(world.store().schema.edges).toHaveLength(0);
        world.store().undo();
      },
    ],
    [
      'a move',
      (world) => world.do({ type: 'moveNodes', moves: [{ id: 'a', x: 7, y: 9 }] }),
      (draft) => {
        Object.assign(draft.layout.nodes['a']!, { x: 7, y: 9 });
      },
    ],
    [
      'the edge reversed',
      async (world) => {
        await world.snapshot().session!.contracts.enter();
        world.store().dispatch({ type: 'reverseEdge', id: 'e' });
      },
      (draft) => {
        const edge = draft.edges[0]!;

        [edge['from'], edge['to']] = [edge['to'], edge['from']];
      },
    ],
    [
      'removed with its edge, undo',
      (world) => {
        world.do({ type: 'removeSelection', nodes: ['a'], edges: ['e'] });
        world.store().undo();
      },
    ],
    [
      'tech, undo, redo',
      (world) => {
        tech(world, 'Zig');
        world.store().undo();
        world.store().redo();
      },
      (draft) => {
        draft.nodes[0]!.props!['tech'] = 'Zig';
      },
    ],
    [
      'a contract of the edge',
      async (world) => {
        await world.snapshot().session!.contracts.enter();
        world.do({ type: 'addContract', edgeId: 'e', contract: contract as unknown as Contract });
      },
      (draft) => {
        const { ext: unknownKey, ...rest } = draft.edges[0]!;

        draft.edges[0] = { ...rest, contractCount: 1, ext: unknownKey };
      },
    ],
  ];

  it.each(CASES)('%s', async (_name, act, edit) => {
    const world = await openWorld();
    const doc = docOf(world.firstEntry.id);

    edit?.(doc);
    await act(world);
    renameNodeC(world, 'C2'); // an undone action alone leaves nothing to save
    await world.save();
    expect(await world.disk()).toBe(renamedNodeC(pretty(doc), 'C2'));
    await world.reopen();
    renameNodeC(world, 'C3');
    await world.save();
    expect(await world.disk()).toBe(renamedNodeC(pretty(doc), 'C3'));
    await world.expectManifest(world.firstEntry, world.secondEntry);
  });
});

describe('S-3: a rename of the schema keeps its numbers', () => {
  const crlf = (id: string) => `\uFEFF${pretty(docOf(id)).replaceAll('\n', '\r\n')}`;

  it.each([
    ['not open, another one is', undefined, true],
    ['open and not changed', undefined, false],
    ['not open, the file has a BOM and CRLF', crlf, true],
  ])('%s', async (_name, textOf, isClosed) => {
    const world = await openWorld(textOf);

    if (isClosed) {
      await world.reopen(world.secondEntry.id);
    }

    expect((await world.session().rename(world.firstEntry.id, 'Renamed')).ok).toBe(true);
    expect(await world.disk()).toBe(pretty(docOf(world.firstEntry.id, PLACES, 'Renamed')));
    await world.expectManifest({ ...world.firstEntry, name: 'Renamed' }, world.secondEntry);
  });
});

it('S-4: edits of a schema removed in another window are saved with its numbers', async () => {
  const world = await openWorld();
  let other = unwrap(
    await deleteSchema(
      { adapter: world.storage, project: await world.open() },
      world.firstEntry.id,
    ),
  );

  other = unwrap(await createSchema({ adapter: world.storage, project: other }, 'Alpha')).project;
  const taken = other.manifest.schemas.at(-1)!;

  expect(taken.file).toBe(world.firstEntry.file); // the new schema has the same file
  const theirs = await world.disk();

  renameNodeC(world, 'C2');
  await world.save();
  const list = unwrap(await openProject(world.storage, world.dir)).manifest.schemas;
  const mine = list.find((entry) => entry.id === world.firstEntry.id)!;

  expect(mine.file).not.toBe(world.firstEntry.file);
  expect(await world.disk(world.storage.join(world.dir, mine.file))).toBe(
    renamedNodeC(world.text, 'C2'),
  );
  expect(await world.disk()).toBe(theirs);
  const { id, file, name } = taken;

  await world.expectManifest(
    world.secondEntry,
    { id, file, name, updatedAt: AT },
    { ...world.firstEntry, file: mine.file },
  );
});

describe('S-5: project.json keeps the numbers at every write', () => {
  const contracts = (id: string) => ({ formatVersion: 1, schemaId: id, edges: {} }) as never;
  const CASES: [
    string,
    (world: World, project: Project) => Promise<{ ok: boolean }>,
    (world: World, list: Entry[]) => Json[],
  ][] = [
    [
      'a schema is created',
      (world, project) => createSchema({ adapter: world.storage, project }, 'Gamma'),
      (world, list) => [world.firstEntry, world.secondEntry, { ...list[2]!, updatedAt: AT }],
    ],
    [
      'Alpha is changed and saved',
      async (world, project) => {
        const read = parseSchemaFile(world.text);

        if (!read.ok) {
          throw new Error('not read');
        }

        return saveSchema({ adapter: world.storage, project }, read.data);
      },
      (world) => [world.firstEntry, world.secondEntry],
    ],
    [
      'Alpha is renamed',
      (world, project) =>
        renameSchema(
          { adapter: world.storage, project },
          { schemaId: world.firstEntry.id, name: 'A2' },
        ),
      (world) => [{ ...world.firstEntry, name: 'A2' }, world.secondEntry],
    ],
    [
      'Alpha is removed',
      (world, project) => deleteSchema({ adapter: world.storage, project }, world.firstEntry.id),
      (world) => [world.secondEntry],
    ],
    [
      'contracts of Alpha are saved',
      (world, project) =>
        saveContracts(
          { adapter: world.storage, project },
          {
            schemaId: world.firstEntry.id,
            doc: contracts(world.firstEntry.id),
            base: { kind: 'absent' } as never,
          },
        ),
      (world) => [world.firstEntry, world.secondEntry],
    ],
    [
      '«Start over» at a damaged contracts file',
      async (world, project) => {
        await world.storage.writeText(
          world.storage.join(world.dir, contractsFileOf(world.firstEntry.file)),
          '{bad',
        );

        return setAsideContracts({ adapter: world.storage, project }, world.firstEntry.id);
      },
      (world) => [world.firstEntry, world.secondEntry],
    ],
  ];

  it.each(CASES)('%s', async (_name, act, entries) => {
    const world = await openWorld();
    const result = await act(world, await world.open());

    expect(result.ok).toBe(true);
    const text = await world.disk(world.manifestPath);

    expect(text).not.toBe(world.manifest); // the control: the file was written
    const list = (JSON.parse(text) as { schemas: Entry[] }).schemas;

    await world.expectManifest(...entries(world, list));
  });
});

it('S-6: the numbers of the disk and of the memory of the window meet in one project.json', async () => {
  const world = await openWorld();
  const gamma = {
    ...entryOf({ id: 'g', file: 'schemas/g.json', name: 'G' }),
    ticket: normalize('1e-400'),
  };
  const beta = { ...world.secondEntry, ticket: normalize('-0') };
  const alpha = { ...world.firstEntry, name: 'Old', ticket: normalize(BIG) };

  await world.storage.writeText(
    world.manifestPath,
    pretty(manifestOf(world.projectId, [gamma, beta, alpha] as Entry[])),
  );
  await world.storage.writeText(
    world.storage.join(world.dir, gamma.file),
    pretty(docOf('g', [], 'G')),
  );
  renameNodeC(world, 'C2');
  await world.save();
  expect(await world.disk()).toBe(renamedNodeC(world.text, 'C2'));
  await world.expectManifest(gamma, beta, { ...alpha, name: 'Alpha' });
});

/** A one-line schema file of one node `n`, its parts given as raw JSON text. */
const SMALL_PARTS = {
  version: '1',
  id: '"s"',
  name: '"S"',
  node: '',
  nodeId: '"n"',
  description: '"d"',
  props: '{}',
  edges: '',
  layout: '{"nodes":{},"edges":{}}',
  root: '',
};

function small(parts: Partial<typeof SMALL_PARTS> = {}): string {
  const { version, id, name, node, nodeId, description, props, edges, layout, root } = {
    ...SMALL_PARTS,
    ...parts,
  };

  return (
    `{"formatVersion":${version},"id":${id},"kind":"architecture","name":${name},"nodes":[{"id":${nodeId},` +
    `"type":"service","name":"N","description":${description},"props":${props}${node}},` +
    `{"id":"m","type":"service","name":"M"}],"edges":[${edges}],"layout":${layout}${root}}`
  );
}

function edgeText(extra = '', from = '{"node":"m"}', id = '"e"') {
  return `{"id":${id},"type":"http","from":${from},"to":{"node":"m"}${extra}}`;
}

function read(text: string) {
  const result = parseSchemaFile(text);

  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }

  return result;
}

function rewritten(text: string) {
  return serializeSchema(read(text).data);
}

/** What the reader says about a file: the errors, or the warnings of an opened one. */
function outcome(result: ReturnType<typeof parseSchemaFile | typeof parseProjectFile>) {
  return (result.ok ? result.warnings : result.errors).map((issue) =>
    [issue.code, issue.path, 'line' in issue ? issue.line : undefined]
      .filter((part) => part !== undefined)
      .join(' '),
  );
}

describe('S-8: what «Other properties» and the export show', () => {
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

  it('S-7 below the window: an unknown key of the node, the props of an edge', () => {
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

describe('S-9: one name at its own place and at another', () => {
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

/** The file stays closed with the reason, and no save, rename or opening writes it. */
async function expectRefused(text: string, reason: string[]) {
  expect(outcome(parseSchemaFile(text))).toEqual(reason);
  const world = await openWorld(() => text);
  // `readText` leaves the BOM out
  const bytes = await world.storage.readBytes(world.path);
  const { session, notice } = world.snapshot();

  expect(session).toBeNull();
  expect(notice).toMatchObject({ kind: 'load', error: { code: 'corrupt' } });
  expect((await world.session().rename(world.firstEntry.id, 'Renamed')).ok).toBe(false);
  await world.reopen(world.secondEntry.id);
  world.do({
    type: 'addNode',
    args: { id: 'x', type: 'service', name: 'X', position: { x: 0, y: 0 } } as never,
  });
  await world.save();
  expect(world.snapshot().session!.persistence.lastError).toBeNull();
  await world.expectManifest(world.firstEntry, world.secondEntry);
  expect(await world.storage.readBytes(world.path)).toEqual(bytes);
  expect(bytes).toEqual(new TextEncoder().encode(text));
}

describe('S-10: a number at a known place is refused as before', () => {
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

it('S-11: files without such numbers are read and written as before', async () => {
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
  const file = (props: Json) => (id: string) => {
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

describe('S-12: an unusual file with a dangerous number', () => {
  const lines = ['{', '"formatVersion":1,', `"a":${BIG},`, '"b":-0,', '"c":1,', '"d":1,'];
  const broken = [...lines, '"e":1e400x', '}'];

  it.each([
    ['LF', broken.join('\n')],
    ['a BOM and CRLF', `\uFEFF${broken.join('\r\n')}`],
  ])('the line of the error, %s', async (_name, text) => {
    // the place is counted in the file as it lies on the disk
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
  // the first lines that differ, not a diff of the whole file
  const lines = text.split('\n');
  const wrong = lines.flatMap((line, i) => (line === written[i] ? [] : [[i, line, written[i]]]));

  expect(wrong.slice(0, 3)).toEqual([]);
  expect(written).toHaveLength(lines.length);
});

describe('S-13: a file with the key of the mark is not opened and not written', () => {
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

describe('S-14: the name of the mark that is not a key, and the order of the reasons', () => {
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

it('S-15: the key of the mark came into project.json while the project is open', async () => {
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

describe('S-16: a file of an older version is read as JSON.parse reads it', () => {
  type Raw = Record<string, unknown> & { nodes: { props: Json }[] };
  const onProps = (change: (props: Json) => Json) => (raw: Json) => {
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
      (raw: Json) => ({ ...raw, o: { k: 7 } }),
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

describe('S-17: an id equal to the name of the mark', () => {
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

// Random files: the text of a file and the text the app must write are built side by side.

/** A decimal number as sign, digits without zeros at the ends and power of ten: equal only for equal values. */
function decimal(text: string): string {
  const [, sign, whole, fraction = '', power = '0'] =
    /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([-+]?\d+))?$/.exec(text)!;
  let digits = BigInt(whole! + fraction);

  if (digits === 0n) {
    return `${sign}0`;
  }

  let exponent = BigInt(power) - BigInt(fraction.length);

  while (digits % 10n === 0n) {
    digits /= 10n;
    exponent += 1n;
  }

  return `${sign}${digits}e${exponent}`;
}

function plain(text: string): string {
  return JSON.stringify(Number(text));
}

function isDangerous(text: string): boolean {
  return plain(text) === 'null' || decimal(plain(text)) !== decimal(text);
}

/** Mulberry32: the same seed gives the same files. */
function createRandom(seed: number) {
  let state = seed;
  const nextInteger = (max: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * max);
  };

  return { nextInteger, pick: <Item>(xs: readonly Item[]): Item => xs[nextInteger(xs.length)]! };
}

type Random = ReturnType<typeof createRandom>;

const EDGE_NUMBERS = [
  ...DANGEROUS,
  '9007199254740992',
  '9007199254740991',
  '1.7976931348623157e308',
  '1.7976931348623159e308',
  '5e-324',
  '2e-324',
  '0.1000000000000000055',
  '1E400',
  '-0.0',
  '-0e5',
  '0e999',
  '1.0',
  '1E5',
  '1e23',
  '100000000000000000000',
  '3.0000000000000000001',
];

function randomNumber(random: Random): string {
  if (random.nextInteger(3) === 0) {
    return random.pick(EDGE_NUMBERS);
  }

  const digits = (length: number) => Array.from({ length }, () => random.nextInteger(10)).join('');
  const whole = random.pick(['0', `${1 + random.nextInteger(9)}${digits(random.nextInteger(22))}`]);
  const fraction = random.pick(['', '', `.${digits(1 + random.nextInteger(22))}`]);
  const power = random.pick([
    '',
    '',
    '',
    `${random.pick(['e', 'E'])}${random.pick(['', '+', '-'])}${random.nextInteger(330)}`,
  ]);

  return `${random.pick(['', '', '-'])}${whole}${fraction}${power}`;
}

/** `text` as another program could spell it, `canonical` as the app must write it. */
interface Spelled {
  text: string;
  canonical: string;
}

function same(text: string): Spelled {
  return { text, canonical: text };
}

function string(value: string): Spelled {
  return same(JSON.stringify(value));
}

interface Kit {
  random: Random;
  /** A number of a place the app does not know. */
  foreign: () => Spelled;
  dangerous: number;
}

function space(random: Random) {
  return random.pick(['', '', '', ' ', '\n', '\r\n', '\t ']);
}

/** Keys that mean something at other places of the format, keys like numbers, prototype names. */
const KEYS = [
  'x',
  'y',
  'contractCount',
  'formatVersion',
  'waypoints',
  'nodes',
  'edges',
  'layout',
  'props',
  'id',
  'schemas',
  '10',
  '9',
  '0',
  '12345678901234567890',
  '1e400',
  'constructor',
  'toString',
  'length',
  'Ключ',
  'a b',
  'q"\\',
];

/** `known` are in the order of the format, the rest follow by code units; `gone` is in the file and not written. */
interface ObjectKeys {
  known: [string, Spelled][];
  unknown: [string, Spelled][];
  gone?: [string, Spelled][];
}

function object(
  { random }: Kit,
  depth: number,
  { known, unknown, gone = [] }: ObjectKeys,
): Spelled {
  const members: [string, Spelled][] = [];

  for (const member of [...known, ...unknown, ...gone]) {
    members.splice(random.nextInteger(members.length + 1), 0, member);
  }

  // a repeat of a key before the one that counts
  if (members.length > 0 && random.nextInteger(4) === 0) {
    const at = random.nextInteger(members.length);
    const other = random.pick(['1e400', '7', '"text"', '[-0]', '{"x":1e400}']);

    members.splice(random.nextInteger(at + 1), 0, [members[at]![0], same(other)]);
  }

  const spelledKey = (key: string) =>
    random.nextInteger(8) === 0 && /^[a-z]/.test(key)
      ? `"\\u${key.charCodeAt(0).toString(16).padStart(4, '0')}${JSON.stringify(key).slice(2)}`
      : JSON.stringify(key);
  const written = [...known, ...unknown.sort(([first], [second]) => (first < second ? -1 : 1))];
  const pad = '  '.repeat(depth + 1);
  const body = written.map(([key, value]) => `${pad}${JSON.stringify(key)}: ${value.canonical}`);

  return {
    text: `{${space(random)}${members
      .map(
        ([key, member]) =>
          `${spelledKey(key)}${space(random)}:${space(random)}${member.text}${space(random)}`,
      )
      .join(`,${space(random)}`)}}`,
    canonical: body.length === 0 ? '{}' : `{\n${body.join(',\n')}\n${'  '.repeat(depth)}}`,
  };
}

function list({ random }: Kit, depth: number, items: Spelled[]): Spelled {
  const pad = '  '.repeat(depth + 1);

  return {
    text: `[${space(random)}${items.map((item) => item.text).join(`${space(random)},${space(random)}`)}${space(random)}]`,
    canonical:
      items.length === 0
        ? '[]'
        : `[\n${items.map((item) => pad + item.canonical).join(',\n')}\n${'  '.repeat(depth)}]`,
  };
}

function anyValue(kit: Kit, depth: number, level = 0): Spelled {
  const { random } = kit;
  const kind = random.nextInteger(level > 2 ? 6 : 10);

  if (kind < 4) {
    return kit.foreign();
  }

  if (kind === 4) {
    return string(
      random.pick(['1e400', '{"n": 12345678901234567890}', '\\', '"', '\u0000n', '-0', '{\n']),
    );
  }

  if (kind === 5) {
    return same(random.pick(['true', 'false', 'null']));
  }

  if (kind < 8) {
    return list(
      kit,
      depth,
      Array.from({ length: random.nextInteger(4) }, () => anyValue(kit, depth + 1, level + 1)),
    );
  }

  return object(kit, depth, {
    known: [],
    unknown: foreignKeys(kit, depth, { own: [], level: level + 1 }),
  });
}

/** Up to three keys the object does not know, `own` are the ones it does. */
function foreignKeys(
  kit: Kit,
  depth: number,
  { own, level = 0 }: { own: readonly string[]; level?: number },
): [string, Spelled][] {
  const keys = new Set(
    Array.from({ length: kit.random.nextInteger(4) }, () => kit.random.pick(KEYS)),
  );

  return [...keys]
    .filter((key) => !own.includes(key))
    .map((key) => [key, anyValue(kit, depth + 1, level)]);
}

type Fault = 'syntax' | 'key' | 'newer' | 'shape' | 'reference' | 'id' | null;
interface Sample extends Spelled {
  /** What the reader must say: `outcome` of the file, the warnings of an opened one sorted. */
  outcome: string[];
}

function coordinate(kit: Kit): Spelled {
  let text = randomNumber(kit.random);

  while (plain(text) === 'null') {
    text = randomNumber(kit.random);
  }

  return { text, canonical: plain(text) };
}

const VERSIONS = ['1', '1', '1.0', '1e0', '1.0000000000000000001'];

function version(kit: Kit, fault: Fault): Spelled {
  return {
    text: fault === 'newer' ? kit.random.pick(['2', BIG, '1e300']) : kit.random.pick(VERSIONS),
    canonical: '1',
  };
}

const COUNTS: [string, string | null][] = [
  ['3', '3'],
  ['3.0000000000000000001', '3'],
  ['9007199254740991', '9007199254740991'],
  ['1e400', null],
  [BIG, null],
  ['0', null],
  ['-0', null],
  ['2.5', null],
  ['"3"', null],
];
const IDS = ['a', '10', 'x', '9', 'contractCount', 'waypoints', 'Узел', 'nodes', 'y'];

function schemaSample(kit: Kit, fault: Fault): Sample {
  const { random } = kit;
  const point = (depth: number, item = coordinate(kit)) =>
    object(kit, depth, {
      known: [
        ['x', item],
        ['y', coordinate(kit)],
      ],
      unknown: foreignKeys(kit, depth, { own: ['x', 'y'] }),
    });
  const props = (depth: number): [string, Spelled][] => {
    if (random.nextInteger(3) === 0) {
      return [];
    }

    const unknown = foreignKeys(kit, depth, { own: [] });

    return [['props', object(kit, depth, { known: [], unknown })]];
  };

  const ids = IDS.slice(0, 2 + random.nextInteger(4));
  const edgeIds = IDS.slice(ids.length, ids.length + random.nextInteger(4));

  if (edgeIds.length === 0 && fault === 'reference') {
    edgeIds.push('e');
  }

  const faulty = random.pick(ids);
  const warnings: string[] = [];

  const NODE = ['id', 'type', 'name', 'description', 'props'];
  const ownProps = (isBroken: boolean): [string, Spelled][] =>
    isBroken ? [['props', same('1e400')]] : props(3);
  const countIf = (isListed: boolean, count: [string, Spelled]): [string, Spelled][] =>
    isListed ? [count] : [];
  const nodes = ids.map((id) => {
    const isBroken = fault === 'shape' && id === faulty;

    return object(kit, 2, {
      known: [
        ['id', string(id)],
        ['type', string('service')],
        ['name', string('Имя 1e400')],
        ...ownProps(isBroken),
      ],
      unknown: foreignKeys(kit, 2, { own: NODE }),
    });
  });
  const EDGE = ['id', 'type', 'from', 'to', 'name', 'description', 'props', 'contractCount'];
  const end = (id: string) =>
    object(kit, 3, {
      known: [['node', string(id)]],
      unknown: foreignKeys(kit, 3, { own: ['node', 'port'] }),
    });
  const edges = edgeIds.map((id, i) => {
    const [text, canonical] = random.pick(COUNTS);
    const count: [string, Spelled] = ['contractCount', { text, canonical: canonical ?? '' }];
    const to = fault === 'reference' && i === 0 ? 'nobody' : random.pick(ids);
    const has = random.nextInteger(2) === 0;

    return object(kit, 2, {
      known: [
        ['id', string(id)],
        ['type', string('http')],
        ['from', end(random.pick(ids))],
        ['to', end(to)],
        ...props(3),
        ...countIf(has && canonical !== null, count),
      ],
      unknown: foreignKeys(kit, 2, { own: EDGE }),
      gone: has && canonical === null ? [count] : [],
    });
  });
  const placed = (all: string[], entry: () => Spelled, section: string): Spelled => {
    const kept = all
      .filter(() => random.nextInteger(3) > 0)
      .map((id): [string, Spelled] => [id, entry()]);
    const gone =
      random.nextInteger(4) === 0
        ? [[random.pick(['gone', '77']), entry()] as [string, Spelled]]
        : [];

    for (const [id] of gone) {
      warnings.push(`orphan_layout layout.${section}.${id}`);
    }

    return object(kit, 2, { known: kept, unknown: [], gone });
  };

  const bends = () =>
    object(kit, 3, {
      known: [
        [
          'waypoints',
          list(
            kit,
            4,
            Array.from({ length: random.nextInteger(3) }, () => point(5)),
          ),
        ],
      ],
      unknown: foreignKeys(kit, 3, { own: ['waypoints'] }),
    });
  const layout = object(kit, 1, {
    known: [
      ['nodes', placed(ids, () => point(3), 'nodes')],
      ['edges', placed(edgeIds, bends, 'edges')],
    ],
    unknown: foreignKeys(kit, 1, { own: ['nodes', 'edges'] }),
  });
  const ROOT = ['formatVersion', 'id', 'kind', 'name', 'nodes', 'edges', 'layout'];
  const file = object(kit, 0, {
    known: [
      ['formatVersion', version(kit, fault)],
      ['id', string('s')],
      ['kind', string('architecture')],
      ['name', string('S')],
      ['nodes', list(kit, 1, nodes)],
      ['edges', list(kit, 1, edges)],
      ['layout', layout],
    ],
    unknown: foreignKeys(kit, 0, { own: ROOT }),
  });
  const at = ids.indexOf(faulty);

  return withFault(kit, file, {
    fault,
    warnings,
    said: {
      shape: `invalid_shape nodes[${at}].props`,
      reference: 'dangling_edge edges[0].to.node',
    },
  });
}

function projectSample(kit: Kit, fault: Fault): Sample {
  const { random } = kit;
  const ids = IDS.slice(0, 2 + random.nextInteger(4));
  const ENTRY = ['id', 'file', 'name', 'updatedAt'];
  const schemas = ids.map((id, i) => {
    // `updatedAt` of an entry is written among the unknown keys
    const date = fault === 'shape' && i === 0 ? same('1e400') : string(AT);
    const unknown = foreignKeys(kit, 2, { own: ENTRY });

    if (i === 0 || random.nextInteger(2) === 0) {
      unknown.push(['updatedAt', date]);
    }

    const own = fault === 'reference' && i === 1 ? ids[0]! : id;

    return object(kit, 2, {
      known: [
        ['id', string(own)],
        ['file', string(`schemas/${i}.json`)],
        ['name', string('1e400')],
      ],
      unknown,
    });
  });
  const ROOT = ['formatVersion', 'id', 'name', 'createdAt', 'updatedAt', 'schemas'];
  const file = object(kit, 0, {
    known: [
      ['formatVersion', version(kit, fault)],
      ['id', string('p')],
      ['name', string('P')],
      ['createdAt', string(AT)],
      ['updatedAt', string(AT)],
      ['schemas', list(kit, 1, schemas)],
    ],
    unknown: foreignKeys(kit, 0, { own: ROOT }),
  });

  return withFault(kit, file, {
    fault,
    warnings: [],
    said: {
      shape: 'invalid_shape schemas[0].updatedAt',
      reference: 'duplicate_id schemas[1].id',
    },
  });
}

/** The BOM and the faults that are put into the finished text. */
interface Faulting {
  fault: Fault;
  warnings: string[];
  said: { shape: string; reference: string };
}

function withFault({ random }: Kit, file: Spelled, { fault, warnings, said }: Faulting): Sample {
  const bom = random.pick(['', '', '\uFEFF']);
  const text = bom + random.pick(['', '\n', '\r\n']) + file.text;
  const open = `${text.slice(0, -1)},`;
  const canonical = `${file.canonical}\n`;

  if (fault === 'syntax') {
    const line = open.split('\n').length + 1;

    return { text: `${open}\n"last":-1e400x\n}`, canonical, outcome: [`invalid_json ${line}`] };
  }

  if (fault === 'key') {
    const own = `"last":{"k":[1e400,{"a":-0,${MARK_KEY}:"5"}]}}`;

    return { text: `${open}${own}`, canonical, outcome: ['reserved_key last.k[1]'] };
  }

  if (fault === 'newer') {
    return { text, canonical, outcome: ['newer_version formatVersion'] };
  }

  if (fault === 'shape' || fault === 'reference') {
    return { text, canonical, outcome: [said[fault]] };
  }

  return { text: text + random.pick(['', '\n']), canonical, outcome: warnings.sort() };
}

const FILES = Number(process.env['SSD844_FILES'] ?? 5000);
const SEED = Number(process.env['SSD844_SEED'] ?? 844);
const FAULTS: Fault[] = ['syntax', 'key', 'newer', 'shape', 'reference'];

/** `count` files of one kind; every third one is broken. */
function* samples(
  build: (kit: Kit, fault: Fault) => Sample,
  canBeDangerous: boolean,
  count = FILES,
): Generator<Sample & { fault: Fault; dangerous: number }> {
  const random = createRandom(SEED + (canBeDangerous ? 0 : 1));

  for (let i = 0; i < count; i++) {
    const kit: Kit = {
      random,
      dangerous: 0,
      foreign: () => {
        let text = randomNumber(random);

        while (!canBeDangerous && isDangerous(text)) {
          text = randomNumber(random);
        }

        if (isDangerous(text)) {
          kit.dangerous++;
        }

        return { text, canonical: isDangerous(text) ? text : plain(text) };
      },
    };
    const fault = i % 3 === 2 ? random.pick(FAULTS) : null;
    const sample = build(kit, fault);

    yield { ...sample, fault, dangerous: kit.dangerous };
  }
}

const schemaKind = {
  parse: (text: string) => parseSchemaFile(text),
  write: (data: never) => serializeSchema(data),
};
const projectKind = {
  parse: (text: string) => parseProjectFile(text),
  write: (data: never) => serializeProject(data),
};

describe('S-18: random files against the reference of the test', () => {
  it.each([
    [
      'a schema file with dangerous numbers',
      { build: schemaSample, canBeDangerous: true, kind: schemaKind },
    ],
    [
      'a schema file without them',
      { build: schemaSample, canBeDangerous: false, kind: schemaKind },
    ],
    [
      'project.json with dangerous numbers',
      { build: projectSample, canBeDangerous: true, kind: projectKind },
    ],
    [
      'project.json without them',
      { build: projectSample, canBeDangerous: false, kind: projectKind },
    ],
  ] as const)(
    '%s',
    (_name, { build, canBeDangerous, kind }) => {
      const { parse, write } = kind;
      const seen = { opened: 0, refused: 0, dangerous: 0 };

      for (const sample of samples(build, canBeDangerous)) {
        const result = parse(sample.text);

        expect(outcome(result).sort(), sample.text).toEqual(sample.outcome);
        expect(result.ok, sample.text).toBe(sample.fault === null);

        if (!result.ok) {
          seen.refused++;
          continue;
        }

        seen.opened++;

        if (sample.dangerous > 0) {
          seen.dangerous++;
        }

        const written = write(result.data as never);

        if (written !== sample.canonical) {
          expect(written, sample.text).toBe(sample.canonical);
        }

        const again = parse(written);

        if (!again.ok || write(again.data as never) !== written) {
          expect.unreachable(`the second round differs: ${sample.text}`);
        }
      }

      // controls: the sample has enough files of each kind
      expect(seen.opened).toBeGreaterThan(FILES * 0.6);
      expect(seen.refused).toBeGreaterThan(FILES * 0.3);

      if (canBeDangerous) {
        expect(seen.dangerous).toBeGreaterThan(FILES * 0.4);
      } else {
        expect(seen.dangerous).toBe(0);
      }
    },
    300_000,
  );
});
