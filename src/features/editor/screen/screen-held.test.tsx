// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import type { Project } from '@/common/types/storage/project';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from './editor-screen';

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  return {
    ...original,
    Canvas: () => <div data-testid="canvas" />,
  };
});

beforeAll(() => initI18n('en'));
afterEach(cleanup);

/** Schemas Xray (open) and Alpha. */
async function project() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  let value: Project = created.value;

  for (const name of ['Xray', 'Alpha']) {
    const next = await createSchema({ adapter: storage, project: value }, name);

    if (!next.ok) {
      throw new Error('setup');
    }

    value = next.value.project;
  }

  return { storage, project: value };
}

function show({ storage, project }: { storage: ScriptedStorage; project: Project }) {
  const onBack = vi.fn();
  const setUnsavedWork = vi.fn<(work: UnsavedWork | null) => void>();

  render(
    <StrictMode>
      <AppContextProvider value={fakeAppContext({ storage, setUnsavedWork })}>
        <EditorScreen dir={project.dir} onBack={onBack} />
      </AppContextProvider>
    </StrictMode>,
  );
  const work = () => setUnsavedWork.mock.calls.filter(([call]) => call !== null).at(-1)![0]!;

  return { onBack, work, user: userEvent.setup() };
}

async function open() {
  const world = await project();
  const view = show(world);

  await screen.findByTestId('title-block');

  return { ...world, ...view };
}

function holdManifest(storage: ScriptedStorage) {
  return storage.hold('writeText', (path) => path.endsWith('/project.json'));
}

function rows() {
  return screen.getAllByTestId('schema-item').map((element) => element.textContent);
}

function row(name: string) {
  return screen.getAllByTestId('schema-item').find((element) => element.textContent === name)!;
}

function activeRow() {
  return screen.getAllByTestId('schema-item').find((element) => element.dataset.active === 'true')
    ?.textContent;
}

function field() {
  return screen.queryByRole<HTMLInputElement>('textbox', { name: 'Diagram name' });
}

function settle() {
  return act(() => new Promise((resolve) => setTimeout(resolve, 30)));
}

type World = Awaited<ReturnType<typeof open>>;

/** "+", Enter, with the write of `project.json` held: "Diagram 3" is being created. */
async function creating({ storage, user }: World) {
  const write = holdManifest(storage);

  await user.click(screen.getByTestId('create-schema'));
  await user.keyboard('{Enter}');
  await act(() => write.reached);

  return write;
}

async function release(write: { release(): void }) {
  await act(async () => write.release());
  await settle();
}

function plus(world: World) {
  return world.user.click(screen.getByTestId('create-schema'));
}

function pencil(world: World, name: string) {
  return world.user.click(within(row(name)).getByRole('button', { name: 'Rename' }));
}

function trash(world: World, name: string) {
  return world.user.click(within(row(name)).getByRole('button', { name: 'Delete diagram' }));
}

function confirmDelete(world: World) {
  return world.user.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }),
  );
}

describe('begun over the open schema during a creation (SSD-905)', () => {
  it('a name field stays with its letters, the new schema waits in the list', async () => {
    const world = await open();
    const write = await creating(world);

    await pencil(world, 'Alpha');
    await world.user.keyboard('New');
    await release(write);

    expect(field()).toHaveProperty('value', 'New');
    expect(document.activeElement).toBe(field());
    expect(activeRow()).toBe('Xray');
    expect(rows()).toContain('Diagram 3');
  });

  it('the delete question stays', async () => {
    const world = await open();
    const write = await creating(world);

    await trash(world, 'Alpha');
    await release(write);

    expect(screen.getByRole('dialog').textContent).toContain('Alpha');
    await confirmDelete(world);
    await settle();
    expect(rows()).toEqual(['Xray', 'Diagram 3']);
    expect(activeRow()).toBe('Xray');
  });

  it('the export window keeps the schema', async () => {
    const world = await open();
    const write = await creating(world);

    await world.user.click(screen.getByTestId('btn-export'));
    await release(write);
    await screen.findByTestId('export-dialog');

    // the page under the window is hidden from the accessibility tree
    expect(rows()).toContain('Diagram 3');
    expect(activeRow()).toBe('Xray');
  });

  it('a deletion that ran takes the focus neither from a name field', async () => {
    const world = await open();
    const write = await creating(world);

    await trash(world, 'Alpha');
    await confirmDelete(world);
    await pencil(world, 'Xray');
    await world.user.keyboard('Half');
    await release(write);
    await waitFor(() => expect(rows()).not.toContain('Alpha'));
    await settle();

    expect(field()).toHaveProperty('value', 'Half');
    expect(document.activeElement).toBe(field());
  });
});

