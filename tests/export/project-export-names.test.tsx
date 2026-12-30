// The names of a whole-project export and the text of a failure. Expected names, links and window texts are written by
// hand.
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExportFormat, SheetRenderer } from '@/common/types/features/export/export-files';
import type { ProjectFile } from '@/common/types/model/schema/project-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ExportDialog } from '@/features/export';
import { runExport } from '@/features/export/export-files';
import { initI18n } from '@/i18n';
import { emptyContractsFile } from '@/model/contracts';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { FIRST_DAY_SHORT } from '@/storage/testing/clock';
import { listedExportFiles } from '@/features/export/test-support';

const fault = vi.hoisted(() => ({ text: '', chunk: false }));

vi.mock('@/export/markdown', async (original) => {
  const actual = await original<typeof import('@/export/markdown')>();

  return {
    ...actual,
    exportSchemaMarkdown: (...args: Parameters<typeof actual.exportSchemaMarkdown>) => {
      if (args[0].name === fault.text) {
        throw new Error('boom');
      }

      return actual.exportSchemaMarkdown(...args);
    },
  };
});

vi.mock('@/i18n', async (original) => {
  const actual = await original<typeof import('@/i18n')>();

  return {
    ...actual,
    ensureContractsNamespace: () =>
      fault.chunk ? Promise.reject(new Error('chunk')) : actual.ensureContractsNamespace(),
  };
});

const LABELS = { nodes: 'Nodes', edges: 'Edges', notes: 'Notes', schemas: 'Schemas', fields: {} };

/** A picture that says which schema it was drawn from. */
const renderer: SheetRenderer = {
  png: async (job) => new TextEncoder().encode(`png:${job.schema.nodes[0]!.name}`),
  svg: async (job) => `svg:${job.schema.nodes[0]!.name}`,
};

const temps: string[] = [];

beforeEach(() => {
  fault.text = '';
  fault.chunk = false;
});

