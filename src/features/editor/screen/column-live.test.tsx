import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/common/types/storage/project';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from './editor-screen';

// SSD-924: the left column and the wish to export outlive a change of the schema.

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  return { ...original, Canvas: () => <div data-testid="canvas" /> };
});

beforeAll(() => initI18n('en'));
afterEach(cleanup);

async function open() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;

  for (const name of ['Alpha', 'Beta']) {
    const next = await createSchema({ adapter: storage, project }, name);

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
  }

  render(
    <StrictMode>
      <AppContextProvider value={fakeAppContext({ storage })}>
        <EditorScreen dir={project.dir} onBack={vi.fn()} />
      </AppContextProvider>
    </StrictMode>,
  );
  await screen.findByTestId('title-block');
  const read = () => storage.hold('readText', (path) => path.includes('/schemas/'));

  return { storage, read, user: userEvent.setup() };
}

function rows() {
  return screen.getAllByTestId('schema-item');
}

function row(name: string) {
  return rows().find((element) => element.textContent === name)!;
}

function rowButton(name: string) {
  return within(row(name)).getByRole('button', { name });
}

function active() {
  return rows().find((element) => element.dataset.active === 'true')?.textContent;
}

function tick() {
  return act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}

function exportButton() {
  return screen.getByRole('button', { name: /export/i });
}

describe('what is begun in the left column while the schema changes (SSD-924)', () => {
  it('a name field stays the same element, with its letters and the focus (G-21)', async () => {
    const { read, user } = await open();
    const held = read();

    await user.click(rowButton('Beta'));
    await act(() => held.reached);
    await user.click(within(row('Alpha')).getByRole('button', { name: 'Rename' }));
    const field = screen.getByRole<HTMLInputElement>('textbox');

    await user.clear(field);
    await user.type(field, 'abc');

    await act(async () => held.release());
    await waitFor(() => expect(active()).toBe('Beta'));

    expect(screen.getByRole('textbox')).toBe(field);
    expect(field.value).toBe('abc');
    expect(document.activeElement).toBe(field);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(row('abc')).toBeTruthy());
  });

  it('a type of the palette pressed after the change goes to the schema that is open then', async () => {
    const { user } = await open();

    await user.click(rowButton('Beta'));
    await waitFor(() => expect(active()).toBe('Beta'));
    await user.click(screen.getAllByTestId('palette-item')[0]!);
    await waitFor(() => expect(screen.getByTestId('node-count').textContent).toContain('1'));
    await user.click(rowButton('Alpha'));
    await waitFor(() => expect(active()).toBe('Alpha'));
    expect(screen.getByTestId('node-count').textContent).toContain('0');
  });
});

describe('the focus after a schema is chosen (SSD-924, G-2)', () => {
  it('a click that gives no focus, as in WebKit: the row of the chosen schema takes it', async () => {
    await open();
    (document.activeElement as HTMLElement | null)?.blur();
    const focus = vi.spyOn(rowButton('Beta'), 'focus');

    fireEvent.click(rowButton('Beta'));
    await waitFor(() => expect(active()).toBe('Beta'));
    await tick();
    expect(document.activeElement).toBe(rowButton('Beta'));
    // the list keeps its scroll (FR-8)
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
  });

  it('not out of what holds it: a field begun meanwhile keeps the focus', async () => {
    const { read, user } = await open();

    (document.activeElement as HTMLElement | null)?.blur();
    const held = read();

    fireEvent.click(rowButton('Beta'));
    await act(() => held.reached);
    await user.click(screen.getByTestId('create-schema'));
    const field = screen.getByRole('textbox');

    await act(async () => held.release());
    await waitFor(() => expect(active()).toBe('Beta'));
    await tick();
    expect(document.activeElement).toBe(field);
  });
});

describe('"Export" pressed while the schema changes (SSD-924, G-3, G-4)', () => {
  it('the window comes once the chosen schema is open', async () => {
    const { read, user } = await open();
    const held = read();

    await user.click(rowButton('Beta'));
    await act(() => held.reached);
    await user.click(exportButton());
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();

    await act(async () => held.release());

    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByTestId('title-block').textContent).toContain('Beta');
  });

  it('the choice that waits for a creation: the window shows that one, not the one before (G-31)', async () => {
    const { storage, user } = await open();
    const write = storage.hold('writeText', (path) => path.endsWith('/project.json'));

    await user.click(screen.getByTestId('create-schema'));
    await user.keyboard('{Enter}');
    await act(() => write.reached);
    await user.click(rowButton('Beta'));
    await user.click(exportButton());
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();

    await act(async () => write.release());

    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByTestId('title-block').textContent).toContain('Beta');
  });

  it('the chosen schema does not open: no window, the message is there, and the next press works', async () => {
    const { read, user } = await open();
    const held = read();

    await user.click(rowButton('Beta'));
    await act(() => held.reached);
    await user.click(exportButton());
    await act(async () => held.fail());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Beta'));
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(exportButton());
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});
