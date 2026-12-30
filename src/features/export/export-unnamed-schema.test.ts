import { beforeAll, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema } from '@/storage/projects';
import { ExportError, runExport } from './export-files';

beforeAll(() => initI18n('en'));

/** A project of two schemas; the contracts file of the second, which is not open, cannot be read. */
async function makeProject(storage: MemoryStorage) {
  const created = await createProject(storage, { root: '/projects', name: 'Shop' });

  if (!created.ok) {
    throw new Error('createProject');
  }

  const first = await createSchema({ adapter: storage, project: created.value }, 'Orders');

  if (!first.ok) {
    throw new Error('createSchema');
  }

  const second = await createSchema({ adapter: storage, project: first.value.project }, 'Billing');

  if (!second.ok) {
    throw new Error('createSchema');
  }

  const project: Project = second.value.project;
  const file = project.manifest.schemas[1]?.file ?? '';

  await storage.putFile(`${project.dir}/${contractsFileOf(file)}`, '{ not json');

  return { project, open: first.value.schema };
}

it.each(['', '   '])(
  'a failed contracts read names a schema called %j by its file',
  async (blank) => {
    const storage = new MemoryStorage();
    const { project, open } = await makeProject(storage);
    const entry = project.manifest.schemas[1];

    if (entry === undefined) {
      throw new Error('no second schema');
    }

    entry.name = blank;

    const failure = await runExport({
      storage,
      project,
      schema: open,
      scope: 'wholeProject',
      format: 'markdown',
      folder: '/out',
      renderer: { png: async () => new Uint8Array(), svg: async () => '' },
      labels: { nodes: 'Nodes', edges: 'Edges', notes: 'Notes', schemas: 'Schemas', fields: {} },
    }).catch((cause: unknown) => cause);

    expect(failure).toBeInstanceOf(ExportError);
    expect((failure as ExportError).contracts?.schemaName).toBe('billing');
  },
);
