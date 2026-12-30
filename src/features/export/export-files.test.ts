import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '@/canvas/testing/fixtures';
import type { ExportFormat, SheetRenderer } from '@/common/types/features/export/export-files';
import type { ProjectFile } from '@/common/types/model/schema/project-file';
import type { SchemaEdge, SchemaFile } from '@/common/types/model/schema/schema';
import { exportSchemaMarkdown } from '@/export/markdown';
import { ensureContractsNamespace, initI18n, setLanguage } from '@/i18n';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { FIRST_DAY_SHORT } from '@/storage/testing/clock';
import { runExport } from './export-files';

const LABELS = { nodes: 'Nodes', edges: 'Edges', notes: 'Notes', schemas: 'Schemas', fields: {} };

const renderer: SheetRenderer = {
  png: async () => new Uint8Array([1]),
  svg: async () => '<svg/>',
};

function manifest(files: string[]): ProjectFile {
  return {
    formatVersion: 1,
    id: 'prj_1',
    name: 'P',
    createdAt: FIRST_DAY_SHORT,
    updatedAt: FIRST_DAY_SHORT,
    schemas: files.map((file, i) => ({
      id: `sch_${i}`,
      file,
      name: `S${i}`,
      updatedAt: FIRST_DAY_SHORT,
    })),
  };
}

/** Exports the sample schema (id `sch_1`) with a manifest of `files`; returns the paths written. */
async function namesFor(format: ExportFormat, files: string[], id = 'sch_1') {
  const storage = new MemoryStorage();
  const schema = sampleSchema();

  schema.id = id;
  const written = await runExport({
    storage,
    project: { dir: '/p', manifest: manifest(files) },
    schema,
    scope: 'currentDiagram',
    format,
    folder: '/out',
    labels: LABELS,
    renderer,
  });

  return written;
}

describe('the names of the exported files', () => {
  const files = ['schemas/overview.json', 'schemas/chat.v2.json'];

  it.each([
    ['markdown', '/out/chat.v2.md'],
    ['png', '/out/chat.v2.png'],
    ['svg', '/out/chat.v2.svg'],
  ] as const)(
    'a schema of the manifest: %s is %s, from the stem of its file',
    async (format, expected) => {
      expect(await namesFor(format, files)).toEqual([expected]);
    },
  );

  it('a schema outside the manifest is named after its id', async () => {
    expect(await namesFor('png', ['schemas/other.json'])).toEqual(['/out/sch_1.png']);
    expect(await namesFor('markdown', [])).toEqual(['/out/sch_1.md']);
  });

  it('a file without a folder or a backslash path gives the same stem', async () => {
    expect(await namesFor('svg', ['a.json', 'schemas\\win.json'])).toEqual(['/out/win.svg']);
  });

  it('every format of one schema shares the stem', async () => {
    const stems = await Promise.all(
      (['markdown', 'png', 'svg'] as const).map(async (format) => {
        const [path] = await namesFor(format, files);

        return path?.replace(/\.[^.]+$/, '');
      }),
    );

    expect(new Set(stems).size).toBe(1);
  });
});

