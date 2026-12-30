import { render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import type { Settings } from '@/common/types/storage/settings';
import {
  createScriptedStorage,
  ScriptedStorage,
  type StorageOp,
} from '@/storage/testing/scripted-storage';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext, fakeUpdateSettings } from '@/features/app-context/test-support';
import { EditorScreen } from '@/features/editor/screen/editor-screen';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { makeOldDate } from '@/storage/testing/clock';
import { probe } from './node-canvas';

/** What the screen registered through the app context; the calls in order. */
export const registry: { work: UnsavedWork | null; calls: (UnsavedWork | null)[] } = {
  work: null,
  calls: [],
};

export type TestStorage = ScriptedStorage<MemoryStorage>;

export function isSchemaFile(path: string) {
  return path.includes('/schemas/');
}

/** Every write of a schema file from now on refuses. */
export function failSchemaWrites(storage: TestStorage) {
  storage.failOn('writeText', {
    match: isSchemaFile,
    times: Infinity,
    error: new Error('disk full'),
  });
}

export async function makeProject(storage: TestStorage, names: string[]): Promise<Project> {
  const created = await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project = created.value;

  for (const name of names) {
    const next = await createSchema({ adapter: storage, project }, name, { now: makeOldDate });

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
  }

  return project;
}

function register(work: UnsavedWork | null) {
  registry.work = work;
  registry.calls.push(work);
}

interface OpenOptions {
  isAutosaveOn?: boolean;
}

export function item(name: string) {
  return screen
    .getAllByTestId('schema-item')
    .find((element) => element.textContent?.includes(name)) as HTMLElement;
}

export function activeName() {
  return screen
    .getAllByTestId('schema-item')
    .find((element) => element.getAttribute('data-active') === 'true')
    ?.textContent?.trim();
}

export function nodeCount() {
  return screen.getByTestId('node-count').textContent;
}

export function fileOf(name: string) {
  return `/schemas/${name}.json`;
}

export function indexOfLog(storage: TestStorage, op: StorageOp, name: string) {
  return storage.log.findIndex((call) => call.op === op && call.path.endsWith(fileOf(name)));
}

/** The node count of a schema file as the storage holds it (not the editor state). */
export async function nodesInSchemaFile(storage: TestStorage, project: Project, name: string) {
  const file = await storage.readText(storage.join(project.dir, `schemas/${name}.json`));

  return (JSON.parse(file) as { nodes: unknown[] }).nodes.length;
}

/** The answer to the question before a schema with unsaved changes is left. */
export function answer(
  user: ReturnType<typeof userEvent.setup>,
  which: 'save' | 'discard' | 'cancel',
) {
  return user.click(screen.getByTestId(`leave-${which}`));
}

export async function addNode(user: ReturnType<typeof userEvent.setup>, type = 'service') {
  const palette = screen
    .getAllByTestId('palette-item')
    .find((element) => element.getAttribute('data-node-type') === type) as HTMLElement;

  palette.focus();
  await user.keyboard('{Enter}');
}

/** What the last screen left behind: the props of the sheet and the registered work. */
export function forgetScreen() {
  probe.props = {};
  registry.work = null;
  registry.calls = [];
}

export function Host({
  storage,
  project,
  autosave,
  onBack,
  onSettings,
}: {
  storage: TestStorage;
  project: Project;
  autosave: boolean;
  onBack(): void;
  onSettings(settings: Settings): void;
}): ReactNode {
  const [settings, setSettings] = useState<Settings>({ ...DEFAULT_SETTINGS, autosave });
  const value = fakeAppContext({
    storage,
    settings,
    updateSettings: fakeUpdateSettings({
      apply: (patch) => {
        const next = { ...settings, ...patch };

        setSettings(next);
        onSettings(next);
      },
    }),
    setUnsavedWork: register,
  });

  return (
    <AppContextProvider value={value}>
      <EditorScreen dir={project.dir} onBack={onBack} />
    </AppContextProvider>
  );
}

export async function open(
  names: string[] = ['Alpha', 'Beta'],
  { isAutosaveOn = true }: OpenOptions = {},
) {
  const storage = createScriptedStorage();
  const project = await makeProject(storage, names);
  const onBack = vi.fn();
  const onSettings = vi.fn();

  render(
    <Host
      storage={storage}
      project={project}
      autosave={isAutosaveOn}
      onBack={onBack}
      onSettings={onSettings}
    />,
  );
  await screen.findByTestId(names.length > 0 ? 'title-block' : 'create-first-schema');
  // What the setup and the first load did is not what the tests look at
  storage.log.length = 0;

  return { storage, project, onBack, onSettings, user: userEvent.setup() };
}
