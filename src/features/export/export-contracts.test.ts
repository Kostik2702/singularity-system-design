import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ExportScope, SheetRenderer } from '@/common/types/features/export/export-files';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ProjectFile } from '@/common/types/model/schema/project-file';
import type { SchemaEdge, SchemaFile } from '@/common/types/model/schema/schema';
import type { Project, ProjectError, ProjectResult } from '@/common/types/storage/projects/project';
import { exportSchemaMarkdown } from '@/export/markdown';
import { initI18n } from '@/i18n';
import { emptyContractsFile } from '@/model/contracts';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  contractsFileOf,
  createProject,
  createSchema,
  saveSchema,
  trackProjectWrite,
} from '@/storage/projects';
import { ExportError, runExport } from './export-files';

const LABELS = { nodes: 'Nodes', edges: 'Edges', notes: 'Notes', schemas: 'Schemas', fields: {} };
const ROOT = '/projects';

const renderer: SheetRenderer = {
  png: async () => new Uint8Array([1]),
  svg: async () => '<svg/>',
};

beforeAll(() => initI18n('en'));

function doc(schemaId: string, title: string): ContractsFile {
  return {
    ...emptyContractsFile(schemaId),
    edges: { e1: [{ id: 'c1', form: 'http', title, method: 'POST', path: '/orders' }] },
  };
}

const edge: SchemaEdge = {
  id: 'e1',
  type: 'http',
  from: { node: 'n_a' },
  to: { node: 'n_b' },
  contractCount: 1,
};

/** A project of the named schemas, each with one edge that promises one contract; no contracts files yet. */
async function makeProject(storage: MemoryStorage, names: string[]) {
  const created = await createProject(storage, { root: ROOT, name: 'Shop' });

  if (!created.ok) {
    throw new Error('createProject');
  }

  let project: Project = created.value;
  const schemas: SchemaFile[] = [];

  for (const name of names) {
    const added = await createSchema({ adapter: storage, project }, name);

    if (!added.ok) {
      throw new Error('createSchema');
    }

    project = added.value.project;
    const onDisk: SchemaFile = {
      ...added.value.schema,
      nodes: [
        { id: 'n_a', type: 'client', name: `${name} client` },
        { id: 'n_b', type: 'service', name: `${name} service` },
      ],
      edges: [edge],
      layout: { nodes: { n_a: { x: 0, y: 0 }, n_b: { x: 200, y: 0 } }, edges: {} },
    };
    const saved = await saveSchema({ adapter: storage, project }, onDisk);

    if (!saved.ok) {
      throw new Error('saveSchema');
    }

    project = saved.value;
    schemas.push(onDisk);
  }

  return { project, schemas };
}

function contractsPath(project: Project, index: number) {
  return `${project.dir}/${contractsFileOf(project.manifest.schemas[index]!.file)}`;
}

function putContracts(
  storage: MemoryStorage,
  project: Project,
  { index, value }: { index: number; value: unknown },
) {
  return storage.putFile(contractsPath(project, index), JSON.stringify(value));
}

function fail(error: ProjectError): ProjectResult<ContractsFile | null> {
  return { ok: false, error };
}

interface Options {
  scope?: ExportScope;
  format?: 'markdown' | 'png' | 'svg';
  currentIndex?: number;
  readContracts?: () => Promise<ProjectResult<ContractsFile | null>>;
}

function run(
  storage: MemoryStorage,
  made: { project: Project; schemas: SchemaFile[] },
  { scope = 'wholeProject', format = 'markdown', currentIndex = 0, readContracts }: Options = {},
) {
  return runExport({
    storage,
    project: made.project,
    schema: made.schemas[currentIndex]!,
    scope,
    format,
    folder: '/out',
    labels: LABELS,
    renderer,
    readContracts,
  });
}

async function failureOf(promise: Promise<unknown>): Promise<ExportError> {
  const error = await promise.then(
    () => null,
    (cause: unknown) => cause,
  );

  if (!(error instanceof ExportError)) {
    throw new Error(`not an ExportError: ${String(error)}`);
  }

  return error;
}

