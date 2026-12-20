import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorProvider, useEditor, type EditorStore } from '../../../editor';
import { initI18n } from '../../../i18n';
import type { ContractsFile } from '../../../model/contracts';
import { blankSchema } from '../../../model/fixtures';
import { MemoryStorage } from '../../../storage/adapters/memory/memory-storage';
import { serializeContracts } from '../../../storage/serialization';
import {
  contractsFileOf,
  createProject,
  createSchema,
  saveSchema,
} from '../../../storage/projects';
import { unwrap } from '../../../storage/testing/results';
import { ScriptedStorage } from '../../../storage/testing/scripted-storage';
import { AppContextProvider } from '../../app-context';
import { fakeAppContext } from '../../app-context/test-support';
import { EditorScreen } from './editor-screen';

// FR-85: the schema view says what it undid or redid when the step was the reversal of an edge.
const probe: { store: EditorStore | null } = { store: null };

vi.mock('../../../canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../canvas')>();
  function Canvas() {
    const select = useEditor((state) => state.select);
    return (
      <div data-testid="canvas" className="react-flow">
        {['e1', 'e4'].map((id) => (
          <button
            key={id}
            data-testid={`pick-${id}`}
            onClick={() => select({ nodes: [], edges: [id] })}
          />
        ))}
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

beforeAll(() => initI18n('ru'));
beforeEach(() => {
  probe.store = null;
});
afterEach(cleanup);

const NOW = () => new Date(2020, 0, 2, 12);

async function open() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(await createProject(storage, '/p', 'Chat', { now: NOW }));
  const first = unwrap(await createSchema(storage, created, 'Alpha', { now: NOW }));
  const schema = blankSchema({
    id: first.schema.id,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'service', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
      { id: 'c', type: 'service', name: 'C' },
    ],
    edges: [
      { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 1 },
      { id: 'e4', type: 'http', from: { node: 'b' }, to: { node: 'c' } },
    ],
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 200, y: 0 } },
      edges: { e1: { waypoints: [] }, e4: { waypoints: [] } },
    },
  });
  const project = unwrap(await saveSchema(storage, first.project, schema, { now: NOW }));
  const file: ContractsFile = {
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

/** Reverses the edge in the contracts view (the contracts are read there), then goes back to the schema view. */
async function reverseThroughView(id: string) {
  fireEvent.click(screen.getByTestId(`pick-${id}`));
  fireEvent.click(screen.getByTestId('contracts-entry'));
  // as the neighbours do: the view is up (its heading) and the sheet is taken down before any key is sent to it
  await waitFor(() =>
    expect(screen.queryByRole('heading', { level: 1, name: /^Контракты:/ })).not.toBeNull(),
  );
  await waitFor(() => expect(document.querySelector('.react-flow')).toBeNull());
  await waitFor(() => expect(probe.store!.getState().contracts.kind).toBe('ready'));
  let result: unknown;
  act(() => {
    result = probe.store!.getState().dispatch({ type: 'reverseEdge', id } as never);
  });
  expect(result).toMatchObject({ ok: true });
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(document.querySelector('.react-flow')).not.toBeNull());
}

const status = () => screen.getByTestId('frame-status').textContent;

describe('SessionView: undo and redo of the reversal of an edge (FR-85)', () => {
  it('the undo says "back to" the arrow it returned, the redo "now" the arrow it made', async () => {
    await open();
    await reverseThroughView('e1');
    expect(probe.store!.getState().undoScope).toEqual({ kind: 'reversal', edges: ['e1'] });
    expect(status()).toBe('');
    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(status()).toBe('Отменено: разворот связи, снова A → B');
    fireEvent.click(screen.getByTestId('btn-redo'));
    expect(status()).toBe('Повторено: разворот связи, теперь B → A');
  });

  it('a reversal of an edge with no contracts is a step of the schema: its undo says nothing', async () => {
    await open();
    await reverseThroughView('e4');
    expect(probe.store!.getState().undoScope).toMatchObject({ kind: 'schema' });
    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(probe.store!.getState().canUndo).toBe(false);
    expect(status()).toBe('');
  });
});
