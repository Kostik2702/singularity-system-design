// The bar that tells how many `layout` entries of nothing were left out when a schema opened, over a storage in memory.
// A repeated edge and a language switch are in tests/e2e/save/orphan-layout.spec.ts.
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import { stubSheetDom } from '@/canvas/testing/fixtures-dom';
import type { Platform } from '@/common/types/app/platform';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorProvider } from '@/editor';
import {
  SETTINGS_DIR,
  SETTINGS_PATH,
  makePlatform,
  saveStatusState,
} from '@/features/app-context/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { setLanguage } from '@/i18n';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { Tap, ok } from '@tests/storage/stale-project/support';
import type { Language } from '@/common/types/i18n/languages';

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

afterEach(cleanup);

const CLOSE: Record<Language, string> = { ru: 'Закрыть', en: 'Dismiss', uk: 'Закрити' };

/** What one schema file holds besides two nodes and an edge. */
interface Extra {
  nodes?: string[];
  edges?: string[];
  noteEdges?: number;
  isEmpty?: boolean;
  isUnplaced?: boolean;
}

/** The parts of a schema file: nodes, edges, the places of nodes and the routes of edges. */
interface Sheet {
  nodes: object[];
  edges: object[];
  places: [string, string][];
  routes: [string, string][];
}

