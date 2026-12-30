// SSD-805 (tester), S-4 and S-14: the application itself. The sheet falls while the last changes are not written yet and
// the user goes straight back into the project. The first part of the final save is held while the project is opened
// again: an open that waits only for the write it can see would get past the contracts.
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import type { CloseRequestHandler, Platform } from '@/common/types/app/platform';
import type { CanvasProps } from '@/common/types/canvas/canvas';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorProvider } from '@/editor';
import {
  DEFAULT_PROJECTS_ROOT,
  SETTINGS_DIR,
  SETTINGS_PATH,
  makePlatform,
} from '@/features/app-context/test-support';
import { i18n } from '@/i18n';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { TempDisk, CONTRACTS_PATH_X, arrive, calm, folder, putProject } from './support';

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });

const probe: { store: EditorStore | null; fall: (() => void) | null } = { store: null, fall: null };

vi.mock('@/editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/editor')>();

  return {
    ...original,
    EditorProvider: (props: Parameters<typeof EditorProvider>[0]) => {
      probe.store = props.store;

      return original.EditorProvider(props);
    },
  };
});
vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  return {
    ...original,
    Canvas: (props: CanvasProps) => {
      const [fallen, setFallen] = useState(false);

      probe.fall = () => setFallen(true);

      if (fallen) {
        throw new Error('the sheet fell');
      }

      return <original.Canvas {...props} />;
    },
  };
});

