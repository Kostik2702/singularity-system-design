// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useEditor } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from './editor-screen';

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  function Canvas() {
    const select = useEditor((state) => state.select);

    return <button data-testid="canvas" onClick={() => select({ nodes: [], edges: ['e1'] })} />;
  }

  return { ...original, Canvas };
});

// The code of the contracts view comes when the test says so
const viewCode = vi.hoisted(() => {
  let come = () => {};
  const came = new Promise<void>((done) => {
    come = done;
  });

  return { come: () => come(), came };
});

vi.mock('./contracts-branch', async (importOriginal) => {
  await viewCode.came;

  return importOriginal();
});

beforeAll(() => initI18n('en'));
afterEach(cleanup);

describe('"to the projects", then "Export" (SSD-949, FR-10)', () => {
  it('the way out is off, and the next one goes', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const created = await createProject(storage, { root: '/p', name: 'Chat' });

    if (!created.ok) {
      throw new Error('setup');
    }

    const next = await createSchema({ adapter: storage, project: created.value }, 'Alpha');

    if (!next.ok) {
      throw new Error('setup');
    }

    const onBack = vi.fn();

    render(
      <AppContextProvider value={fakeAppContext({ storage })}>
        <EditorScreen dir={created.value.dir} onBack={onBack} />
      </AppContextProvider>,
    );
    await screen.findByTestId('title-block');
    const held = storage.hold('writeText', (path) => path.endsWith('/project.json'));

    fireEvent.click(
      within(screen.getByTestId('schema-item')).getByRole('button', { name: 'Rename' }),
    );
    const field = screen.getByRole('textbox');

    fireEvent.change(field, { target: { value: 'Beta' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await act(() => held.reached);
    const back = () =>
      fireEvent.click(
        within(document.querySelector<HTMLElement>('[data-top-bar]')!).getByRole('button', {
          name: /projects/i,
        }),
      );

    back();
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    await act(async () => held.release());
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    expect(onBack).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    back();
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
  });
});

/** A project of one schema with the edge `e1` between two services. */
async function createLinkedProject(storage: ScriptedStorage) {
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  const first = await createSchema({ adapter: storage, project: created.value }, 'Alpha');

  if (!first.ok) {
    throw new Error('setup');
  }

  const schema = blankSchema({
    id: first.value.schema.id,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'service', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
    layout: { nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }, edges: {} },
  });
  const saved = await saveSchema({ adapter: storage, project: first.value.project }, schema);

  if (!saved.ok) {
    throw new Error('setup');
  }

  return saved.value;
}

describe('"Export" pressed while the code of the contracts view comes (SSD-949, FR-11)', () => {
  it('is one window over the view, and once closed it does not come back', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await createLinkedProject(storage);

    render(
      <AppContextProvider value={fakeAppContext({ storage })}>
        <EditorScreen dir={project.dir} onBack={vi.fn()} />
      </AppContextProvider>,
    );
    await screen.findByTestId('title-block');
    // Counted in the document: a window of the hidden sheet would be a second one
    const windows = () => document.querySelectorAll('dialog, [role="dialog"]').length;
    let most = 0;
    const watch = new MutationObserver(() => {
      most = Math.max(most, windows());
    });

    watch.observe(document.body, { childList: true, subtree: true });
    fireEvent.click(screen.getByTestId('canvas'));
    fireEvent.click(screen.getByTestId('contracts-entry'));
    fireEvent.click(screen.getByTestId('btn-export'));
    await screen.findByRole('dialog');
    await act(async () => viewCode.come());
    await screen.findByTestId('contracts-view');
    await waitFor(() => expect(screen.queryByTestId('canvas')).toBeNull());
    await waitFor(() => expect(windows()).toBe(1));
    expect(most).toBe(1);
    watch.disconnect();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(windows()).toBe(0));
    fireEvent.keyDown(document, { key: 'Escape' });
    await screen.findByTestId('canvas');
    await act(() => new Promise((done) => setTimeout(done, 100)));
    expect(windows()).toBe(0);
  });
});
