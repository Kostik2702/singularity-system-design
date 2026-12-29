// SSD-549 (CT-T5/CT-T6): the switch between the schema view and the contracts view, through the whole EditorScreen.
// Witnesses carried over from the check of SSD-545 (M10, M12, M13) and the test of the tone of the "!" pill (M6).
// Expectations are typed by hand: the tone from docs/contracts/ux.md 2.5 / 3.x ("danger"; "warning" for a file of a newer
// version), the viewport, the focus and Ctrl+S from FR-119, FR-06 and FR-101 - never read from the code under test.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasProps } from '../../../src/common/types/canvas/canvas';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { Project } from '../../../src/common/types/storage/project';
import { EditorProvider, useEditor } from '../../../src/editor';
import { initI18n } from '../../../src/i18n';
import { blankSchema } from '../../../src/model/fixtures';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { serializeContracts } from '../../../src/storage/serialization';
import {
  contractsFileOf,
  createProject,
  createSchema,
  saveSchema,
} from '../../../src/storage/projects';
import { unwrap } from '../../../src/storage/testing/results';
import { ScriptedStorage } from '../../../src/storage/testing/scripted-storage';
import { AppContextProvider } from '../../../src/features/app-context';
import { fakeAppContext } from '../../../src/features/app-context/test-support';
import { EditorScreen } from '../../../src/features/editor/screen/editor-screen';

type Viewport = { x: number; y: number; zoom: number };
// What `Canvas` was given each time it was drawn, and the viewport the sheet reports at the moment of the entry.
const probe: {
  store: EditorStore | null;
  viewports: (CanvasProps['initialViewport'] | undefined)[];
  current: Viewport;
} = { store: null, viewports: [], current: { x: 0, y: 0, zoom: 1 } };

vi.mock('../../../src/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/canvas')>();

  function Canvas(props: CanvasProps) {
    useEffect(() => {
      probe.viewports.push(props.initialViewport);
    }, [props.initialViewport]);
    const select = useEditor((state) => state.select);

    return (
      <div data-testid="canvas" className="react-flow">
        <button data-testid="pick-e1" onClick={() => select({ nodes: [], edges: ['e1'] })} />
      </div>
    );
  }

  return {
    ...original,
    Canvas,
    useCanvasApi: () => ({ ...original.useCanvasApi(), getViewport: () => probe.current }),
  };
});
vi.mock('../../../src/editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/editor')>();

  return {
    ...original,
    EditorProvider: (props: Parameters<typeof EditorProvider>[0]) => {
      probe.store = props.store;

      return original.EditorProvider(props);
    },
  };
});

beforeAll(() => initI18n('en'));
beforeEach(() => {
  probe.store = null;
  probe.viewports = [];
  probe.current = { x: 0, y: 0, zoom: 1 };
});
afterEach(cleanup);

const NOW = () => new Date(2020, 0, 2, 12);

/** Alpha with one http edge e1 (a -> b) that promises one contract; `c` is the text at the contracts path. */
async function open(c?: string) {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(await createProject(storage, '/p', 'Chat', { now: NOW }));
  const first = unwrap(await createSchema(storage, project, 'Alpha', { now: NOW }));

  project = first.project;
  const schemaId = first.schema.id;
  const schema = blankSchema({
    id: schemaId,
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

  project = unwrap(await saveSchema(storage, project, schema, { now: NOW }));
  const cPath = storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file));

  await storage.writeText(
    cPath,
    c ??
      serializeContracts({
        formatVersion: 1,
        schemaId,
        edges: { e1: [{ id: 'c1', form: 'http', method: 'GET', path: '/x' }] },
      } as never),
  );
  render(
    <AppContextProvider
      value={fakeAppContext({
        storage,
        settings: { ...fakeAppContext().settings, autosave: false },
      })}
    >
      <EditorScreen dir={project.dir} onBack={vi.fn()} />
    </AppContextProvider>,
  );
  await screen.findByTestId('title-block');

  return { storage, cPath, schemaId, store: () => probe.store! };
}