beforeAll(() => stubSheetDom());
afterAll(() => {
  vi.unstubAllGlobals();
});
beforeEach(() => {
  Object.assign(probe, { store: null, fall: null });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const DIR = `${DEFAULT_PROJECTS_ROOT}/p`;

function settle() {
  return act(() => calm());
}

function dispatch(command: unknown) {
  act(() => {
    expect(probe.store!.getState().dispatch(command as EditorCommand)).toMatchObject({ ok: true });
  });
}

function nodesShown() {
  return probe.store!.getState().schema.nodes.map((node) => node.name);
}

function pathsShown() {
  return screen
    .getAllByTestId('contract-row')
    .map((row) => /\/\w+(\/\w+)?/.exec(row.textContent!)?.[0]);
}

async function enterContracts() {
  act(() => probe.store!.getState().select({ nodes: [], edges: ['e_1'] }));
  await userEvent.click(await screen.findByTestId('contracts-entry'));
  await screen.findAllByTestId('contract-row');
}

/** The application with P open, N and C not written yet, the write of the schema file held. */
async function editing(language: 'ru' | 'en' | 'uk' = 'en') {
  const disk = new TempDisk();

  await disk.inner.mkdir(SETTINGS_DIR);
  await saveSettings(disk.inner, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    autosave: true,
    language,
  });
  await putProject(disk.inner, DIR);
  let handler: CloseRequestHandler | null = null;
  const platform: Platform = {
    ...makePlatform(disk),
    onCloseRequested: async (closeHandler) => {
      handler = closeHandler;

      return () => undefined;
    },
  };

  render(<App platform={async () => platform} />);
  await userEvent.click(await screen.findByTestId('project-row'));
  await screen.findByTestId('title-block');
  await enterContracts();
  expect(pathsShown()).toEqual(['/of/s_x']);
  // held from before the edits: the autosave may come to it first
  const schema = disk.hold('writeText', '/x.json', 'temp');

  dispatch({
    type: 'addContract',
    edgeId: 'e_1',
    contract: { id: 'C', form: 'http', method: 'GET', path: '/of/new' },
  });
  const path = screen.getByRole('navigation', { name: i18n.t('contracts.entryLabel') });

  await userEvent.click(within(path).getByRole('button', { name: CONTRACTS_PATH_X.name }));
  await screen.findByTestId('title-block');
  dispatch({
    type: 'addNode',
    args: { id: 'n_N', type: 'service', name: 'N', position: { x: 900, y: 0 } },
  });
  const fall = async () => {
    act(() => probe.fall!());
    expect((await screen.findByRole('alert')).textContent).toContain(i18n.t('app.error.title'));
    probe.store = null;
  };

  return { disk, schema, fall, files: folder(disk.inner, DIR), close: () => handler! };
}

function retry() {
  return userEvent.click(screen.getByText(i18n.t('app.error.retry')));
}

/** The screen of the project while it is being read: no sheet, no list of schemas. */
function loading() {
  return {
    sheet: screen.queryByTestId('title-block') !== null,
    text: document.body.textContent!.includes(i18n.t('editor.screen.loadingProject')),
  };
}

describe('S-14 the user goes back into the project right after the sheet fell', () => {
  it.each([
    ['"Try again"', retry],
    [
      '"Back to projects", then the row of the project',
      async () => {
        await userEvent.click(screen.getByText(i18n.t('common.backToProjects')));
        await userEvent.click(await screen.findByTestId('project-row'));
      },
    ],
  ] as const)('%s', async (_way, back) => {
    const { disk, schema, fall, files } = await editing();
    const contracts = disk.hold('writeText', '/x.contracts.json', 'temp');

    await fall();
    await back();
    await arrive(schema, 'x.json');
    await settle();
    expect(loading()).toEqual({ sheet: false, text: true });

    await act(async () => {
      schema.release();
      await arrive(contracts, 'x.contracts.json');
      await calm();
    });
    expect({ ...loading(), stolen: disk.stolen }).toEqual({ sheet: false, text: true, stolen: [] });

    contracts.release();
    await screen.findByTestId('title-block');
    expect(nodesShown()).toContain('N');
    expect(screen.getByTestId('node-count').textContent).toContain('3');
    await enterContracts();
    expect(pathsShown()).toEqual(['/of/s_x', '/of/new']);
    expect(await files.contracts()).toEqual(['c_1', 'C']);
    expect(disk.stolen).toEqual([]);
    expect(screen.queryByTestId('left-unsaved-dialog')).toBeNull();
  });
});

it('S-4 the contracts are refused: the project opens, and the window says what was not saved and why', async () => {
  const { disk, schema, fall, files } = await editing();

  disk.failOn('writeText', '/x.contracts.json', 1);
  await fall();
  await retry();
  await arrive(schema, 'x.json');
  schema.release();
  await screen.findByTestId('title-block');
  expect(nodesShown()).toContain('N');
  expect(await files.contracts()).toEqual(['c_1']);

  const dialog = (await screen.findByTestId('left-unsaved-dialog')).closest<HTMLElement>(
    '[role=dialog]',
  )!;

  expect(dialog.textContent).toContain('Changes were not saved');
  expect(within(dialog).getByRole('alert').textContent).toContain(
    CONTRACTS_PATH_X.contracts.split('/')[1],
  );
  await userEvent.click(within(dialog).getByRole('button', { name: i18n.t('common.done') }));
  await waitFor(() => expect(screen.queryByTestId('left-unsaved-dialog')).toBeNull());

  dispatch({
    type: 'addNode',
    args: { id: 'n_M', type: 'service', name: 'M', position: { x: 900, y: 200 } },
  });
  await waitFor(async () => expect(await files.nodes()).toEqual(['Of s_x', 'Billing', 'N', 'M']));
  await enterContracts();
  expect(pathsShown()).toEqual(['/of/s_x']);
});

it('the window asked to close meanwhile waits for the contracts and closes without a question', async () => {
  const { disk, schema, fall, files, close } = await editing();
  const contracts = disk.hold('writeText', '/x.contracts.json', 'temp');

  await fall();
  await retry();
  const request = { preventDefault: vi.fn() };
  let closed = false;
  let closing: Promise<void> | null = null;

  await act(async () => {
    closing = close()(request).then(() => {
      closed = true;
    });
    schema.release();
    await arrive(contracts, 'x.contracts.json');
    await calm();
  });
  expect(closed).toBe(false);
  await act(async () => {
    contracts.release();
    await closing;
  });
  expect(request.preventDefault).not.toHaveBeenCalled();
  expect(await files.contracts()).toEqual(['c_1', 'C']);
  expect(await files.nodes()).toContain('N');
  expect(disk.stolen).toEqual([]);
});

// SSD-843 (tester), S-1 and S-2. The texts are those of G-1, word for word, not `i18n.t` (G-4); the reason and the button
// are what the window said before the change of the texts.
const LEFT = {
  ru: {
    title: 'Правки не сохранены',
    text: 'Последние правки не удалось сохранить при выходе из редактора.',
    reason: 'Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: ',
    done: 'Готово',
  },
  en: {
    title: 'Changes were not saved',
    text: 'The last changes could not be saved when you left the editor.',
    reason: 'Check that the folder is writable and try again. File: ',
    done: 'Done',
  },
  uk: {
    title: 'Зміни не збережено',
    text: 'Останні зміни не вдалося зберегти під час виходу з редактора.',
    reason: 'Перевірте, що тека доступна для запису, і спробуйте ще раз. Файл: ',
    done: 'Готово',
  },
} as const;

async function expectLeftWindow(language: keyof typeof LEFT, file: string) {
  const want = LEFT[language];
  const text = await screen.findByTestId('left-unsaved-dialog');
  const dialog = text.closest<HTMLElement>('[role=dialog]')!;

  // the reason and the button first: on the version before the change they already hold
  expect(within(dialog).getByRole('alert').textContent).toBe(`${want.reason}${DIR}/${file}`);
  expect(within(dialog).getByRole('button', { name: want.done })).toBeTruthy();
  expect(within(dialog).getByRole('heading').textContent).toBe(want.title);
  expect(text.textContent).toBe(want.text);
}

describe('SSD-843 the window about the changes that were not saved', () => {
  it.each(['ru', 'en', 'uk'] as const)(
    'S-1 %s: only the contracts are refused, the window speaks of the changes',
    async (language) => {
      const { disk, schema, fall, files } = await editing(language);

      disk.failOn('writeText', '/x.contracts.json', 1);
      await fall();
      await retry();
      await arrive(schema, 'x.json');
      schema.release();
      await screen.findByTestId('title-block');
      expect(nodesShown()).toContain('N');
      expect(await files.contracts()).toEqual(['c_1']);
      await expectLeftWindow(language, CONTRACTS_PATH_X.contracts);
    },
  );

  it.each([
    ['the schema file', ['/x.json'], CONTRACTS_PATH_X.file],
    // the reason and the path are those of the refused sheet (SSD-943, FR-2)
    ['both files', ['/x.json', '/x.contracts.json'], CONTRACTS_PATH_X.file],
  ] as const)('S-2 ru: %s refused, the same text', async (_what, refused, named) => {
    const { disk, schema, fall, files } = await editing('ru');

    await fall();
    await retry();
    await arrive(schema, 'x.json');

    // refused from the write that is held on: the later ones are refused before they start
    for (const path of refused) {
      disk.failOn('writeText', path);
    }

    schema.fail();
    await screen.findByTestId('title-block');
    await expectLeftWindow('ru', named);
    expect(await files.nodes()).not.toContain('N');
  });
});