afterEach(async () => {
  cleanup();

  for (const dir of temps.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

interface Spec {
  file: string;
  node: string;
  name?: string;
}

async function createWorld(specs: Spec[], { isOnDisk = false } = {}) {
  const storage: StorageAdapter = isOnDisk ? new NodeFsAdapter() : new MemoryStorage();
  let root = '';

  if (isOnDisk) {
    root = await mkdtemp(`${tmpdir()}/ssd809-`);
    temps.push(root);
  }

  const dir = `${root}/p`;
  const manifest: ProjectFile = {
    formatVersion: 1,
    id: 'prj',
    name: 'P',
    createdAt: FIRST_DAY_SHORT,
    updatedAt: FIRST_DAY_SHORT,
    schemas: specs.map((spec, i) => ({
      id: `sch_${i}`,
      file: spec.file,
      name: spec.name ?? `S${i}`,
      updatedAt: FIRST_DAY_SHORT,
    })),
  };
  const schemas: SchemaFile[] = specs.map((spec, i) => ({
    ...blankSchema({ nodes: [{ id: 'n', type: 'service', name: spec.node }] }),
    id: `sch_${i}`,
    name: spec.name ?? `S${i}`,
  }));

  for (const [i, spec] of specs.entries()) {
    const path = `${dir}/${spec.file}`;

    await storage.mkdir(path.slice(0, path.lastIndexOf('/')));
    await storage.writeText(path, JSON.stringify(schemas[i]));
  }

  const out = `${root}/out`;
  const run = (
    format: ExportFormat,
    open = 0,
    scope: 'wholeProject' | 'currentDiagram' = 'wholeProject',
  ) =>
    runExport({
      storage,
      project: { dir, manifest },
      schema: schemas[open]!,
      scope,
      format,
      folder: out,
      labels: LABELS,
      renderer,
    });
  const names = (written: string[]) => written.map((path) => path.slice(out.length + 1));

  return { storage, schemas, manifest, out, run, names };
}

type World = Awaited<ReturnType<typeof createWorld>>;

interface Written {
  format: ExportFormat;
  names: string[];
  specs: Spec[];
}

/** Each file holds its own schema; in Markdown the i-th link of the index leads to the i-th schema's file. */
async function expectOwnContents(world: World, { format, names, specs }: Written) {
  const own = format === 'markdown' ? names.slice(0, -1) : names;

  expect(own).toHaveLength(specs.length);

  for (const [i, name] of own.entries()) {
    const bytes =
      format === 'png'
        ? new TextDecoder().decode(
            await (world.storage as MemoryStorage).readBytes(`${world.out}/${name}`),
          )
        : await world.storage.readText(`${world.out}/${name}`);

    expect(bytes).toContain(specs[i]!.node);

    for (const [otherIndex, other] of specs.entries()) {
      if (otherIndex !== i) {
        expect(bytes).not.toContain(other.node);
      }
    }
  }

  if (format !== 'markdown') {
    return;
  }

  const index = await world.storage.readText(`${world.out}/index.md`);
  const links = [...index.matchAll(/^- \[.*\]\((.*)\)$/gm)].map((match) =>
    decodeURIComponent(match[1]!),
  );

  expect(links).toEqual(own);
}

/** One schema per file, its node named after its position. */
function plain(files: string[]): Spec[] {
  return files.map((file, i) => ({ file, node: `node-${i}-end` }));
}

const CLASHES: [string[], ExportFormat, string[]][] = [
  [
    ['schemas/a/orders.json', 'schemas/b/orders.json'],
    'markdown',
    ['orders.md', 'orders-2.md', 'index.md'],
  ],
  [
    ['schemas/a/orders.json', 'schemas/b/orders.json', 'schemas/c/orders.json'],
    'svg',
    ['orders.svg', 'orders-2.svg', 'orders-3.svg'],
  ],
  [['schemas/a/Orders.json', 'schemas/b/orders.json'], 'png', ['Orders.png', 'orders-2.png']],
  [
    ['schemas/a/Index.json', 'schemas/b/index.json'],
    'markdown',
    ['Index-2.md', 'index-3.md', 'index.md'],
  ],
  [
    ['schemas/orders.json', 'schemas/orders.txt'],
    'markdown',
    ['orders.md', 'orders-2.md', 'index.md'],
  ],
  // Both orders
  [
    ['schemas/index.json', 'schemas/index-2.json'],
    'markdown',
    ['index-3.md', 'index-2.md', 'index.md'],
  ],
  [
    ['schemas/index-2.json', 'schemas/index.json'],
    'markdown',
    ['index-2.md', 'index-3.md', 'index.md'],
  ],
  [['schemas/index.json', 'schemas/orders.json'], 'png', ['index.png', 'orders.png']],
  [['schemas/index.json', 'schemas/orders.json'], 'svg', ['index.svg', 'orders.svg']],
  // Identical names in pictures: the second does not overwrite the first
  [['schemas/a/x.json', 'schemas/b/x.json'], 'png', ['x.png', 'x-2.png']],
  [['schemas/a/x.json', 'schemas/b/x.json'], 'svg', ['x.svg', 'x-2.svg']],
  // `index`, `index-2`, `index-3` mixed
  [
    [
      'schemas/index-3.json',
      'schemas/a/index.json',
      'schemas/index-2.json',
      'schemas/b/index.json',
    ],
    'markdown',
    ['index-3.md', 'index-4.md', 'index-2.md', 'index-5.md', 'index.md'],
  ],
  // A file without .json, clashing with one that has it
  [['schemas/plain', 'schemas/a/plain.json'], 'markdown', ['plain.md', 'plain-2.md', 'index.md']],
  [
    ['schemas/con.json', 'schemas/constructor.json', 'schemas/__proto__.json'],
    'markdown',
    ['con.md', 'constructor.md', '__proto__.md', 'index.md'],
  ],
];

describe('S-2, S-3, S-4: names that collide in one export', () => {
  it.each(CLASHES)(
    '%j as %s is written as %j, whichever schema is open',
    async (files, format, names) => {
      const specs = plain(files);

      for (let open = 0; open < files.length; open += 1) {
        const world = await createWorld(specs);

        expect(world.names(await world.run(format, open))).toEqual(names);
        await expectOwnContents(world, { format, names, specs });
      }
    },
  );

  it('200 schemas of one name in different folders: 201 different files', async () => {
    const specs = plain(Array.from({ length: 200 }, (_, i) => `schemas/f${i}/a.json`));
    const world = await createWorld(specs);
    const start = performance.now();
    const names = world.names(await world.run('markdown'));

    process.stdout.write(`200 same names: ${(performance.now() - start).toFixed(1)} ms\n`);
    expect(names).toEqual([
      'a.md',
      ...Array.from({ length: 199 }, (_, i) => `a-${i + 2}.md`),
      'index.md',
    ]);
    await expectOwnContents(world, { format: 'markdown', names, specs });
  });

  it('a name with a space and brackets is encoded in the link of the index', async () => {
    const specs = plain(['schemas/a/my (new).json', 'schemas/b/my (new).json']);
    const world = await createWorld(specs);

    expect(world.names(await world.run('markdown'))).toEqual([
      'my (new).md',
      'my (new)-2.md',
      'index.md',
    ]);
    const index = await world.storage.readText(`${world.out}/index.md`);

    expect(index).toContain('](my%20%28new%29.md)');
    expect(index).toContain('](my%20%28new%29-2.md)');
  });
});

describe('S-5: one schema exported alone has the name the project export gives it (SSD-842)', () => {
  it.each([
    ['markdown', 'index-2.md'],
    ['png', 'index.png'],
    ['svg', 'index.svg'],
  ] as const)('index.json of two, %s: %s', async (format, name) => {
    const world = await createWorld(plain(['schemas/index.json', 'schemas/orders.json']));

    expect(world.names(await world.run(format, 0, 'currentDiagram'))).toEqual([name]);
  });

  it('a clashing second schema exported alone takes the suffixed name', async () => {
    const world = await createWorld(plain(['schemas/a/x.json', 'schemas/b/x.json']));

    expect(world.names(await world.run('markdown', 1, 'currentDiagram'))).toEqual(['x-2.md']);
  });
});

describe('on the disk of this machine (S-6, S-12)', () => {
  const NFC = 'café'.normalize('NFC');
  const NFD = 'café'.normalize('NFD');
  const rows: [string, string, string[]][] = [
    [`schemas/a/${NFC}.json`, `schemas/b/${NFD}.json`, [`${NFC}.md`, `${NFD}-2.md`, 'index.md']],
    ['schemas/a/straße.json', 'schemas/b/STRASSE.json', ['straße.md', 'STRASSE-2.md', 'index.md']],
    ['schemas/a/Index.json', 'schemas/b/index.json', ['Index-2.md', 'index-3.md', 'index.md']],
  ];

  it.each(rows)(
    '%s + %s: as many files on the disk as paths returned',
    async (left, right, names) => {
      const specs = plain([left, right]);
      const world = await createWorld(specs, { isOnDisk: true });

      expect(world.names(await world.run('markdown'))).toEqual(names);
      expect(await readdir(world.out)).toHaveLength(names.length);
      await expectOwnContents(world, { format: 'markdown', names, specs });
    },
  );

  /** What the disk of the temporary folder keeps apart, asked of the disk itself with names of its own. */
  async function keptApart(): Promise<string[]> {
    const pairs = [
      ['case', 'Probe', 'probe'],
      ['Unicode forms', 'ñ'.normalize('NFC'), 'ñ'.normalize('NFD')],
      ['ß and SS', 'maß', 'MASS'],
    ] as const;
    const apart: string[] = [];

    for (const [what, first, second] of pairs) {
      const dir = await mkdtemp(`${tmpdir()}/ssd809-`);

      temps.push(dir);
      await writeFile(`${dir}/${first}`, '');
      await writeFile(`${dir}/${second}`, '');

      const entries = await readdir(dir);

      if (entries.length !== 1) {
        apart.push(what);
      }
    }

    return apart;
  }

  it('the control: this disk does join the names of the rows into one file', async (context) => {
    const apart = await keptApart();

    context.skip(apart.length > 0, `this disk keeps apart: ${apart.join(', ')}`);
    const dir = await mkdtemp(`${tmpdir()}/ssd809-`);

    temps.push(dir);

    for (const name of [NFC, NFD, 'straße', 'STRASSE', 'Index', 'index']) {
      await writeFile(`${dir}/${name}.md`, name);
    }

    expect(await readdir(dir)).toHaveLength(3);
  });

  it('S-6: a second export into the same folder makes no new names and leaves a foreign file', async () => {
    const world = await createWorld(
      [
        { file: 'schemas/index.json', node: 'Portal' },
        { file: 'schemas/orders.json', node: 'Billing' },
      ],
      { isOnDisk: true },
    );

    await world.run('markdown');
    await writeFile(`${world.out}/notes.md`, 'mine');
    world.schemas[0]!.nodes[0]!.name = 'Gateway';
    expect(world.names(await world.run('markdown'))).toEqual([
      'index-2.md',
      'orders.md',
      'index.md',
    ]);
    expect((await readdir(world.out)).sort()).toEqual([
      'index-2.md',
      'index.md',
      'notes.md',
      'orders.md',
    ]);
    expect(await readFile(`${world.out}/index-2.md`, 'utf8')).toContain('Gateway');
    expect(await readFile(`${world.out}/notes.md`, 'utf8')).toBe('mine');
  });
});

interface Made {
  storage: MemoryStorage;
  dir: string;
  user: ReturnType<typeof userEvent.setup>;
}

interface ContractsOfSchema {
  project: Project;
  schema: SchemaFile;
  isReadable: boolean;
}

async function writeContracts(
  storage: MemoryStorage,
  { project, schema, isReadable }: ContractsOfSchema,
) {
  const entry = project.manifest.schemas.find((listed) => listed.id === schema.id);

  if (entry === undefined) {
    throw new Error('the schema is not listed');
  }

  const doc = {
    ...emptyContractsFile(schema.id),
    edges: { e: [{ id: 'c', form: 'generic', operation: 'op' }] },
  };
  const text = isReadable ? JSON.stringify(doc) : '{';

  await storage.writeText(`${project.dir}/${contractsFileOf(entry.file)}`, text);
}

/** A project made the way the app makes one, the window of the export opened on its first schema. */
async function windowOn(
  titles: string[],
  options: { renderer?: SheetRenderer; contracts?: 'ok' | 'broken' } = {},
): Promise<Made> {
  await initI18n('ru');
  const storage = new MemoryStorage();
  const created = await createProject(storage, { root: '/projects', name: 'Chat' });

  if (!created.ok) {
    throw new Error('createProject');
  }

  let project: Project = created.value;
  const schemas: SchemaFile[] = [];

  for (const [i, title] of titles.entries()) {
    const added = await createSchema({ adapter: storage, project }, title);

    if (!added.ok) {
      throw new Error('createSchema');
    }

    project = added.value.project;
    const hasContracts = i === 1 && options.contracts !== undefined;
    const schema: SchemaFile = {
      ...added.value.schema,
      nodes: [
        { id: 'n', type: 'service', name: `${title} node` },
        { id: 'm', type: 'service', name: 'Peer' },
      ],
      edges: hasContracts
        ? [{ id: 'e', type: 'custom', from: { node: 'n' }, to: { node: 'm' } }]
        : [],
      layout: { nodes: { n: { x: 0, y: 0 }, m: { x: 300, y: 0 } }, edges: {} },
    };
    const saved = await saveSchema({ adapter: storage, project }, schema);

    if (!saved.ok) {
      throw new Error('saveSchema');
    }

    project = saved.value;
    schemas.push(schema);

    if (hasContracts) {
      const isReadable = options.contracts === 'ok';

      await writeContracts(storage, { project, schema, isReadable });
    }
  }

  const value = fakeAppContext({
    storage,
    platform: { kind: 'web', pickDirectory: async () => null, defaultProjectsRoot: '/projects' },
  });

  render(
    createElement(
      AppContextProvider,
      { value },
      createElement(ExportDialog, {
        open: true,
        onClose: () => undefined,
        project,
        schema: schemas[0]!,
        renderer: options.renderer ?? renderer,
      }),
    ),
  );
  const user = userEvent.setup();

  await user.click(screen.getByRole('radio', { name: 'Весь проект' }));

  return { storage, dir: `${project.dir}/export`, user };
}

async function errorText() {
  return (await screen.findByTestId('export-error')).textContent;
}

function runButton() {
  return screen.getByTestId('export-run') as HTMLButtonElement;
}

describe('the export window', () => {
  it('S-1: three different paths, the spec of Index is kept', async () => {
    const { storage, dir, user } = await windowOn(['Index', 'Orders']);

    await user.click(runButton());
    await screen.findByTestId('export-success');
    // The window lists the names of the files, not full paths
    expect(listedExportFiles()).toEqual(['index-2.md', 'orders.md', 'index.md']);
    expect((await storage.list(dir)).map((entry) => entry.name).sort()).toEqual([
      'index-2.md',
      'index.md',
      'orders.md',
    ]);
    expect(await storage.readText(`${dir}/index-2.md`)).toContain('Index node');
    expect(await storage.readText(`${dir}/orders.md`)).toContain('Orders node');
    const index = await storage.readText(`${dir}/index.md`);

    expect(index).toContain('- [Index](index-2.md)');
    expect(index).toContain('- [Orders](orders.md)');
  });

  it.each([
    ['Orders', 'orders.md'],
    ['Index', 'index-2.md'],
  ])(
    'S-9: the text of %s fails: the window names %s, a second press writes all',
    async (second, file) => {
      const { storage, dir, user } = await windowOn(['Overview', second, 'Billing']);

      fault.text = second;
      await user.click(runButton());
      expect(await errorText()).toBe(`Не удалось выполнить экспорт. ${dir}/${file}`);
      expect(await storage.exists(dir)).toBe(false);
      expect(screen.getByTestId('export-dialog')).toBeTruthy();
      expect(runButton().disabled).toBe(false);
      fault.text = '';
      await user.click(runButton());
      await screen.findByTestId('export-success');
      expect(screen.queryByTestId('export-error')).toBeNull();
      expect((await storage.list(dir)).map((entry) => entry.name).sort()).toEqual(
        ['overview.md', file, 'billing.md', 'index.md'].sort(),
      );
    },
  );

  it.each(['png', 'svg'] as const)('S-10: the drawing of Orders fails in %s', async (format) => {
    const failing = async (job: { schema: SchemaFile }) => {
      if (job.schema.name === 'Orders') {
        throw new Error('boom');
      }

      return new Uint8Array([1]);
    };

    const { storage, dir, user } = await windowOn(['Overview', 'Orders', 'Billing'], {
      renderer: {
        png: failing,
        svg: async (job) => String(await failing(job)),
      },
    });

    await user.click(screen.getByTestId(`export-format-${format}`));
    await user.click(runButton());
    expect(await errorText()).toBe(`Не удалось выполнить экспорт. ${dir}/orders.${format}`);
    expect(await storage.exists(dir)).toBe(false);
  });

  it('S-11: the part for the contracts does not load: its own words, no file', async () => {
    const { storage, dir, user } = await windowOn(['Overview', 'Orders'], { contracts: 'ok' });

    fault.chunk = true;
    await user.click(runButton());
    expect(await errorText()).toBe(
      'Не удалось выполнить экспорт. Не загрузилась часть приложения, нужная для записи контрактов. Файлы не записаны. Попробуйте ещё раз; если не получится, закройте приложение и откройте его снова.',
    );
    expect(await storage.exists(dir)).toBe(false);
  });

  it('S-11: the contracts file cannot be read: the schema and the path, no file', async () => {
    const { storage, dir, user } = await windowOn(['Overview', 'Orders'], { contracts: 'broken' });

    await user.click(runButton());
    const text = await errorText();

    expect(text).toContain('Контракты схемы «Orders»');
    expect(text).toContain('/projects/chat/schemas/orders.contracts.json');
    expect(await storage.exists(dir)).toBe(false);
  });
});