function twoNodes({ isUnplaced }: Extra): Sheet {
  const places: [string, string][] = [['n_1', '{"x":0,"y":0}']];

  if (!isUnplaced) {
    places.push(['n_2', '{"x":400,"y":0}']);
  }

  return {
    nodes: [
      { id: 'n_1', type: 'client', name: 'One' },
      { id: 'n_2', type: 'service', name: 'Two' },
    ],
    edges: [{ id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_2' } }],
    places,
    routes: [],
  };
}

function body(raw: Record<string, unknown>, extra: Extra): string {
  const sheet = extra.isEmpty ? { nodes: [], edges: [], places: [], routes: [] } : twoNodes(extra);
  const { nodes, edges, places, routes }: Sheet = sheet;

  if (extra.noteEdges) {
    nodes.push({ id: 'n_note', type: 'note', name: 'Memo' });
    places.push(['n_note', '{"x":0,"y":300}']);

    for (let i = 0; i < extra.noteEdges; i += 1) {
      edges.push({ id: `e_n${i}`, type: 'http', from: { node: 'n_1' }, to: { node: 'n_note' } });
      routes.push([`e_n${i}`, '{"waypoints":[]}']);
    }
  }

  for (const id of extra.nodes ?? []) {
    places.push([id, '{"x":1,"y":1}']);
  }

  for (const id of extra.edges ?? []) {
    routes.push([id, '{"waypoints":[]}']);
  }

  // By hand: an object literal would lose a key `__proto__`
  const record = (of: [string, string][]) =>
    `{${of.map(([key, value]) => `"${key}":${value}`).join(',')}}`;

  return JSON.stringify({ ...raw, nodes, edges, layout: 'LAYOUT' }).replace(
    '"LAYOUT"',
    `{"nodes":${record(places)},"edges":${record(routes)}}`,
  );
}

const TWO: Extra = { nodes: ['gone'], edges: ['lost'] };

interface Options {
  language?: Language;
  autosave?: boolean;
  /** Before the project is entered. */
  before?: (tap: Tap) => void;
}

/** The project «Shop» with the schemas in this order, entered: the first one opens. */
async function open(
  schemas: Record<string, Extra>,
  { language = 'ru', autosave = false, before }: Options = {},
) {
  const inner = new MemoryStorage();
  let project = ok(await createProject(inner, { root: '/projects', name: 'Shop' }));
  const paths: Record<string, string> = {};

  for (const [name, extra] of Object.entries(schemas)) {
    const made = ok(await createSchema({ adapter: inner, project }, name));

    project = made.project;
    const entry = project.manifest.schemas.at(-1)!;
    const path = inner.join(project.dir, ...entry.file.split('/'));

    paths[name] = path;
    const raw = JSON.parse(await inner.readText(path)) as Record<string, unknown>;

    await inner.writeText(path, body(raw, extra));
  }

  await inner.mkdir(SETTINGS_DIR);
  await saveSettings(inner, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    autosave,
    language,
    projectsRoot: '/projects',
  });
  const tap = new Tap(inner);
  const platform: Platform = {
    ...makePlatform(tap),
    onCloseRequested: async () => () => undefined,
  };

  render(<App platform={async () => platform} />);
  await screen.findAllByTestId('project-row');
  const user = userEvent.setup();

  before?.(tap);
  await user.click(screen.getByTestId('project-row'));
  await screen.findByTestId('schema-list');

  return { inner, tap, user, paths, manifest: inner.join(project.dir, 'project.json') };
}

type Stage = Awaited<ReturnType<typeof open>>;

function item(name: string) {
  return screen
    .getAllByTestId('schema-item')
    .find((one) => within(one).getAllByRole('button')[0]!.textContent === name)!;
}

async function active(name: string) {
  await waitFor(() => expect(item(name).dataset['active']).toBe('true'));
  await screen.findByTestId('title-block');
}

async function pick(stage: Stage, name: string) {
  await stage.user.click(within(item(name)).getAllByRole('button')[0]!);
  await active(name);
}

function shown(one: Element) {
  return one.closest('[hidden]') === null;
}

/** The yellow bars on the screen, top to bottom. */
function yellow(): HTMLElement[] {
  return screen
    .queryAllByTestId('warning-bars')
    .filter(shown)
    .flatMap((area) => [...area.querySelectorAll<HTMLElement>('[role=status]')]);
}

function texts() {
  return yellow().map((bar) => bar.textContent!);
}

const RECORDS = /(убран[аыо]|removed|прибрано) \d+ (запис|saved position)/;
const NOTES = /removed \d+ edges? attached|(убран[аыо]) \d+ (связь|связи|связей)/;

function records() {
  return texts().filter((text) => RECORDS.test(text));
}

function red() {
  return screen
    .queryAllByRole('alert')
    .filter(shown)
    .map((one) => one.textContent!);
}

async function close(stage: Stage, match: RegExp, language: Language = 'ru') {
  const bar = yellow().find((one) => match.test(one.textContent!))!;

  await stage.user.click(within(bar).getByRole('button', { name: CLOSE[language] }));
}

async function rename(stage: Stage, from: string, to: string) {
  await stage.user.click(within(item(from)).getByRole('button', { name: 'Переименовать' }));
  const field = screen.getByRole('textbox', { name: 'Название схемы' });

  await stage.user.clear(field);
  await stage.user.type(field, `${to}{Enter}`);
  await waitFor(() => expect(item(to)).toBeTruthy());
  await waitFor(() => expect(screen.queryByTestId('schema-name-editor')).toBeNull());
}

async function create(stage: Stage, name: string) {
  await stage.user.click(screen.getByTestId('create-schema'));
  const field = screen.getByRole('textbox', { name: 'Название схемы' });

  await stage.user.clear(field);
  await stage.user.type(field, `${name}{Enter}`);
}

async function remove(stage: Stage, name: string) {
  const row = item(name);

  await stage.user.click(within(row).getByRole('button', { name: 'Удалить схему' }));
  const dialog = await screen.findByRole('dialog');

  await stage.user.click(within(dialog).getByRole('button', { name: 'Удалить' }));
  await waitFor(() =>
    expect(screen.queryAllByTestId('schema-item').some((one) => one === row)).toBe(false),
  );
}

function move() {
  act(() => {
    expect(
      probe.store!.getState().dispatch({
        type: 'moveNodes',
        moves: [{ id: 'n_1', x: 40, y: 80 }],
      } as EditorCommand),
    ).toMatchObject({ ok: true });
  });
}

async function leave(stage: Stage) {
  await stage.user.click(screen.getByTestId('btn-back'));
  await screen.findAllByTestId('project-row');
}

interface Counted {
  nodes: number;
  edges: number;
  language: Language;
  text: string;
}

describe('S-1 the bar names the number of entries', () => {
  const ids = (count: number, prefix: string) =>
    Array.from({ length: count }, (_, i) => `${prefix}${i}`);

  const COUNTED: Counted[] = [
    { nodes: 1, edges: 0, language: 'ru', text: 'убрана 1 запись ' },
    { nodes: 1, edges: 1, language: 'ru', text: 'убраны 2 записи ' },
    { nodes: 3, edges: 2, language: 'ru', text: 'убрано 5 записей ' },
    { nodes: 1, edges: 0, language: 'uk', text: 'прибрано 1 запис ' },
    { nodes: 0, edges: 2, language: 'uk', text: 'прибрано 2 записи ' },
    { nodes: 3, edges: 2, language: 'uk', text: 'прибрано 5 записів ' },
    { nodes: 0, edges: 1, language: 'en', text: 'removed 1 saved position ' },
    { nodes: 2, edges: 0, language: 'en', text: 'removed 2 saved positions ' },
    { nodes: 3, edges: 2, language: 'en', text: 'removed 5 saved positions ' },
  ];

  for (const { nodes, edges, language, text } of COUNTED) {
    it(`${nodes} node + ${edges} edge entries, ${language}: «${text}»`, async () => {
      // The same id in both sections on the row 1+1
      await open({ X: { nodes: ids(nodes, 'gone'), edges: ids(edges, 'gone') } }, { language });
      await active('X');
      expect(texts()).toEqual([expect.stringContaining(text)]);
      const bar = yellow()[0]!;

      expect(bar.className).toContain('border-warning');
      expect(bar.querySelectorAll('svg')).toHaveLength(2);
      expect(within(bar).getByRole('button', { name: CLOSE[language] })).toBeTruthy();
      expect(red()).toEqual([]);
    });
  }
});

describe('S-2 other actions do not wipe the bar', () => {
  const stands = () => expect(records()).toEqual([expect.stringContaining('убраны 2 записи')]);
  const start = async () => {
    const stage = await open({ X: TWO, Y: {} });

    await active('X');
    stands();

    return stage;
  };

  it('Y is renamed', async () => {
    const stage = await start();

    await rename(stage, 'Y', 'Y2');
    stands();
    expect([texts().length, red()]).toEqual([1, []]);
  });

  it('X itself is renamed', async () => {
    const stage = await start();

    await rename(stage, 'X', 'X2');
    stands();
    expect([texts().length, red()]).toEqual([1, []]);
  });

  it('a schema is created and the storage refuses', async () => {
    const stage = await start();

    stage.tap.break('writeText', '.json');
    stage.tap.break('writeBytes', '.json');
    await create(stage, 'New');
    await waitFor(() => expect(red().join()).toContain('Не удалось создать'));
    stands();
  });

  it('Y is clicked and its file cannot be read', async () => {
    const stage = await start();

    stage.tap.break('readText', stage.paths['Y']!);
    await stage.user.click(within(item('Y')).getAllByRole('button')[0]!);
    await waitFor(() => expect(red()).toHaveLength(1));
    expect(red()[0]).toContain('Y');
    await active('X');
    stands();
  });

  it('X is edited, Y clicked, the answer is «Отмена»', async () => {
    const stage = await start();

    move();
    await stage.user.click(within(item('Y')).getAllByRole('button')[0]!);
    const dialog = await screen.findByRole('dialog');

    await stage.user.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    await active('X');
    stands();
    expect([texts().length, red()]).toEqual([1, []]);
  });

  it('X is edited and the writing fails', async () => {
    const stage = await start();

    stage.tap.break('writeText', '.json');
    stage.tap.break('writeBytes', '.json');
    move();
    await stage.user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(saveStatusState()).toBe('error'));
    stands();
    expect(red().join()).toContain('Не удалось сохранить');
  });

  it('the contracts view and back', async () => {
    const stage = await start();

    act(() => probe.store!.getState().select({ nodes: [], edges: ['e_1'] }));
    await stage.user.click(await screen.findByTestId('contracts-entry'));
    await screen.findByTestId('contracts-view');
    await screen.findByRole('button', { name: 'К схеме' });
    stands();
    await stage.user.click(screen.getByRole('button', { name: 'К схеме' }));
    await waitFor(() => expect(screen.queryByTestId('contracts-view')).toBeNull());
    stands();
  });

  it('the language is switched to en', async () => {
    await start();

    await act(async () => {
      await setLanguage('en');
    });

    expect(texts()).toEqual([expect.stringContaining('removed 2 saved positions')]);
  });

  it('X is taken out of project.json from outside, then Y is renamed (SSD-835)', async () => {
    const stage = await start();
    const raw = JSON.parse(await stage.inner.readText(stage.manifest)) as {
      schemas: { name: string }[];
    };

    raw.schemas = raw.schemas.filter((one) => one.name !== 'X');
    await stage.inner.writeText(stage.manifest, JSON.stringify(raw));
    await stage.inner.remove(stage.paths['X']!);
    await rename(stage, 'Y', 'Y2');
    await waitFor(() => expect(texts()).toHaveLength(2));
    stands();
    // The bar of the lost schema is the lower one
    expect(RECORDS.test(texts()[0]!)).toBe(true);
  });
});