describe('the name of one exported schema is the one the project export gives it (SSD-842)', () => {
  const three = ['schemas/index.json', 'schemas/orders.json', 'schemas/a/orders.json'];

  // `sch_<i>` is the i-th file of the list
  const SCHEMAS_OF_LIST = [
    [three, 0, 'markdown', 'index-2.md'],
    [three, 2, 'markdown', 'orders-2.md'],
    [three, 0, 'png', 'index.png'],
    [three, 2, 'svg', 'orders-2.svg'],
    [['schemas/index.json', 'schemas/index-2.json'], 0, 'markdown', 'index-3.md'],
    [['schemas/a/x.json', 'schemas/b/x.json', 'schemas/x-2.json'], 1, 'markdown', 'x-3.md'],
  ] as const;

  for (const [files, at, format, name] of SCHEMAS_OF_LIST) {
    it(`${JSON.stringify(files)}, schema ${at}, ${format}: ${name}`, async () => {
      expect(await namesFor(format, [...files], `sch_${at}`)).toEqual([`/out/${name}`]);
    });
  }

  const SCHEMAS_OUTSIDE_LIST = [
    [['schemas/orders.json'], 'index', 'markdown', 'index-2.md'],
    [['schemas/index.json', 'schemas/orders.json'], 'index', 'markdown', 'index-3.md'],
    [['schemas/index.json', 'schemas/orders.json'], 'index', 'png', 'index-2.png'],
    [['schemas/orders.json'], 'index', 'png', 'index.png'],
    [['schemas/index.json', 'schemas/orders.json'], 'orders', 'svg', 'orders-2.svg'],
    [['schemas/index.json'], 'index-2', 'markdown', 'index-2-2.md'],
    [['schemas/a/Orders.json'], 'orders', 'png', 'orders-2.png'],
  ] as const;

  for (const [files, id, format, name] of SCHEMAS_OUTSIDE_LIST) {
    it(`${JSON.stringify(files)}, a schema outside it with the id ${id}, ${format}: ${name}`, async () => {
      expect(await namesFor(format, [...files], id)).toEqual([`/out/${name}`]);
    });
  }

  it('a text that fails to build is a render error with that name, nothing written', async () => {
    const { storage, schemas, request } = await wholeProject('markdown', ['schemas/index.json']);
    const broken = { ...schemas[0]! };

    Object.defineProperty(broken, 'nodes', {
      get: () => {
        throw new Error('boom');
      },
    });

    const one = { ...request, scope: 'currentDiagram' as const, schema: broken };
    const failure = await runExport(one).catch((error: unknown) => error);

    expect(failure).toMatchObject({ kind: 'render', path: '/out/index-2.md' });
    expect(await storage.exists('/out')).toBe(false);
  });
});

/** A whole-project export of `files`, one node per schema named after its position. */
async function wholeProject(format: ExportFormat, files: string[]) {
  const storage = new MemoryStorage();
  const schemas = files.map((_, i): SchemaFile => {
    const node = { id: 'n', type: 'service', name: `node-${i}` };

    return { ...sampleSchema(), id: `sch_${i}`, name: `S${i}`, nodes: [node], edges: [] };
  });

  await storage.putFile('/p/project.json', JSON.stringify(manifest(files)));

  for (const [i, file] of files.entries()) {
    await storage.putFile(`/p/${file}`, JSON.stringify(schemas[i]));
  }

  const request = {
    storage,
    project: { dir: '/p', manifest: manifest(files) },
    schema: schemas[0]!,
    scope: 'wholeProject' as const,
    format,
    folder: '/out',
    labels: LABELS,
    renderer: {
      ...renderer,
      svg: async (job: { schema: SchemaFile }) => job.schema.nodes[0]!.name,
    },
  };

  return { storage, schemas, request };
}

