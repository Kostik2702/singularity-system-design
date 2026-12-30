import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { ComponentProps } from 'react';
import type { AppContextValue } from '@/common/types/features/app-context/app-context';
import type { Settings } from '@/common/types/storage/settings';
import { loadSettings, saveSettings } from '@/storage/settings';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext, fakeUpdateSettings } from '@/features/app-context/test-support';
import { sampleSchema } from '@/canvas/testing/fixtures';
import type { SheetRenderer } from '@/common/types/features/export/export-files';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { ExportDialog } from '@/features/export/index';
import { initI18n } from '@/i18n';
import { namespaceFailure } from './flaky-chunks';

const ROOT = '/projects';

export const fakeRenderer: SheetRenderer = {
  png: async (job) => new TextEncoder().encode(`png:${job.schema.name}`),
  svg: async (job) => `<svg>${job.schema.name}</svg>`,
};

export async function makeProject(storage: MemoryStorage, name: string) {
  const created = await createProject(storage, { root: ROOT, name });

  if (!created.ok) {
    throw new Error('createProject');
  }

  let project: Project = created.value;
  const schemas: SchemaFile[] = [];

  for (const title of ['Overview', 'Storage']) {
    const added = await createSchema({ adapter: storage, project }, title);

    if (!added.ok) {
      throw new Error('createSchema');
    }

    project = added.value.project;
    // What is on disk: one node named after the schema
    const onDisk: SchemaFile = {
      ...added.value.schema,
      nodes: [{ id: 'n_disk', type: 'service', name: `${title} on disk` }],
      layout: { nodes: { n_disk: { x: 0, y: 0 } }, edges: {} },
    };
    const saved = await saveSchema({ adapter: storage, project }, onDisk);

    if (!saved.ok) {
      throw new Error('saveSchema');
    }

    project = saved.value;
    schemas.push(onDisk);
  }

  // The editor's copy of the first schema has a node that is not saved yet
  const current: SchemaFile = {
    ...sampleSchema(),
    id: schemas[0]?.id ?? '',
    name: 'Overview',
    nodes: [...sampleSchema().nodes, { id: 'n_new', type: 'service', name: 'Unsaved node' }],
  };

  return { project, current };
}

export const SETTINGS_PATH = '/cfg/settings.json';

interface Options {
  pick?: string | null;
  /** `null`: the dialog is given none and uses its own. */
  renderer?: SheetRenderer | null;
  isEmpty?: boolean;
  /** Which project of a shared storage; the default makes a new storage and a new project. */
  name?: string;
  readContracts?: ComponentProps<typeof ExportDialog>['readContracts'];
}

export const PICKED = '/elsewhere/out';

export function resetExport() {
  namespaceFailure.on = false;

  return initI18n('en');
}

/** What src/app builds: settings read from the file, updateSettings writes the file (a failure is a result). */
export async function appContext(
  storage: MemoryStorage,
  pick: string | null,
): Promise<AppContextValue> {
  let current: Settings = (await loadSettings(storage, SETTINGS_PATH)).settings;

  return fakeAppContext({
    storage,
    get settings() {
      return current;
    },
    updateSettings: fakeUpdateSettings({
      apply: (patch) => {
        current = { ...current, ...patch };
      },
      write: () => saveSettings(storage, SETTINGS_PATH, current),
    }),
    platform: { kind: 'web', pickDirectory: async () => pick, defaultProjectsRoot: ROOT },
  });
}

export async function setup({
  pick = null,
  renderer = fakeRenderer,
  isEmpty = false,
  name = 'Chat',
  readContracts,
}: Options = {}) {
  const storage = new MemoryStorage();

  await storage.mkdir('/cfg');
  const { project, current } = await makeProject(storage, name);
  const schema: SchemaFile = isEmpty
    ? { ...current, nodes: [], edges: [], layout: { nodes: {}, edges: {} } }
    : current;
  const onClose = vi.fn();
  const value = await appContext(storage, pick);

  render(
    <AppContextProvider value={value}>
      <ExportDialog
        open
        onClose={onClose}
        project={project}
        schema={schema}
        renderer={renderer ?? undefined}
        readContracts={readContracts}
      />
    </AppContextProvider>,
  );

  return {
    storage,
    project,
    schema,
    onClose,
    user: userEvent.setup(),
    dir: `${project.dir}/export`,
  };
}
