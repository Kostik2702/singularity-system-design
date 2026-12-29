import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '../../../common/types/editor/store';
import type { ExportDialogProps } from '../../../common/types/features/export/export-dialog';
import type { ContractsFile } from '../../../common/types/model/contracts/contracts-file';
import { EditorProvider, useEditor } from '../../../editor';
import { initI18n } from '../../../i18n';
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
import { AppContextProvider } from '../../app-context';
import { fakeAppContext } from '../../app-context/test-support';
import { EditorScreen } from './editor-screen';

// What the export dialog was given: the wiring of the source of the contracts (3.6), in both views.
const seen: { store: EditorStore | null; dialog: ExportDialogProps | null } = {
  store: null,
  dialog: null,
};

vi.mock('../../export', () => ({
  ExportDialog: (props: ExportDialogProps) => {
    seen.dialog = props;

    return null;
  },
}));
vi.mock('../../../canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../canvas')>();

  function Canvas() {
    const select = useEditor((state) => state.select);

    return (
      <button data-testid="pick-e1" onClick={() => select({ nodes: [], edges: ['e1'] })}>
        e1
      </button>
    );
  }

  return { ...original, Canvas };
});
vi.mock('../../../editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../editor')>();

  return {
    ...original,
    EditorProvider: (props: Parameters<typeof EditorProvider>[0]) => {
      seen.store = props.store;

      return original.EditorProvider(props);
    },
  };
});

beforeAll(() => initI18n('en'));
beforeEach(() => {
  seen.store = null;
  seen.dialog = null;
});
afterEach(cleanup);

async function open() {
  const storage = new MemoryStorage();
  let project = unwrap(await createProject(storage, '/p', 'Chat'));
  const added = unwrap(await createSchema(storage, project, 'Alpha'));

  project = added.project;
  const schema = blankSchema({
    id: added.schema.id,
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

  project = unwrap(await saveSchema(storage, project, schema));
  const onDisk: ContractsFile = {
    formatVersion: 1,
    schemaId: added.schema.id,
    edges: { e1: [{ id: 'c1', form: 'http', method: 'GET', path: '/x', title: 'On disk' }] },
  } as ContractsFile;

  await storage.writeText(
    storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file)),
    serializeContracts(onDisk),
  );
  render(
    <AppContextProvider value={fakeAppContext({ storage })}>
      <EditorScreen dir={project.dir} onBack={vi.fn()} />
    </AppContextProvider>,
  );
  await screen.findByTestId('btn-export');
}

const titleOf = async () => {
  // the code of the window comes with its first opening
  await waitFor(() => expect(seen.dialog?.open).toBe(true));
  const read = seen.dialog?.readContracts;

  if (read === undefined) {
    throw new Error('the export dialog got no source of contracts');
  }

  const result = await read();

  if (!result.ok) {
    throw new Error(`read failed: ${result.error.code}`);
  }

  const contract = result.value?.edges.e1?.[0] as { title?: string } | undefined;

  return contract?.title;
};

describe('the export dialog gets the contracts of the open schema in both views (3.6)', () => {
  it('schema view: the contracts file, read around the store', async () => {
    await open();
    fireEvent.click(screen.getByTestId('btn-export'));
    expect(await titleOf()).toBe('On disk');
  });

  it('contracts view: the unsaved edit of the open document (S-17.13)', async () => {
    await open();
    fireEvent.click(screen.getByTestId('pick-e1'));
    fireEvent.click(screen.getByTestId('contracts-entry'));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { level: 1, name: /^Contracts:/ })).not.toBeNull(),
    );
    seen.store!.getState().dispatch({
      type: 'setContractValue',
      edgeId: 'e1',
      contractId: 'c1',
      path: ['title'],
      value: 'Edited, unsaved',
    });
    fireEvent.click(screen.getByTestId('btn-export'));
    expect(await titleOf()).toBe('Edited, unsaved');
  });
});