it('S-3 edges at a note and entries of nothing: two bars, a third message, one cross', async () => {
  const stage = await open({ X: { noteEdges: 2, nodes: ['a', 'b'], edges: ['c'] }, Y: {} });

  await active('X');
  const both = [
    expect.stringContaining('убраны 2 связи'),
    expect.stringContaining('убраны 3 записи'),
  ];

  expect(texts()).toEqual(both);
  stage.tap.break('writeText', '.json');
  stage.tap.break('writeBytes', '.json');
  await create(stage, 'New');
  await waitFor(() => expect(red().join()).toContain('Не удалось создать'));
  expect(texts()).toEqual(both);
  await close(stage, NOTES);
  expect(texts()).toEqual([both[1]]);
  expect(red().join()).toContain('Не удалось создать');
});

it('S-4 a refusal that came while the first schema was being read stays beside the bar', async () => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stage = await open(
    { X: TWO, Y: {} },
    {
      before: (tap) => {
        tap.before({ op: 'readText', ends: '.json', nth: 1 }, () => undefined);
        const read = tap.readText.bind(tap);

        tap.readText = async (path) => {
          const text = await read(path);
          const doc = JSON.parse(text) as { name?: string; nodes?: unknown };

          if (doc.name === 'X' && doc.nodes) {
            await gate;
          }

          return text;
        };
      },
    },
  );

  stage.tap.break('readText', stage.paths['Y']!);
  await stage.user.click(within(item('Y')).getAllByRole('button')[0]!);
  await waitFor(() => expect(red()).toHaveLength(1));
  expect(screen.queryByTestId('title-block')).toBeNull();
  release();
  await active('X');
  expect(red()).toHaveLength(1);
  expect(records()).toEqual([expect.stringContaining('убраны 2 записи')]);
});

