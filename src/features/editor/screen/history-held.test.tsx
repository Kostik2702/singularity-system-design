import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '../../../common/types/editor/store';
import type { ContractsFile } from '../../../common/types/model/contracts/contracts-file';
import { EditorProvider } from '../../../editor';
import { initI18n } from '../../../i18n';
import { blankSchema } from '../../../model/fixtures';
import { MemoryStorage } from '../../../storage/adapters/memory/memory-storage';
import {
  contractsFileOf,
  createProject,
  createSchema,
  saveSchema,
} from '../../../storage/projects';
import { serializeContracts } from '../../../storage/serialization';
import { unwrap } from '../../../storage/testing/results';
import { AppContextProvider } from '../../app-context';
import { fakeAppContext } from '../../app-context/test-support';
import { EditorScreen } from './editor-screen';

// SSD-770: the wait of a reversal reaches the undo and redo buttons of both views.
const probe: { store: EditorStore | null; hold: ((next: boolean) => void) | null } = {
  store: null,
  hold: null,
};

vi.mock('../../../canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../canvas')>();
  const { useEditor } = await import('../../../editor');

  function Canvas() {
    const select = useEditor((state) => state.select);

    return (
      <div className="react-flow">
        <button data-testid="pick-e1" onClick={() => select({ nodes: [], edges: ['e1'] })} />
      </div>
    );
  }

  return {
    ...original,
    Canvas,
    useCanvasApi: () => ({
      ...original.useCanvasApi(),
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    }),
  };
});
vi.mock('../../../editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../editor')>();

  return {
    ...original,
    EditorProvider: (props: Parameters<typeof EditorProvider>[0]) => {
      probe.store = props.store;

      return original.EditorProvider(props);
    },
  };
});
// the gate of the session is the real one; the test only gets its switch
vi.mock('./use-session-commands', async (importOriginal) => {
  const original = await importOriginal<typeof import('./use-session-commands')>();

  return {
    ...original,
    useReversalGate: () => {
      const gate = original.useReversalGate();

      probe.hold = gate.hold;

      return gate;
    },
  };
});

beforeAll(() => initI18n('ru'));
beforeEach(() => {
  probe.store = null;
  probe.hold = null;
});
afterEach(cleanup);

const NOW = () => new Date(2020, 0, 2, 12);

async function open() {
  const storage = new MemoryStorage();
  const created = unwrap(await createProject(storage, '/p', 'Chat', { now: NOW }));
  const first = unwrap(await createSchema(storage, created, 'Alpha', { now: NOW }));
  const schema = blankSchema({
    id: first.schema.id,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'service', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 1 }],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
      edges: { e1: { waypoints: [] } },
    },
  });
  const project = unwrap(await saveSchema(storage, first.project, schema, { now: NOW }));
  const file = {
    formatVersion: 1,
    schemaId: first.schema.id,
    edges: {
      e1: [{ id: 'c1', form: 'http', method: 'GET', path: '/x', responsibility: { from: 'A' } }],
    },
  } as ContractsFile;

  await storage.writeText(
    storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file)),
    serializeContracts(file),
  );
  render(
    <AppContextProvider value={fakeAppContext({ storage })}>
      <EditorScreen dir={project.dir} onBack={vi.fn()} />
    </AppContextProvider>,
  );
  await screen.findByTestId('title-block');
}

const undo = () => screen.getByTestId('btn-undo') as HTMLButtonElement;
const held = () => undo().getAttribute('aria-disabled') === 'true' && !undo().disabled;

describe('the undo button while a reversal waits (SSD-770)', () => {
  it('schema view: dimmed for the time of the wait only', async () => {
    await open();
    act(() => {
      probe.store!.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Z' } });
    });
    act(() => probe.hold!(true));
    expect(held()).toBe(true);
    act(() => probe.hold!(false));
    expect(undo().getAttribute('aria-disabled')).toBeNull();
  });

  it('contracts view: a wait that starts by itself redraws the button', async () => {
    await open();
    fireEvent.click(screen.getByTestId('pick-e1'));
    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { level: 1, name: /^Контракты:/ })).not.toBeNull(),
    );
    await waitFor(() => expect(document.querySelector('.react-flow')).toBeNull());
    await waitFor(() => expect(probe.store!.getState().contracts.kind).toBe('ready'));
    act(() => {
      probe.store!.getState().dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'c1' });
    });
    expect(undo().getAttribute('aria-disabled')).toBeNull();
    act(() => probe.hold!(true));
    expect(held()).toBe(true);
    expect(undo().getAttribute('aria-description')).toBeNull();
    act(() => probe.hold!(false));
    expect(undo().getAttribute('aria-disabled')).toBeNull();
  });
});