describe('the second "+" during a creation (SSD-905)', () => {
  it('its field opens once the new schema is in the list, over the open one', async () => {
    const world = await open();
    const write = await creating(world);

    await plus(world);
    await release(write);

    expect(rows()).toEqual(['Xray', 'Alpha', 'Diagram 3']);
    expect(field()).toHaveProperty('value', 'Diagram 4');
    expect(document.activeElement).toBe(field());
    expect(activeRow()).toBe('Xray');

    await world.user.keyboard('Third{Enter}');
    await waitFor(() => expect(activeRow()).toBe('Third'));
    expect(rows()).toEqual(['Xray', 'Alpha', 'Diagram 3', 'Third']);
  });

  it('forgotten for a name field begun after it', async () => {
    const world = await open();
    const write = await creating(world);

    await plus(world);
    await pencil(world, 'Alpha');
    await world.user.keyboard('New');
    await release(write);

    expect(screen.getAllByRole('textbox', { name: 'Diagram name' })).toHaveLength(1);
    expect(field()).toHaveProperty('value', 'New');
  });

  it('forgotten for a delete question begun after it', async () => {
    const world = await open();
    const write = await creating(world);

    await plus(world);
    await trash(world, 'Alpha');
    await world.user.click(screen.getByRole('button', { name: 'Cancel' }));
    await release(write);

    expect(field()).toBeNull();
    expect(activeRow()).toBe('Diagram 3');
  });

  it('forgotten for "Export", also closed before the end', async () => {
    const world = await open();
    const write = await creating(world);

    await plus(world);
    await world.user.click(screen.getByTestId('btn-export'));
    await screen.findByTestId('export-dialog');
    await world.user.keyboard('{Escape}');
    await release(write);

    expect(field()).toBeNull();
    expect(activeRow()).toBe('Diagram 3');
  });

  it('forgotten for a row chosen after it', async () => {
    const world = await open();
    const write = await creating(world);

    await plus(world);
    await world.user.click(within(row('Alpha')).getByText('Alpha'));
    await release(write);

    await waitFor(() => expect(activeRow()).toBe('Alpha'));
    expect(field()).toBeNull();
  });

  it('forgotten for the way to the projects', async () => {
    const world = await open();
    const write = await creating(world);

    await plus(world);
    await world.user.click(screen.getByTestId('btn-back'));
    await release(write);

    expect(world.onBack).toHaveBeenCalledTimes(1);
    expect(field()).toBeNull();
  });

  it('not opened under a window of the application: it would write its suggested name', async () => {
    const world = await open();
    const write = await creating(world);

    await plus(world);
    const settings = document.body.appendChild(document.createElement('div'));

    settings.setAttribute('role', 'dialog');
    await release(write);

    expect(field()).toBeNull();
    settings.remove();
  });

  it('forgotten at the close of the window: its question would make the field write', async () => {
    const world = await open();
    const write = await creating(world);

    await plus(world);
    // the order of the guard of the window (close-guard.ts)
    let flushed!: Promise<void>;

    act(() => {
      world.work().holdDrafts!();
      flushed = world.work().flush();
    });
    await release(write);
    await act(() => flushed);
    // a window takes the focus as it comes up: a field left under it writes its suggested name
    const question = document.body.appendChild(document.createElement('div'));

    question.setAttribute('role', 'dialog');
    const answer = question.appendChild(document.createElement('button'));

    act(() => answer.focus());
    await settle();
    question.remove();

    expect(rows()).toEqual(['Xray', 'Alpha', 'Diagram 3']);
    expect(field()).toBeNull();
  });

  it('the second click of a double one is not a second "+" (G-35)', async () => {
    const world = await open();
    const write = holdManifest(world.storage);

    await world.user.dblClick(screen.getByTestId('create-schema'));
    await act(() => write.reached);
    await release(write);

    expect(field()).toBeNull();
    expect(activeRow()).toBe('Diagram 3');
    expect(rows()).toEqual(['Xray', 'Alpha', 'Diagram 3']);
  });

  const failing = async (world: World) => {
    world.storage.failOn('writeText', {
      match: (path) => path.includes('/schemas/'),
      times: 1,
      error: new Error('full'),
    });
    const read = world.storage.hold('readText', (path) => path.endsWith('/project.json'));

    await plus(world);
    await world.user.keyboard('{Enter}');
    await act(() => read.reached);

    return read;
  };

  it('a failed creation: the first field stays with its name, no second one', async () => {
    const world = await open();
    const read = await failing(world);

    await plus(world);
    await release(read);

    expect(screen.getAllByRole('textbox', { name: 'Diagram name' })).toHaveLength(1);
    expect(field()).toHaveProperty('value', 'Diagram 3');
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('a failed creation whose field a pencil closed: a new field', async () => {
    const world = await open();
    const read = await failing(world);

    await pencil(world, 'Alpha');
    await plus(world);
    await release(read);

    expect(field()).toHaveProperty('value', 'Diagram 3');
    expect(document.activeElement).toBe(field());
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});

describe('the screen with no open schema (SSD-905, G-16)', () => {
  it('a name field keeps the new schema closed, and the first one opens after it', async () => {
    const world = await project();
    const hold = () =>
      world.storage.hold('readText', (path) => path.endsWith('/schemas/xray.json'));
    // StrictMode starts the session twice: both reads of the first schema wait
    const [first, second] = [hold(), hold()];
    const view = { ...world, ...show(world) };

    await screen.findByTestId('create-schema');
    await act(() => first.reached);
    const write = await creating(view);

    await pencil(view, 'Xray');
    await release(write);

    expect(screen.queryByTestId('title-block')).toBeNull();
    expect(field()).toHaveProperty('value', 'Xray');
    await act(async () => {
      first.release();
      second.release();
    });
    await view.user.keyboard('{Escape}');
    await screen.findByTestId('title-block');
    expect(activeRow()).toBe('Xray');
  });
});
