// SSD-872 (tester): the contracts view names the open schema by its record in the project, in the path and in the
// "Start over" question. Expectations come from the scenarios S-1…S-7 of the ticket, never from the code under test.
// S-2 and the first row of S-6 are held by src/features/contracts/schema-name.test.tsx and are not repeated here.
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import type { ContractsBlock, EditorStore } from '@/common/types/editor/store';
import type { Project } from '@/common/types/storage/project';
import type { EditorProvider } from '@/editor';
import {
  DEFAULT_PROJECTS_ROOT,
  SETTINGS_DIR,
  SETTINGS_PATH,
  makePlatform,
} from '@/features/app-context/test-support';
import { ContractsScreen } from '@/features/contracts/contracts-screen';
import { frame, mount, newStore, webApi } from '@/features/contracts/test-support';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { contractsOf } from '@tests/storage/stale-project/support';
import {
  TempDisk,
  CONTRACTS_PATH_X,
  CONTRACTS_PATH_Y,
  calm,
  folder,
  putProject,
  toJsonText,
} from './reopen/support';

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });

const probe: { store: EditorStore | null } = { store: null };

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

beforeAll(() => stubSheetDom());
afterAll(() => {
  vi.unstubAllGlobals();
});
beforeEach(() => {
  probe.store = null;
});
afterEach(() => cleanup());

const DIR = `${DEFAULT_PROJECTS_ROOT}/p`;
const OLD = 'Заказы';
const NEW = 'Оплата';
const LINK = 'Web → API · HTTP';
const CONTRACT = 'GET /of/s_x';

const NODES = [
  ['n_web', 'client', 'Web'],
  ['n_api', 'service', 'API'],
  ['n_jobs', 'queue', 'Jobs'],
  ['n_worker', 'service', 'Worker'],
] as const;
const EDGES = [
  ['e_1', 'http', 'n_web', 'n_api'],
  ['e_2', 'async', 'n_api', 'n_jobs'],
  ['e_3', 'async', 'n_jobs', 'n_worker'],
] as const;

function settle() {
  return act(() => calm());
}

function manifestOf(disk: TempDisk) {
  return folder(disk.inner, DIR).manifest();
}

function putManifest(disk: TempDisk, manifest: Project['manifest']) {
  return disk.inner.writeText(`${DIR}/project.json`, toJsonText(manifest));
}

async function recordName(disk: TempDisk) {
  return (await manifestOf(disk)).schemas.find((entry) => entry.id === CONTRACTS_PATH_X.id)?.name;
}

async function nameRecord(disk: TempDisk, name: string) {
  const manifest = await manifestOf(disk);
  const schemas = manifest.schemas.map((entry) =>
    entry.id === CONTRACTS_PATH_X.id ? { ...entry, name } : entry,
  );

  await putManifest(disk, { ...manifest, schemas });
}

function item() {
  return screen
    .getAllByTestId('schema-item')
    .find((element) => element.dataset['schemaId'] === CONTRACTS_PATH_X.id)!;
}

interface Given {
  autosave?: boolean;
  /** The name in the record of project.json; the schema file says OLD. */
  record?: string;
  /** The text in the place of the contracts file. */
  contracts?: string;
}

/** The application with P open on the second schema of the list, its sheet shown. */
async function openApplication({ autosave = true, record = OLD, contracts }: Given = {}) {
  const disk = new TempDisk();

  await disk.inner.mkdir(SETTINGS_DIR);
  await saveSettings(disk.inner, SETTINGS_PATH, { ...DEFAULT_SETTINGS, autosave, language: 'en' });
  await putProject(disk.inner, DIR);
  const schema = JSON.parse(await disk.inner.readText(`${DIR}/${CONTRACTS_PATH_X.file}`)) as object;

  await disk.inner.writeText(
    `${DIR}/${CONTRACTS_PATH_X.file}`,
    toJsonText({
      ...schema,
      name: OLD,
      nodes: NODES.map(([id, type, name]) => ({ id, type, name })),
      edges: EDGES.map(([id, type, from, to]) => ({
        id,
        type,
        from: { node: from },
        to: { node: to },
        ...(id === 'e_1' ? { contractCount: 1 } : {}),
      })),
      layout: {
        nodes: Object.fromEntries(NODES.map(([id], i) => [id, { x: i * 300, y: 0 }])),
        edges: {},
      },
    }),
  );

  if (contracts !== undefined) {
    await disk.inner.writeText(`${DIR}/${CONTRACTS_PATH_X.contracts}`, contracts);
  }

  const manifest = await manifestOf(disk);

  await putManifest(disk, { ...manifest, schemas: [...manifest.schemas].reverse() });
  await nameRecord(disk, record);
  expect((await manifestOf(disk)).schemas.map((entry) => entry.id)).toEqual([
    CONTRACTS_PATH_Y.id,
    CONTRACTS_PATH_X.id,
  ]);

  render(<App platform={async () => makePlatform(disk)} />);
  await userEvent.click(await screen.findByTestId('project-row'));
  await screen.findByTestId('title-block');
  await userEvent.click(within(item()).getAllByRole('button')[0]!);
  await waitFor(() => {
    expect(item().dataset['active']).toBe('true');
    expect(probe.store!.getState().schema.id).toBe(CONTRACTS_PATH_X.id);
  });
  await settle();

  return disk;
}