describe('the names of a whole-project export (SSD-809)', () => {
  it.each([
    [
      ['schemas/index.json', 'schemas/orders.json'],
      ['index-2.md', 'orders.md', 'index.md'],
    ],
    [
      ['schemas/index.json', 'schemas/index-2.json'],
      ['index-3.md', 'index-2.md', 'index.md'],
    ],
    [
      ['schemas/a/Index.json', 'schemas/b/index.json'],
      ['Index-2.md', 'index-3.md', 'index.md'],
    ],
    [
      ['schemas/a/a.json', 'schemas/b/a.json', 'schemas/a-2.json'],
      ['a.md', 'a-3.md', 'a-2.md', 'index.md'],
    ],
    [
      ['schemas/a/straße.json', 'schemas/b/STRASSE.json'],
      ['straße.md', 'STRASSE-2.md', 'index.md'],
    ],
    [['schemas/constructor.json'], ['constructor.md', 'index.md']],
  ])('%j is written as %j, the index linking those names', async (files, names) => {
    const { storage, request } = await wholeProject('markdown', files);
    const written = await runExport(request);

    expect(written).toEqual(names.map((name) => `/out/${name}`));
    const index = await storage.readText('/out/index.md');
    const links = [...index.matchAll(/\]\((.*)\)$/gm)].map((match) =>
      decodeURIComponent(match[1]!),
    );

    expect(links).toEqual(names.slice(0, -1));

    for (const [i, name] of names.slice(0, -1).entries()) {
      expect(await storage.readText(`/out/${name}`)).toContain(`node-${i}`);
    }
  });

  it('a picture keeps the name index and suffixes only a clash', async () => {
    const files = ['schemas/index.json', 'schemas/a/x.json', 'schemas/b/x.json'];
    const { storage, request } = await wholeProject('svg', files);

    expect(await runExport(request)).toEqual(['/out/index.svg', '/out/x.svg', '/out/x-2.svg']);
    expect(await storage.readText('/out/x-2.svg')).toBe('node-2');
  });

  it('a text that fails to build is a render error with the name of its file, nothing written', async () => {
    const { storage, schemas, request } = await wholeProject('markdown', [
      'schemas/a.json',
      'schemas/index.json',
    ]);
    const broken = { ...schemas[1]! };

    Object.defineProperty(broken, 'nodes', {
      get: () => {
        throw new Error('boom');
      },
    });

    const failure = await runExport({ ...request, schema: broken }).catch(
      (error: unknown) => error,
    );

    expect(failure).toMatchObject({ kind: 'render', path: '/out/index-2.md' });
    expect(await storage.exists('/out')).toBe(false);
  });
});

// Every `import()` is a task boundary, and the export of a schema without contracts crosses none; a mock factory runs
// at the first evaluation of its module, so a counter of 0 means nothing was imported
const contractEdge: SchemaEdge = {
  id: 'e1',
  type: 'http',
  from: { node: 'n_a' },
  to: { node: 'n_b' },
  contractCount: 1,
};