const pickE1 = () => fireEvent.click(screen.getByTestId('pick-e1'));
const entry = () => screen.getByTestId('contracts-entry');
const sheet = () => document.querySelector('.react-flow');
const inContracts = () => screen.queryByRole('heading', { level: 1, name: /^Contracts:/ });

async function enter() {
  fireEvent.click(entry());
  await waitFor(() => expect(inContracts()).not.toBeNull());
  await waitFor(() => expect(sheet()).toBeNull());
}

async function back() {
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(sheet()).not.toBeNull());
}

const editTitle = (store: EditorStore) =>
  store.getState().dispatch({
    type: 'setContractValue',
    edgeId: 'e1',
    contractId: 'c1',
    path: ['title'],
    value: 'edited',
  });

describe('M6: the tone of the "!" pill of a blocked entry button (ux.md: danger; warning for a newer version)', () => {
  it('control: a readable file gives the number and no "!"', async () => {
    await open();
    pickE1();
    await enter();
    await back();
    pickE1();
    const pill = screen.getByTestId('contracts-entry-count');

    expect(pill.textContent).toBe('1');
    expect(pill.getAttribute('data-tone')).not.toBe('danger');
    expect(pill.getAttribute('data-tone')).not.toBe('warning');
  });
  it.each([
    ['a damaged file', '{,"formatVersion":1}', 'danger'],
    ['a file that is not a contracts document', '[]', 'danger'],
  ])('%s: "!" in danger', async (_label, raw, tone) => {
    await open(raw);
    pickE1();
    await enter();
    await back();
    pickE1();
    const pill = await screen.findByText('!', {
      selector: '[data-testid="contracts-entry-count"]',
    });

    expect(pill.getAttribute('data-tone')).toBe(tone);
  });
  it('a file of a newer version: "!" in warning', async () => {
    await open(JSON.stringify({ formatVersion: 2, schemaId: 'x', edges: {} }));
    pickE1();
    await enter();
    await back();
    pickE1();
    const pill = await screen.findByText('!', {
      selector: '[data-testid="contracts-entry-count"]',
    });

    expect(pill.getAttribute('data-tone')).toBe('warning');
  });
});

describe('M10: the way back gives the viewport of the LAST entry (FR-06)', () => {
  it('enter at one viewport, back, move, enter again: the second return gives the second viewport', async () => {
    await open();
    probe.current = { x: 12, y: 34, zoom: 1.5 };
    pickE1();
    await enter();
    await back();
    expect(probe.viewports.at(-1)).toEqual({ x: 12, y: 34, zoom: 1.5 });
    probe.current = { x: -70, y: 5, zoom: 0.5 };
    await enter();
    await back();
    expect(probe.viewports.at(-1)).toEqual({ x: -70, y: 5, zoom: 0.5 });
  });
});

describe('M12: the entry button takes the focus on EVERY return (FR-119)', () => {
  it('first and second return both focus the button', async () => {
    await open();
    pickE1();

    for (let round = 1; round <= 3; round++) {
      await enter();
      await back();
      await waitFor(() => expect(document.activeElement).toBe(entry()), { timeout: 1000 });
      (document.activeElement as HTMLElement).blur();
      expect(document.activeElement).toBe(document.body);
    }
  });
});

describe('M13: Ctrl+S in the contracts view (FR-101)', () => {
  it('writes C, keeps the view and the focus; a plain "s" writes nothing', async () => {
    const w = await open();

    pickE1();
    await enter();
    editTitle(w.store());
    const read = async () =>
      JSON.parse(await w.storage.readText(w.cPath)).edges.e1[0].title as string | undefined;
    const save = screen.getByTestId('btn-save');

    save.focus();
    fireEvent.keyDown(save, { key: 's', code: 'KeyS' });
    expect(await read()).toBeUndefined();
    fireEvent.keyDown(save, { key: 's', code: 'KeyS', ctrlKey: true });
    await waitFor(async () => expect(await read()).toBe('edited'));
    expect(inContracts()).not.toBeNull();
    expect(document.activeElement).toBe(save);
  });
});