describe('S-5 the bar does not go to another schema', () => {
  const start = async (schemas: Record<string, Extra>) => {
    const stage = await open(schemas);

    await active('X');
    expect(records()).toHaveLength(1);

    return stage;
  };

  it('Y is opened', async () => {
    const stage = await start({ X: TWO, Y: {} });

    await pick(stage, 'Y');
    expect(records()).toEqual([]);
  });

  it('a new schema is created', async () => {
    const stage = await start({ X: TWO, Y: {} });

    await create(stage, 'New');
    await active('New');
    expect(records()).toEqual([]);
  });

  it('X is deleted and Y opens by itself', async () => {
    const stage = await start({ X: TWO, Y: {} });

    await remove(stage, 'X');
    await active('Y');
    expect(records()).toEqual([]);
  });

  it('X is deleted, the neighbour has five entries: one bar with 5', async () => {
    const stage = await start({ X: TWO, Y: { nodes: ['a', 'b', 'c'], edges: ['d', 'f'] } });

    await remove(stage, 'X');
    await active('Y');
    expect(records()).toEqual([expect.stringContaining('убрано 5 записей')]);
  });

  it('X is deleted, no other schema', async () => {
    const stage = await start({ X: TWO });

    await remove(stage, 'X');
    await waitFor(() => expect(screen.queryByTestId('title-block')).toBeNull());
    expect(records()).toEqual([]);
  });
});

it('S-6 a closed bar is not returned by a click on the open schema, and is by a new opening', async () => {
  const stage = await open({ X: TWO, Y: {} });

  await active('X');
  await close(stage, RECORDS);
  expect(records()).toEqual([]);
  await pick(stage, 'X');
  expect(records()).toEqual([]);
  await pick(stage, 'Y');
  await pick(stage, 'X');
  expect(records()).toEqual([expect.stringContaining('убраны 2 записи')]);
  // The list of projects and back is a new opening too
  await leave(stage);
  await stage.user.click(screen.getByTestId('project-row'));
  await active('X');
  expect(records()).toHaveLength(1);
});