describe('the contracts modules of the Markdown export (NFR-08)', () => {
  const loads = { renderer: 0, labels: 0, namespace: 0 };

  afterEach(() => {
    vi.doUnmock('@/export/contracts');
    vi.doUnmock('./contracts-labels');
    vi.doUnmock('@/i18n');
    vi.resetModules();
  });

  /** A fresh registry with the counting mocks; returns the `runExport` that uses them. */
  async function freshRunExport() {
    vi.resetModules();
    loads.renderer = 0;
    loads.labels = 0;
    loads.namespace = 0;

    vi.doMock('@/export/contracts', async (original) => {
      loads.renderer += 1;

      return original();
    });

    vi.doMock('./contracts-labels', async (original) => {
      loads.labels += 1;

      return original();
    });

    vi.doMock('@/i18n', async (original) => {
      const actual = await original<typeof import('@/i18n')>();

      return {
        ...actual,
        ensureContractsNamespace: () => {
          loads.namespace += 1;

          return actual.ensureContractsNamespace();
        },
      };
    });

    return (await import('./export-files')).runExport;
  }

  async function exportWith(value: unknown) {
    const run = await freshRunExport();
    const storage = new MemoryStorage();
    const schema = sampleSchema();

    schema.id = 'sch_1';
    const written = await run({
      storage,
      project: { dir: '/p', manifest: manifest(['schemas/chat.json']) },
      schema,
      scope: 'currentDiagram',
      format: 'markdown',
      folder: '/out',
      labels: LABELS,
      renderer,
      readContracts: async () => ({ ok: true, value: value as never }),
    });

    return storage.readText(written[0]!);
  }

  it('no document (not_found of the file) loads no module of contracts', async () => {
    await exportWith(null);
    expect(loads).toEqual({ renderer: 0, labels: 0, namespace: 0 });
  });

  it('an empty document loads none either, and gives the same bytes as no document', async () => {
    const bare = await exportWith(null);
    const emptied = await exportWith({ formatVersion: 1, schemaId: 'sch_1', edges: { e_x: [] } });

    expect(loads).toEqual({ renderer: 0, labels: 0, namespace: 0 });
    expect(emptied).toBe(bare);
  });

  it('a document with a contract loads them once each', async () => {
    const contract = { id: 'c', title: 'T' };

    await exportWith({ formatVersion: 1, schemaId: 'sch_1', edges: { e_x: [contract] } });
    expect(loads).toEqual({ renderer: 1, labels: 1, namespace: 1 });
  });

  async function projectWithBareSchema() {
    const storage = new MemoryStorage();
    const created = await createProject(storage, { root: '/projects', name: 'Shop' });

    if (!created.ok) {
      throw new Error('createProject');
    }

    let project = created.value;
    const schemas: SchemaFile[] = [];

    for (const [name, edges] of [
      ['Alpha', [contractEdge]],
      // An edge with no contract: foreign ones would show on it
      ['Bare', [{ ...contractEdge, contractCount: undefined }]],
      ['Gamma', [contractEdge]],
    ] as const) {
      const added = await createSchema({ adapter: storage, project }, name);

      if (!added.ok) {
        throw new Error('createSchema');
      }

      const onDisk: SchemaFile = {
        ...added.value.schema,
        nodes: [
          { id: 'n_a', type: 'client', name: `${name} client` },
          { id: 'n_b', type: 'service', name: `${name} service` },
        ],
        edges: [...edges],
        layout: { nodes: { n_a: { x: 0, y: 0 }, n_b: { x: 200, y: 0 } }, edges: {} },
      };
      const saved = await saveSchema({ adapter: storage, project: added.value.project }, onDisk);

      if (!saved.ok) {
        throw new Error('saveSchema');
      }

      project = saved.value;
      schemas.push(onDisk);
    }

    const files = project.manifest.schemas.map((entry) => entry.file);

    for (const i of [0, 2]) {
      const doc = {
        formatVersion: 1,
        schemaId: schemas[i]!.id,
        edges: { e1: [{ id: 'c1', form: 'http', title: `T${i}`, method: 'POST', path: '/o' }] },
      };

      await storage.putFile(`${project.dir}/${contractsFileOf(files[i]!)}`, JSON.stringify(doc));
    }

    return { storage, project, schemas, files };
  }

  it('a whole project: two schemas with contracts load them once in all, the one without none', async () => {
    const { storage, project, schemas, files } = await projectWithBareSchema();

    const run = await freshRunExport();
    const common = {
      storage,
      project,
      scope: 'wholeProject' as const,
      format: 'markdown' as const,
      labels: LABELS,
      renderer,
    };
    const written = await run({ ...common, schema: schemas[1]!, folder: '/out' });

    expect(loads).toEqual({ renderer: 1, labels: 1, namespace: 1 });
    expect(await storage.readText(written[0]!)).toContain('T0');
    expect(await storage.readText(written[2]!)).toContain('T2');

    // The bytes of the bare schema do not change: the reference is the Markdown of the same schema rendered
    // without any contracts (the sheet function itself, not the export), as the project without a contracts file gives
    const reference = exportSchemaMarkdown(schemas[1]!, LABELS);
    const bare = await storage.readText(written[1]!);

    expect(bare).toBe(reference);
    expect(bare).not.toContain('T0');

    // The same when the bare schema is read from disk (another one is open), not lent by the session; its contracts
    // file is an empty document, since a missing file reads as `io` here (`resetModules` gives the storage errors
    // a second class that the memory adapter, imported before it, does not throw)
    const emptyDoc = { formatVersion: 1, schemaId: schemas[1]!.id, edges: {} };

    await storage.putFile(`${project.dir}/${contractsFileOf(files[1]!)}`, JSON.stringify(emptyDoc));
    const other = await run({ ...common, schema: schemas[0]!, folder: '/out-open-alpha' });

    expect(await storage.readText(other[1]!)).toBe(reference);
  });
});