/** Types the new name in the left column and presses Enter; everything the disk does not hold has run. */
async function typeName() {
  await userEvent.click(within(item()).getByRole('button', { name: 'Rename' }));
  const field = within(screen.getByTestId('schema-list')).getByRole('textbox');

  await userEvent.clear(field);
  await userEvent.type(field, `${NEW}{Enter}`);
  await settle();
}

async function rename(disk: TempDisk) {
  await typeName();
  expect(await recordName(disk), 'the rename is written').toBe(NEW);
  expect(within(item()).queryByRole('textbox'), 'the field is closed').toBeNull();
}

function nav() {
  return screen.getByRole('navigation', { name: 'Contracts', hidden: true });
}

/** The steps of the path, as the user reads them. */
function path() {
  return nav()
    .textContent!.split('/')
    .map((step) => step.trim());
}

/** The top bar of the sheet and the stamp, when the sheet is shown. */
function sheetSays(name: string) {
  return {
    bar: within(screen.getByRole('banner')).queryByText(name) !== null,
    stamp: screen.getByTestId('title-block').textContent!.includes(name),
  };
}

async function enter(edges: string[] = ['e_1']) {
  act(() => probe.store!.getState().select({ nodes: [], edges }));
  await userEvent.click(await screen.findByTestId('contracts-entry'));
  await screen.findByTestId('contracts-view');
  await settle();
}

async function openContract() {
  const row = (await screen.findAllByTestId('contract-row'))[0]!;

  await userEvent.click(row.querySelector<HTMLElement>('[data-row-key]')!);
  await screen.findByTestId('contract-detail');
}

async function backToSheet(name: string) {
  await userEvent.click(within(nav()).getByRole('button', { name }));
  await screen.findByTestId('title-block');
  expect(screen.queryByTestId('contracts-view')).toBeNull();
}

async function askStartOver() {
  await userEvent.click(await screen.findByRole('button', { name: 'Start over' }));

  return screen.getByRole('dialog');
}

describe('S-1 the path after a rename begins with the new name', () => {
  it.each([
    ['the list of the link', ['e_1'], false, [LINK]],
    ['an open contract of the link', ['e_1'], true, [LINK, CONTRACT]],
    ['the chain through the queue', ['e_2', 'e_3'], false, ['API ⇄ Worker via Jobs']],
  ])('%s', async (_place, edges, opened, rest) => {
    const disk = await openApplication();

    await rename(disk);
    await enter(edges);

    if (opened) {
      await openContract();
    }

    // the contract title has a slash of its own
    expect(nav().textContent!.replace(/^\s*\/\s*/, '')).toBe([NEW, ...rest].join('/'));
    expect(nav().textContent).not.toContain(OLD);
    await backToSheet(NEW);
    expect(sheetSays(NEW)).toEqual({ bar: true, stamp: true });
  });
});

describe('S-3 the name in the file or in the field differs from the record', () => {
  it('the rename was refused on project.json and the field was closed with Esc', async () => {
    const disk = await openApplication();

    disk.failOn('writeText', 'project.json');
    await typeName();
    const field = within(screen.getByTestId('schema-list')).getByRole<HTMLInputElement>('textbox');

    expect(field.value, 'the refused name stays in the field').toBe(NEW);
    fireEvent.keyDown(field, { key: 'Escape' });
    disk.mend();
    await settle();
    expect(await recordName(disk)).toBe(OLD);
    expect(sheetSays(OLD)).toEqual({ bar: true, stamp: true });
    await enter();
    expect(path()[1]).toBe(OLD);
    expect(nav().textContent).not.toContain(NEW);
  });

  it('the file says the old name and the record the new one, nobody renamed', async () => {
    await openApplication({ record: NEW });
    expect(probe.store!.getState().schema.name, 'the document has the name of the file').toBe(OLD);
    expect(sheetSays(NEW)).toEqual({ bar: true, stamp: true });
    await enter();
    expect(path()[1]).toBe(NEW);
    expect(nav().textContent).not.toContain(OLD);
  });
});

