// SSD-842 (FR-1..FR-3, NFR-1; S-1..S-9): one schema is exported under the name the project export gives it.
// Every expected name is copied by hand from the ticket's scenarios.
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExportFormat, SheetRenderer } from '@/common/types/features/export/export-files';
import type { ProjectFile } from '@/common/types/model/schema/project-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ExportDialog } from '@/features/export';
import { runExport } from '@/features/export/export-files';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';

const fault = vi.hoisted(() => ({ text: '' }));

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

const DATE = '2026-01-01T00:00:00Z';
const LABELS = { nodes: 'Nodes', edges: 'Edges', notes: 'Notes', schemas: 'Schemas', fields: {} };

/** A picture that says which schema it was drawn from. */
const renderer: SheetRenderer = {
  png: async (job) => new TextEncoder().encode(`png:${job.schema.nodes[0]!.name}`),
  svg: async (job) => `svg:${job.schema.nodes[0]!.name}`,
};

const temps: string[] = [];

beforeEach(() => {
  fault.text = '';
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();

  for (const dir of temps.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

function schemaOf(id: string, node: string): SchemaFile {
  return {
    ...blankSchema({ nodes: [{ id: 'n', type: 'service', name: node }] }),
    id,
    name: node,
  };
}

/** `files` are short names of the scenarios (`a/orders`); the i-th schema has the id `ent_<i>`, its node `node-<i>-end`. */
async function createWorld(files: string[], disk = false) {
  const storage: StorageAdapter = disk ? new NodeFsAdapter() : new MemoryStorage();
  let root = '';

  if (disk) {
    root = await mkdtemp(`${tmpdir()}/ssd842-`);
    temps.push(root);
  }

  const dir = `${root}/p`;
  const out = `${root}/out`;
  const manifest: ProjectFile = {
    formatVersion: 1,
    id: 'prj',
    name: 'P',
    createdAt: DATE,
    updatedAt: DATE,
    schemas: [],
  };
  const schemas: SchemaFile[] = [];
  const add = async (file: string) => {
    const i = schemas.length;
    const schema = schemaOf(`ent_${i}`, `node-${i}-end`);
    const path = `${dir}/schemas/${file}.json`;

    await storage.mkdir(path.slice(0, path.lastIndexOf('/')));
    await storage.writeText(path, JSON.stringify(schema));
    schemas.push(schema);
    manifest.schemas.push({
      id: schema.id,
      file: `schemas/${file}.json`,
      name: schema.name,
      updatedAt: DATE,
    });
  };

  for (const file of files) {
    await add(file);
  }

  const run = async (
    format: ExportFormat,
    schema: SchemaFile,
    scope: 'wholeProject' | 'currentDiagram' = 'currentDiagram',
    store: StorageAdapter = storage,
  ) => {
    const written = await runExport({
      storage: store,
      project: { dir, manifest },
      schema,
      scope,
      format,
      folder: out,
      labels: LABELS,
      renderer,
    });

    return written.map((path) => path.slice(out.length + 1));
  };

  const read = async (name: string) =>
    name.endsWith('.png')
      ? new TextDecoder().decode(await storage.readBytes(`${out}/${name}`))
      : storage.readText(`${out}/${name}`);
  const folder = async () => {
    const files_: Record<string, string> = {};

    for (const entry of await storage.list(out)) {
      files_[entry.name] = await read(entry.name);
    }

    return files_;
  };

  /** The i-th schema of the list, by the short name of its file. */
  const open = (file: string) => schemas[files.indexOf(file)]!;

  return { storage, dir, out, manifest, schemas, add, run, read, folder, open };
}

const FORMAT = { Markdown: 'markdown', PNG: 'png', SVG: 'svg' } as const;

type Fmt = keyof typeof FORMAT;

function list(text: string) {
  return text === '' ? [] : text.split(', ');
}

describe('S-1: one schema gets the name it has in the export of the project', () => {
  it.each<[string, string, Fmt, string]>([
    ['index, orders, a/orders', 'index', 'Markdown', 'index-2.md'],
    ['index, orders, a/orders', 'orders', 'Markdown', 'orders.md'],
    ['index, orders, a/orders', 'a/orders', 'Markdown', 'orders-2.md'],
    ['index, orders, a/orders', 'index', 'PNG', 'index.png'],
    ['index, orders, a/orders', 'a/orders', 'PNG', 'orders-2.png'],
    ['index, orders, a/orders', 'a/orders', 'SVG', 'orders-2.svg'],
    ['index, index-2', 'index', 'Markdown', 'index-3.md'],
    ['a/x, b/x, x-2', 'b/x', 'Markdown', 'x-3.md'],
  ])('%s; open %s, %s: %s', async (files, opened, format, name) => {
    const world = await createWorld(list(files));
    const schema = world.open(opened);

    expect(await world.run(FORMAT[format], schema)).toEqual([name]);
    expect(await world.read(name)).toContain(schema.nodes[0]!.name);
    const whole = await world.run(FORMAT[format], schema, 'wholeProject');

    expect(whole[list(files).indexOf(opened)]).toBe(name);
  });
});

describe('S-2: one schema after the project changes one file', () => {
  it.each<[Fmt, string, string]>([
    ['Markdown', 'index', 'index-2.md'],
    ['Markdown', 'orders', 'orders.md'],
    ['Markdown', 'a/orders', 'orders-2.md'],
    ['PNG', 'index', 'index.png'],
    ['PNG', 'a/orders', 'orders-2.png'],
    ['SVG', 'a/orders', 'orders-2.svg'],
  ])('%s, open %s: only %s', async (format, opened, file) => {
    const world = await createWorld(['index', 'orders', 'a/orders']);
    const schema = world.open(opened);

    await world.run(FORMAT[format], schema, 'wholeProject');
    const before = await world.folder();

    schema.nodes[0]!.name = 'Gateway';
    await world.run(FORMAT[format], schema);
    const after = await world.folder();

    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    expect(Object.keys(after).filter((key) => after[key] !== before[key])).toEqual([file]);
    expect(after[file]).toContain('Gateway');
  });
});

const NFC = 'café'.normalize('NFC');
const NFD = 'café'.normalize('NFD');

describe('S-3: names that are one file for the disk', () => {
  it.each([
    ['a/Index', 'b/INDEX', 'INDEX-3.md'],
    [`a/${NFC}`, `b/${NFD}`, `${NFD}-2.md`],
    ['a/straße', 'b/STRASSE', 'STRASSE-2.md'],
  ])('%s, %s: the second alone is %s', async (first, second, name) => {
    const world = await createWorld([first, second], true);
    const schema = world.open(second);
    const whole = await world.run('markdown', schema, 'wholeProject');
    const before = await world.folder();

    schema.nodes[0]!.name = 'Gateway';
    expect(await world.run('markdown', schema)).toEqual([name]);
    const after = await world.folder();

    expect(await readdir(world.out)).toHaveLength(whole.length);
    expect(after[name]).toContain('Gateway');
    expect(after[whole[0]!]).toBe(before[whole[0]!]);
    expect(after['index.md']).toBe(before['index.md']);
  });

  it('the control: this disk does join such names into one file', async (context) => {
    const apart: string[] = [];

    for (const [what, first, second] of [
      ['case', 'Probe', 'probe'],
      ['Unicode forms', 'ñ'.normalize('NFC'), 'ñ'.normalize('NFD')],
      ['ß and SS', 'maß', 'MASS'],
    ] as const) {
      const dir = await mkdtemp(`${tmpdir()}/ssd842-`);

      temps.push(dir);
      await writeFile(`${dir}/${first}`, '');
      await writeFile(`${dir}/${second}`, '');

      if ((await readdir(dir)).length !== 1) {
        apart.push(what);
      }
    }

    context.skip(apart.length > 0, `this disk keeps apart: ${apart.join(', ')}`);
    const dir = await mkdtemp(`${tmpdir()}/ssd842-`);

    temps.push(dir);

    for (const name of [NFC, NFD, 'straße', 'STRASSE', 'INDEX', 'Index']) {
      await writeFile(`${dir}/${name}.md`, name);
    }

    expect(await readdir(dir)).toHaveLength(3);
  });
});

// ---- the export window (S-4, S-5) ----

async function windowOn(picked: string | null = null) {
  await initI18n('ru');
  const storage = new MemoryStorage();
  const created = await createProject(storage, { root: '/projects', name: 'Chat' });

  if (!created.ok) {
    throw new Error('createProject');
  }

  let project: Project = created.value;
  const schemas: SchemaFile[] = [];

  for (const title of ['Index', 'Orders']) {
    const added = await createSchema({ adapter: storage, project }, title);

    if (!added.ok) {
      throw new Error('createSchema');
    }

    project = added.value.project;
    const schema: SchemaFile = {
      ...added.value.schema,
      nodes: [{ id: 'n', type: 'service', name: `${title} node` }],
      layout: { nodes: { n: { x: 0, y: 0 } }, edges: {} },
    };
    const saved = await saveSchema({ adapter: storage, project }, schema);

    if (!saved.ok) {
      throw new Error('saveSchema');
    }

    project = saved.value;
    schemas.push(schema);
  }

  const value = fakeAppContext({
    storage,
    platform: {
      kind: 'web',
      pickDirectory: async () => picked,
      defaultProjectsRoot: '/projects',
    },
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
        renderer,
      }),
    ),
  );

  return { storage, dir: `${project.dir}/export`, user: userEvent.setup() };
}

function listed() {
  return screen.getAllByTestId('export-result-file').map((element) => element.textContent);
}

async function contents(storage: MemoryStorage, dir: string) {
  const files: Record<string, string> = {};

  for (const entry of await storage.list(dir)) {
    files[entry.name] = await storage.readText(`${dir}/${entry.name}`);
  }

  return files;
}

describe('S-4: a failed export of one schema names its new name and harms nothing', () => {
  it.each(['the text fails to build', 'the storage refuses the write'])('%s', async (failure) => {
    const { storage, dir, user } = await windowOn();

    await user.click(screen.getByRole('radio', { name: 'Весь проект' }));
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-success');
    const before = await contents(storage, dir);

    expect(Object.keys(before).sort()).toEqual(['index-2.md', 'index.md', 'orders.md']);
    await user.click(screen.getByRole('radio', { name: 'Текущая схема' }));
    const refused: string[] = [];

    if (failure === 'the text fails to build') {
      fault.text = 'Index';
    } else {
      vi.spyOn(storage, 'writeText').mockImplementation(async (path) => {
        refused.push(path);

        throw new Error('no space');
      });
    }

    await user.click(screen.getByTestId('export-run'));
    const message = (await screen.findByTestId('export-error')).textContent!;

    expect(message).toContain(`${dir}/index-2.md`);
    expect(message).not.toContain(`${dir}/index.md`);
    expect(refused).toEqual(failure === 'the text fails to build' ? [] : [`${dir}/index-2.md`]);
    expect(await contents(storage, dir)).toEqual(before);
  });
});

describe('S-5: the window names the written file, a foreign index.md is kept', () => {
  it('a chosen folder, the project never exported', async () => {
    const { storage, user } = await windowOn('/docs');

    await storage.mkdir('/docs');
    await storage.writeText('/docs/index.md', 'foreign');
    await user.click(screen.getByTestId('export-choose-folder'));
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-success');
    expect(listed()).toEqual(['index-2.md']);
    const files = await contents(storage, '/docs');

    expect(Object.keys(files).sort()).toEqual(['index-2.md', 'index.md']);
    expect(files['index-2.md']).toContain('Index node');
    expect(files['index.md']).toBe('foreign');
  });
});

/** A schema the session list does not have. */
function outside(id: string) {
  return schemaOf(id, 'outside-end');
}

describe('S-6: a name that collides with nothing stays', () => {
  it.each<[string, string, Fmt, string]>([
    ['overview, chat.v2', 'chat.v2', 'Markdown', 'chat.v2.md'],
    ['overview, chat.v2', 'chat.v2', 'PNG', 'chat.v2.png'],
    ['index-2, orders', 'index-2', 'Markdown', 'index-2.md'],
    ['other', 'outside sch_1', 'PNG', 'sch_1.png'],
    ['', 'outside sch_1', 'Markdown', 'sch_1.md'],
  ])('[%s], %s, %s: %s', async (files, opened, format, name) => {
    const world = await createWorld(list(files));
    const schema = opened.startsWith('outside ') ? outside(opened.slice(8)) : world.open(opened);

    expect(await world.run(FORMAT[format], schema)).toEqual([name]);
    expect(await world.read(name)).toContain(schema.nodes[0]!.name);
  });
});

describe('S-7: the list changed between two exports', () => {
  it.each<[string, string, string, string]>([
    ['index, orders', 'index, orders, index-2', 'index', 'index-3.md'],
    ['a/x, b/x', 'b/x', 'b/x', 'x.md'],
    ['a/x, b/x', 'b/x, a/x', 'a/x', 'x-2.md'],
  ])('%s -> %s, open %s: %s', async (was, now, opened, name) => {
    const world = await createWorld(list(was));
    const schema = world.schemas[list(was).indexOf(opened)] ?? world.open(opened);

    await world.run('markdown', schema, 'wholeProject');
    const before = await world.folder();

    for (const file of list(now)) {
      if (!list(was).includes(file)) {
        await world.add(file);
      }
    }

    const entries = [...world.manifest.schemas];

    world.manifest.schemas = list(now).map((file) =>
      entries.find((entry) => entry.file === `schemas/${file}.json`)!,
    );
    schema.nodes[0]!.name = 'Gateway';
    expect(await world.run('markdown', schema)).toEqual([name]);
    const after = await world.folder();

    expect(after[name]).toContain('Gateway');

    for (const [file, bytes] of Object.entries(before)) {
      expect(Object.keys(after)).toContain(file);

      if (file !== name) {
        expect(after[file]).toBe(bytes);
      }
    }
  });
});

describe('S-8: the export of one schema reads no file of the project', () => {
  it.each<[string, Fmt, string]>([
    ['unreadable', 'Markdown', 'index-2.md'],
    ['unreadable', 'SVG', 'index.svg'],
    ['one file', 'Markdown', 'index-2.md'],
  ])('%s, %s: %s', async (hindrance, format, name) => {
    const world = await createWorld(['index', 'orders']);

    if (hindrance === 'one file') {
      world.manifest.schemas[1]!.file = 'schemas/index.json';
    }

    const reads: string[] = [];
    const counting = new Proxy(world.storage, {
      get(target, key) {
        const value = Reflect.get(target, key) as unknown;

        if (typeof value !== 'function') {
          return value;
        }

        return (...args: unknown[]) => {
          const path = String(args[0]);

          if (/^(read|exists|list|stat)/.test(String(key)) && path.startsWith(`${world.dir}/`)) {
            reads.push(path);

            if (hindrance === 'unreadable' && path.endsWith('/orders.json')) {
              return Promise.reject(new Error('unreadable'));
            }
          }

          return (value as (...args: unknown[]) => unknown).apply(target, args);
        };
      },
    });

    expect(
      await world.run(FORMAT[format], world.open('index'), 'currentDiagram', counting),
    ).toEqual([name]);
    expect(reads).toEqual([]);

    if (hindrance === 'unreadable') {
      await expect(
        world.run(FORMAT[format], world.open('index'), 'wholeProject', counting),
      ).rejects.toMatchObject({ kind: 'read' });
      expect(reads.length).toBeGreaterThan(0);
    }
  });
});

describe('S-9: a schema outside the list overwrites neither the index nor a foreign file', () => {
  it.each<[string, string, Fmt, string]>([
    ['orders', 'index', 'Markdown', 'index-2.md'],
    ['index, orders', 'index', 'Markdown', 'index-3.md'],
    ['index, orders', 'index', 'PNG', 'index-2.png'],
    ['orders', 'index', 'PNG', 'index.png'],
    ['index, orders', 'orders', 'Markdown', 'orders-2.md'],
    ['index, orders', 'orders', 'PNG', 'orders-2.png'],
    ['index', 'index-2', 'Markdown', 'index-2-2.md'],
    ['index', 'index-2', 'PNG', 'index-2.png'],
    ['index, orders', 'sch_1', 'Markdown', 'sch_1.md'],
    ['index, orders', 'sch_1', 'PNG', 'sch_1.png'],
  ])('[%s], id %s, %s: %s', async (files, id, format, name) => {
    const world = await createWorld(list(files));

    expect(world.manifest.schemas.map((entry) => entry.id)).not.toContain(id);
    await world.run(FORMAT[format], world.schemas[0]!, 'wholeProject');
    const before = await world.folder();

    expect(Object.keys(before)).not.toContain(name);
    expect(await world.run(FORMAT[format], outside(id))).toEqual([name]);
    const after = await world.folder();

    expect(Object.keys(after).sort()).toEqual([...Object.keys(before), name].sort());
    expect(after[name]).toContain('outside-end');

    for (const [file, bytes] of Object.entries(before)) {
      expect(after[file]).toBe(bytes);
    }
  });
});