describe('the contracts of the current schema (3.6)', () => {
  it('S-17.13: the document the session lends goes into the spec, with its section', async () => {
    const storage = new MemoryStorage();
    const made = await makeProject(storage, ['Orders']);

    storage.startLog();
    const written = await run(storage, made, {
      scope: 'currentDiagram',
      readContracts: async () => ({ ok: true, value: doc(made.schemas[0]!.id, 'Edited, unsaved') }),
    });

    // The open schema is read through the session, not from the file
    expect(storage.takeLog().filter((entry) => entry.op === 'readText')).toEqual([]);
    const text = await storage.readText(written[0]!);

    expect(text).toContain('## Contracts');
    expect(text).toContain('Edited, unsaved');
  });

  it('with no contracts the spec is the same as before they existed (FR-102)', async () => {
    const storage = new MemoryStorage();
    const made = await makeProject(storage, ['Orders']);
    const bare = exportSchemaMarkdown(made.schemas[0]!, LABELS);

    for (const readContracts of [undefined, async () => ({ ok: true as const, value: null })]) {
      const written = await run(storage, made, { scope: 'currentDiagram', readContracts });

      expect(await storage.readText(written[0]!)).toBe(bare);
    }
  });

  it.each([
    ['not_found', 'missing'],
    ['corrupt', 'corrupt'],
    ['newer_version', 'newer_version'],
    ['schema_mismatch', 'foreign'],
    ['io', 'io'],
    ['contracts_path_conflict', 'conflict'],
  ] as const)(
    'S-17.11: %s of the session is the reason %s, with the path of C and no file',
    async (code, reason) => {
      const storage = new MemoryStorage();
      const made = await makeProject(storage, ['Orders']);
      const path = contractsPath(made.project, 0);
      const error = await failureOf(
        run(storage, made, {
          scope: 'currentDiagram',
          readContracts: async () => fail({ code, path }),
        }),
      );

      expect(error.kind).toBe('read');
      expect(error.path).toBe(path);
      expect(error.contracts).toEqual({ reason, schemaName: made.schemas[0]!.name });
      expect(await storage.exists('/out')).toBe(false);
    },
  );

  it('a read that throws is the reason io with the path of the contracts file', async () => {
    const storage = new MemoryStorage();
    const made = await makeProject(storage, ['Orders']);
    const error = await failureOf(
      run(storage, made, {
        scope: 'currentDiagram',
        readContracts: () => Promise.reject(new Error('chunk')),
      }),
    );

    expect(error.path).toBe(contractsPath(made.project, 0));
    expect(error.contracts?.reason).toBe('io');
    expect(await storage.exists('/out')).toBe(false);
  });
});