describe('S-4 a rename does not become an edit of the sheet', () => {
  it('nothing to undo, nothing unsaved, no write after the rename', async () => {
    const disk = await openApplication({ autosave: false });

    await rename(disk);
    const written = disk.writes();

    expect(written, 'the rename itself is seen by the count').toBeGreaterThan(0);
    await enter();
    await backToSheet(path()[1]!);
    await settle();
    const state = () => {
      const { canUndo, isDirty } = probe.store!.getState();

      return { canUndo, isDirty };
    };

    expect(state()).toEqual({ canUndo: false, isDirty: false });
    expect(disk.writes() - written).toBe(0);
    // control: an edit of the sheet is seen by the same two signs
    act(() => {
      probe.store!.getState().dispatch({ type: 'updateNode', id: 'n_web', patch: { name: 'W' } });
    });
    expect(state()).toEqual({ canUndo: true, isDirty: true });
  });
});

describe('S-5 "Start over" names the schema by its new name', () => {
  it('the contracts file is damaged', async () => {
    const disk = await openApplication({ contracts: '{ broken' });

    await rename(disk);
    await enter();
    const question = await askStartOver();

    expect(question.textContent).toContain(`“${NEW}”`);
    expect(question.textContent).not.toContain(OLD);
  });

  it('the file of another schema: the reason names its owner, the question the open schema', async () => {
    const disk = await openApplication({ contracts: toJsonText(contractsOf(CONTRACTS_PATH_Y.id)) });

    await rename(disk);
    await enter();
    const reason = (await screen.findByTestId('contracts-block-text')).textContent;

    expect(reason).toContain(`“${CONTRACTS_PATH_Y.name}”`);
    expect(reason).not.toContain(NEW);
    const question = await askStartOver();

    expect(question.textContent).toContain(`“${NEW}”`);
    expect(question.textContent).not.toContain(`“${CONTRACTS_PATH_Y.name}”`);
  });
});

describe('S-6 the record gets a new name while the view is open', () => {
  it('the open "Start over" question stays and names the new one, the focus inside', async () => {
    const [nodes, edges] = webApi();
    const block: ContractsBlock = { code: 'corrupt', path: 'schemas/a.contracts.json' };
    const store = newStore([...nodes], [...edges], block);
    const before = store.getState().schema.name; // the record and the document agree until the change
    const selection = { kind: 'edge', edgeId: 'e1' } as const;
    const named = (name: string) => (id: string) => (id === 'sch_1' ? name : undefined);
    const view = mount(store, selection, { schemaNameOf: named(before) });
    const question = await askStartOver();

    expect(question.textContent).toContain(`“${before}”`);
    const focused = document.activeElement;

    expect(question.contains(focused)).toBe(true);

    view.rerender(
      <ContractsScreen
        store={store}
        selection={selection}
        renderFrame={frame}
        onExit={view.onExit}
        onRetry={view.onRetry}
        onStartOver={view.onStartOver}
        onSelectionChange={view.onSelectionChange}
        schemaNameOf={named(NEW)}
      />,
    );

    const trail = screen.getByRole('navigation', { name: 'trail', hidden: true });

    expect(trail.textContent!.split(' / ')[0]).toBe(NEW);
    expect(screen.getByRole('dialog')).toBe(question);
    expect(question.textContent).toContain(`“${NEW}”`);
    expect(question.textContent).not.toContain(before);
    expect(document.activeElement).toBe(focused);
  });
});

describe('S-7 the name was changed in project.json from outside', () => {
  it('the write of a contract brings the new name into the open view', async () => {
    const disk = await openApplication();

    await enter();
    await openContract();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(path()[1]).toBe(OLD);
    await nameRecord(disk, NEW);

    const field = screen.getByRole<HTMLInputElement>('textbox', { name: /^Path/ });

    await userEvent.clear(field);
    await userEvent.type(field, '/edited');
    act(() => field.blur());
    await waitFor(async () =>
      expect(await disk.inner.readText(`${DIR}/${CONTRACTS_PATH_X.contracts}`)).toContain(
        '/edited',
      ),
    );
    await settle();

    expect(path()[1]).toBe(NEW);
    expect(nav().textContent).not.toContain(OLD);
    expect(nav().textContent).toContain('GET /edited');
    expect(screen.getByRole('textbox', { name: /^Path/ })).toBe(field);
    expect(field.value).toBe('/edited');
    expect(await recordName(disk), 'the name on the disk is not turned back').toBe(NEW);
  });
});