describe('a chunk of the contracts export that does not load (SSD-566)', () => {
  afterEach(() => {
    vi.doUnmock('./contracts-labels');
    vi.resetModules();
  });

  it('is an ExportError of kind load, writes nothing, and the next export loads again', async () => {
    vi.resetModules();
    let isFailing = true;

    vi.doMock('./contracts-labels', async (original) => {
      if (isFailing) {
        throw new Error('chunk failed');
      }

      return original();
    });

    const { runExport: run, ExportError } = await import('./export-files');
    const storage = new MemoryStorage();
    const schema = sampleSchema();

    schema.id = 'sch_1';
    const request = {
      storage,
      project: { dir: '/p', manifest: manifest(['schemas/chat.json']) },
      schema,
      scope: 'currentDiagram' as const,
      format: 'markdown' as const,
      folder: '/out',
      labels: LABELS,
      renderer,
      readContracts: async () => ({
        ok: true as const,
        value: {
          formatVersion: 1 as const,
          schemaId: 'sch_1',
          edges: {
            [schema.edges[0]?.id ?? '']: [{ id: 'c', form: 'generic' as const, title: 'T' }],
          },
        },
      }),
    };
    const failure = await run(request).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ExportError);
    expect((failure as InstanceType<typeof ExportError>).kind).toBe('load');
    expect(await storage.exists('/out')).toBe(false);

    isFailing = false;
    const written = await run(request);

    expect(written).toHaveLength(1);
    expect(await storage.readText(written[0]!)).toContain('## Contracts');
  });
});

describe('the language of the export (SSD-964)', () => {
  afterEach(() => {
    initI18n('en');
  });

  const doc = {
    formatVersion: 1 as const,
    schemaId: 'sch_1',
    edges: { [sampleSchema().edges[0]!.id]: [{ id: 'c1', form: 'generic' as const, title: 'T' }] },
  };

  /** Exports the sample schema with a contract; the interface switches to `then` while it is read. */
  async function markdownWith(language: string, then: 'en' | 'uk') {
    const storage = new MemoryStorage();
    const schema = sampleSchema();

    schema.id = 'sch_1';
    const written = await runExport({
      storage,
      project: { dir: '/p', manifest: manifest(['schemas/chat.json']) },
      schema,
      scope: 'currentDiagram',
      format: 'markdown',
      folder: '/out',
      labels: LABELS,
      language,
      renderer,
      readContracts: async () => {
        await setLanguage(then);

        return { ok: true, value: doc };
      },
    });

    return storage.readText(written[0]!);
  }

  const switches = [
    ['en', 'uk', '## Contracts', '## Контракти'],
    ['uk', 'en', '## Контракти', '## Contracts'],
  ] as const;

  for (const [language, then, expected, other] of switches) {
    it(`the contracts of an export started in ${language} stay in it after a switch to ${then}`, async () => {
      // Imported first: after a `resetModules` above its first import would run `initI18n` mid-export
      await import('./contracts-labels');
      initI18n(language);
      // The strings of the language switched to are there, so the labels could be taken from them
      await ensureContractsNamespace(then);
      const text = await markdownWith(language, then);

      expect(text).toContain(expected);
      expect(text).not.toContain(other);
    });
  }

  it.each(['png', 'svg'] as const)(
    'every %s sheet of the project is asked for in it',
    async (format) => {
      const storage = new MemoryStorage();
      const created = await createProject(storage, { root: '/projects', name: 'Chat' });

      if (!created.ok) {
        throw new Error('createProject');
      }

      let project = created.value;
      let schema: SchemaFile | undefined;

      for (const name of ['One', 'Two']) {
        const added = await createSchema({ adapter: storage, project }, name);

        if (!added.ok) {
          throw new Error('createSchema');
        }

        project = added.value.project;
        schema = added.value.schema;
      }

      const asked: (string | undefined)[] = [];

      await runExport({
        storage,
        project,
        schema: schema!,
        scope: 'wholeProject',
        format,
        folder: '/out',
        labels: LABELS,
        language: 'ru',
        renderer: {
          png: async (job) => {
            asked.push(job.language);

            return new Uint8Array([1]);
          },
          svg: async (job) => {
            asked.push(job.language);

            return '<svg/>';
          },
        },
      });

      expect(asked).toEqual(['ru', 'ru']);
    },
  );
});