describe('the whole project, one schema at a time (3.6)', () => {
  it('reads each other schema, then its contracts, renders it, goes to the next; writes after the last read', async () => {
    const storage = new MemoryStorage();
    const made = await makeProject(storage, ['Alpha', 'Beta', 'Gamma']);

    await putContracts(storage, made.project, {
      index: 0,
      value: doc(made.schemas[0]!.id, 'Alpha contract'),
    });
    await putContracts(storage, made.project, {
      index: 2,
      value: doc(made.schemas[2]!.id, 'Gamma contract'),
    });
    const current = vi.fn(async () => ({
      ok: true as const,
      value: doc(made.schemas[1]!.id, 'Beta open'),
    }));

    storage.startLog();
    const written = await run(storage, made, { currentIndex: 1, readContracts: current });

    const files = made.project.manifest.schemas.map((entry) => entry.file);
    const journal = storage
      .takeLog()
      .filter((entry) => entry.op === 'readText' || entry.op === 'writeText')
      .map((entry) => `${entry.op} ${entry.path.replace(`${made.project.dir}/`, '')}`);

    expect(journal).toEqual([
      `readText ${files[0]}`,
      `readText ${contractsFileOf(files[0]!)}`,
      `readText ${files[2]}`,
      `readText ${contractsFileOf(files[2]!)}`,
      'writeText /out/alpha.md',
      'writeText /out/beta.md',
      'writeText /out/gamma.md',
      'writeText /out/index.md',
    ]);
    expect(current).toHaveBeenCalledTimes(1);
    expect(written).toEqual(['/out/alpha.md', '/out/beta.md', '/out/gamma.md', '/out/index.md']);
    expect(await storage.readText('/out/alpha.md')).toContain('Alpha contract');
    expect(await storage.readText('/out/beta.md')).toContain('Beta open');
    expect(await storage.readText('/out/gamma.md')).toContain('Gamma contract');
  });

  it('S-17.6: the index of the project is the one of a project without contracts (FR-108)', async () => {
    const storage = new MemoryStorage();
    const made = await makeProject(storage, ['Alpha', 'Beta']);

    await putContracts(storage, made.project, {
      index: 1,
      value: doc(made.schemas[1]!.id, 'Beta contract'),
    });
    const withContracts = await run(storage, made, {
      readContracts: async () => ({ ok: true, value: doc(made.schemas[0]!.id, 'Alpha contract') }),
    });
    const index = await storage.readText(withContracts.at(-1)!);
    const manifest: ProjectFile = made.project.manifest;

    expect(index).toContain('# Shop');
    expect(index.match(/^- \[/gm)).toHaveLength(manifest.schemas.length);
  });

  it('S-17.12: a corrupt file of the second schema stops the export with its path and name; no index', async () => {
    const storage = new MemoryStorage();
    const made = await makeProject(storage, ['Alpha', 'Beta']);

    await storage.putFile(contractsPath(made.project, 1), '{ not json');
    const error = await failureOf(
      run(storage, made, { readContracts: async () => ({ ok: true, value: null }) }),
    );

    expect(error.kind).toBe('read');
    expect(error.path).toBe(contractsPath(made.project, 1));
    expect(error.contracts).toEqual({ reason: 'corrupt', schemaName: 'Beta' });
    expect(await storage.exists('/out/index.md')).toBe(false);
    expect(await storage.exists('/out/beta.md')).toBe(false);
  });

  it('a read that fails after other schemas were read leaves no file and no folder', async () => {
    const storage = new MemoryStorage();
    const made = await makeProject(storage, ['Alpha', 'Beta', 'Gamma']);

    await putContracts(storage, made.project, {
      index: 0,
      value: doc(made.schemas[0]!.id, 'Alpha contract'),
    });
    await putContracts(storage, made.project, { index: 2, value: '{ not json' });
    storage.startLog();
    const error = await failureOf(
      run(storage, made, {
        currentIndex: 1,
        readContracts: async () => ({ ok: true, value: doc(made.schemas[1]!.id, 'Beta open') }),
      }),
    );

    expect(error.contracts).toEqual({ reason: 'corrupt', schemaName: 'Gamma' });
    // Control: the schemas before the failing one were read, so the export had texts it could have written
    const log = storage.takeLog();

    expect(
      log.some((entry) => entry.op === 'readText' && entry.path.endsWith('alpha.contracts.json')),
    ).toBe(true);
    expect(
      log.filter(
        (entry) => entry.op === 'writeText' || entry.op === 'writeBytes' || entry.op === 'mkdir',
      ),
    ).toEqual([]);
    expect(await storage.exists('/out')).toBe(false);
  });

  it('a schema file that cannot be read after others were read leaves no file either', async () => {
    const storage = new MemoryStorage();
    const made = await makeProject(storage, ['Alpha', 'Beta', 'Gamma']);

    await putContracts(storage, made.project, {
      index: 0,
      value: doc(made.schemas[0]!.id, 'Alpha contract'),
    });
    await putContracts(storage, made.project, {
      index: 1,
      value: doc(made.schemas[1]!.id, 'Beta contract'),
    });
    const path = `${made.project.dir}/${made.project.manifest.schemas[2]!.file}`;
    const read = storage.readText.bind(storage);

    storage.readText = (target) =>
      target === path ? Promise.reject(new Error('disk gone')) : read(target);
    const error = await failureOf(
      run(storage, made, { readContracts: async () => ({ ok: true, value: null }) }),
    );

    expect(error.kind).toBe('read');
    expect(error.contracts).toBeUndefined();
    expect(await storage.exists('/out')).toBe(false);
  });

  it('every reason of a schema that is read from disk', async () => {
    const reasons: Record<string, (storage: MemoryStorage, made: Made) => Promise<void> | void> = {
      missing: () => undefined,
      newer_version: (storage, made) =>
        putContracts(storage, made.project, {
          index: 1,
          value: {
            ...doc(made.schemas[1]!.id, 'x'),
            formatVersion: 99,
          },
        }),
      foreign: (storage, made) =>
        putContracts(storage, made.project, { index: 1, value: doc(made.schemas[0]!.id, 'x') }),
      io: (storage, made) => {
        const path = contractsPath(made.project, 1);
        const read = storage.readText.bind(storage);

        storage.readText = (target) =>
          target === path ? Promise.reject(new Error('disk gone')) : read(target);
      },
    };

    type Made = Awaited<ReturnType<typeof makeProject>>;

    for (const [reason, plant] of Object.entries(reasons)) {
      const storage = new MemoryStorage();
      const made = await makeProject(storage, ['Alpha', 'Beta']);

      await plant(storage, made);
      const error = await failureOf(
        run(storage, made, { readContracts: async () => ({ ok: true, value: null }) }),
      );

      expect(error.contracts, reason).toEqual({ reason, schemaName: 'Beta' });
      expect(error.path, reason).toBe(contractsPath(made.project, 1));
    }
  });

  it('the file of a schema of the project is the reason conflict', async () => {
    const storage = new MemoryStorage();
    const made = await makeProject(storage, ['Alpha', 'Beta']);
    const [alpha, beta] = made.project.manifest.schemas;
    // The schema file of Beta is where the contracts of Alpha would be
    const moved = contractsFileOf(alpha!.file);

    await storage.putFile(
      `${made.project.dir}/${moved}`,
      await storage.readText(`${made.project.dir}/${beta!.file}`),
    );
    const project: Project = {
      ...made.project,
      manifest: {
        ...made.project.manifest,
        schemas: [alpha!, { ...beta!, file: moved }],
      },
    };
    const error = await failureOf(
      run(
        storage,
        { project, schemas: made.schemas },
        {
          currentIndex: 1,
          readContracts: async () => ({ ok: true, value: null }),
        },
      ),
    );

    expect(error.contracts).toEqual({ reason: 'conflict', schemaName: 'Alpha' });
    expect(error.path).toBe(`${project.dir}/${moved}`);
  });

  it('no file and no contracts promised: the schema is exported as before', async () => {
    const storage = new MemoryStorage();
    const made = await makeProject(storage, ['Alpha', 'Beta']);
    const bare: SchemaFile = {
      ...made.schemas[1]!,
      edges: [{ ...edge, contractCount: undefined }],
    };

    delete bare.edges[0]!.contractCount;
    const saved = await saveSchema({ adapter: storage, project: made.project }, bare);

    if (!saved.ok) {
      throw new Error('saveSchema');
    }

    await run(
      storage,
      { project: saved.value, schemas: made.schemas },
      {
        readContracts: async () => ({ ok: true, value: null }),
      },
    );
    expect(await storage.readText('/out/beta.md')).toBe(exportSchemaMarkdown(bare, LABELS));
  });

  it('waits for a write of the project that began earlier and gives the new file whole', async () => {
    const storage = new MemoryStorage();
    const made = await makeProject(storage, ['Alpha', 'Beta']);

    await putContracts(storage, made.project, {
      index: 1,
      value: doc(made.schemas[1]!.id, 'Old title'),
    });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    trackProjectWrite(
      storage,
      made.project.dir,
      gate.then(() =>
        putContracts(storage, made.project, {
          index: 1,
          value: doc(made.schemas[1]!.id, 'New title'),
        }),
      ),
    );
    storage.startLog();
    let isDone = false;
    const exported = run(storage, made, {
      readContracts: async () => ({ ok: true, value: null }),
    }).then((files) => {
      isDone = true;

      return files;
    });

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(isDone).toBe(false);
    expect(storage.takeLog().filter((entry) => entry.path.includes('beta'))).toEqual([]);
    release();
    await exported;
    const text = await storage.readText('/out/beta.md');

    expect(text).toContain('New title');
    expect(text).not.toContain('Old title');
  });
});

describe('pictures do not read the contracts (FR-111)', () => {
  it.each(['png', 'svg'] as const)(
    '%s: no file of contracts is read and the session is not asked',
    async (format) => {
      const storage = new MemoryStorage();
      const made = await makeProject(storage, ['Alpha', 'Beta']);

      await storage.putFile(contractsPath(made.project, 1), '{ not json');
      const readContracts = vi.fn(async () => fail({ code: 'corrupt', path: 'x' }));

      storage.startLog();
      const written = await run(storage, made, { format, readContracts });

      expect(written).toHaveLength(2);
      expect(readContracts).not.toHaveBeenCalled();
      expect(storage.takeLog().filter((entry) => entry.path.endsWith('.contracts.json'))).toEqual(
        [],
      );
    },
  );
});