it.each([true, false])(
  'S-7 removed entries are no edit, autosave %s: saved, no undo, no question, not written',
  async (autosave) => {
    const stage = await open({ X: TWO }, { autosave });

    await active('X');
    const before = await stage.inner.readText(stage.paths['X']!);

    await close(stage, RECORDS);
    expect(saveStatusState()).toBe('saved');
    const undo = screen.getByTestId('btn-undo');

    expect(
      undo.hasAttribute('disabled') || undo.getAttribute('aria-disabled') === 'true',
      undo.outerHTML,
    ).toBe(true);
    await leave(stage);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await stage.inner.readText(stage.paths['X']!)).toBe(before);
    expect(
      stage.tap.log.filter((call) => call.op.startsWith('write') && call.path === stage.paths['X']),
    ).toEqual([]);
  },
);

it.each(['a node is moved and saved', 'X is renamed, no edits'])(
  'S-8 after %s the bar does not come again',
  async (how) => {
    const stage = await open({ X: TWO, Y: {} });

    await active('X');
    expect(records()).toHaveLength(1);
    const isMoved = how.startsWith('a node');

    if (isMoved) {
      move();
      await stage.user.keyboard('{Control>}s{/Control}');
      await waitFor(() => expect(saveStatusState()).toBe('saved'));
    } else {
      await rename(stage, 'X', 'X2');
    }

    const name = isMoved ? 'X' : 'X2';
    const files = await stage.inner.list(stage.paths['X']!.replace(/\/[^/]+$/, ''));
    let found = '';

    for (const file of files) {
      const text = await stage.inner.readText(
        stage.inner.join(stage.paths['X']!.replace(/\/[^/]+$/, ''), file.name),
      );

      if ((JSON.parse(text) as { name: string }).name === name) {
        found = text;
      }
    }

    expect((JSON.parse(found) as { layout: unknown }).layout).toEqual({
      nodes: { n_1: isMoved ? { x: 40, y: 80 } : { x: 0, y: 0 }, n_2: { x: 400, y: 0 } },
      edges: {},
    });
    await pick(stage, 'Y');
    await pick(stage, name);
    expect(records()).toEqual([]);
  },
);

describe('S-9 no bar when there is nothing to tell', () => {
  const fixtureSchemaC: Extra = { nodes: ['gone'] };
  const control = async (stage: Stage) => {
    await pick(stage, 'C');
    expect(records()).toEqual([expect.stringContaining('убрана 1 запись')]);
  };

  it.each<[string, Extra]>([
    ['every entry has its node or edge', {}],
    ['a node without an entry', { isUnplaced: true }],
    ['an empty schema', { isEmpty: true }],
  ])('%s', async (_, extra) => {
    const stage = await open({ X: extra, C: fixtureSchemaC });

    await active('X');
    expect(records()).toEqual([]);
    await control(stage);
  });

  it('the export of the whole project, and a renaming of the closed X', async () => {
    const stage = await open({ Y: {}, X: TWO, C: fixtureSchemaC });

    await active('Y');
    await stage.user.click(screen.getByRole('button', { name: /Экспорт/ }));
    await stage.user.click(await screen.findByText('Весь проект'));
    await stage.user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-success');
    expect(records()).toEqual([]);
    await stage.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await rename(stage, 'X', 'X2');
    expect(records()).toEqual([]);
    await control(stage);
  });
});

describe('S-10 reserved words in `layout`', () => {
  it.each(['constructor', 'prototype'])('«%s» is one entry of nothing', async (word) => {
    await open({ X: { nodes: [word] } });
    await active('X');
    expect(records()).toEqual([expect.stringContaining('убрана 1 запись')]);
  });

  it('«__proto__»: X is not opened, a refusal, no bar', async () => {
    await open({ X: { nodes: ['__proto__'] } });
    await waitFor(() => expect(red()).toHaveLength(1));
    expect(red()[0]).toContain('X');
    expect(screen.queryByTestId('title-block')).toBeNull();
    expect(records()).toEqual([]);
  });
});

it('S-11 the opening reads the file of X once and writes nothing', async () => {
  const stage = await open(
    { X: TWO },
    {
      before: (tap) => {
        tap.log = [];
      },
    },
  );

  await active('X');
  expect(
    stage.tap.log.filter((call) => call.path === stage.paths['X']).map((call) => call.op),
  ).toEqual(['readText']);
  expect(stage.tap.log.filter((call) => /write|remove|mkdir/.test(call.op))).toEqual([]);
});
