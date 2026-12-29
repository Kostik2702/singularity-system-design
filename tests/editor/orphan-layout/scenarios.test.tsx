// SSD-186 (tester): the bar that tells how many `layout` entries of nothing the opening of a schema left out.
// Expectations are those of the scenarios S-1…S-11 of the ticket, typed by hand. The application itself over a
// storage in memory. S-2 "a repeated edge" and "a language switch" are in tests/e2e/save/orphan-layout.spec.ts.
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../../src/app/App';
import { stubSheetDom } from '../../../src/canvas/fixtures-dom';
import type { Platform } from '../../../src/common/types/app/platform';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { EditorCommand } from '../../../src/common/types/editor/editor-command';
import type { EditorProvider } from '../../../src/editor';
import {
  SETTINGS_DIR,
  SETTINGS_PATH,
  makePlatform,
} from '../../../src/features/app-context/test-support';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '../../../src/storage/projects';
import { setLanguage } from '../../../src/i18n';
import { DEFAULT_SETTINGS, saveSettings } from '../../../src/storage/settings';
import { Tap, ok } from '../../storage/stale-project/support';

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });

const probe: { store: EditorStore | null } = { store: null };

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
beforeAll(() => stubSheetDom());
afterAll(() => void vi.unstubAllGlobals());
beforeEach(() => {
  probe.store = null;
});
afterEach(cleanup);

type Lang = 'ru' | 'en' | 'uk';
const CLOSE: Record<Lang, string> = { ru: 'Закрыть', en: 'Dismiss', uk: 'Закрити' };

/** What one schema file holds besides two nodes and an edge. */
interface Extra {
  nodes?: string[];
  edges?: string[];
  noteEdges?: number;
  empty?: boolean;
  unplaced?: boolean;
}

function body(raw: Record<string, unknown>, extra: Extra): string {
  const nodes: object[] = extra.empty
    ? []
    : [
        { id: 'n_1', type: 'client', name: 'One' },
        { id: 'n_2', type: 'service', name: 'Two' },
      ];
  const edges: object[] = extra.empty
    ? []
    : [{ id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_2' } }];
  const places: [string, string][] = extra.empty ? [] : [['n_1', '{"x":0,"y":0}']];

  if (!extra.empty && !extra.unplaced) {
    places.push(['n_2', '{"x":400,"y":0}']);
  }

  const routes: [string, string][] = [];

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

  // by hand: an object literal would lose a key `__proto__`
  const record = (of: [string, string][]) => `{${of.map(([k, v]) => `"${k}":${v}`).join(',')}}`;

  return JSON.stringify({ ...raw, nodes, edges, layout: 'LAYOUT' }).replace(
    '"LAYOUT"',
    `{"nodes":${record(places)},"edges":${record(routes)}}`,
  );
}

const TWO: Extra = { nodes: ['gone'], edges: ['lost'] };

interface Options {
  language?: Lang;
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
  let project = ok(await createProject(inner, '/projects', 'Shop'));
  const paths: Record<string, string> = {};

  for (const [name, extra] of Object.entries(schemas)) {
    const made = ok(await createSchema(inner, project, name));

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

const item = (name: string) =>
  screen
    .getAllByTestId('schema-item')
    .find((one) => within(one).getAllByRole('button')[0]!.textContent === name)!;
const active = async (name: string) => {
  await waitFor(() => expect(item(name).dataset['active']).toBe('true'));
  await screen.findByTestId('title-block');
};

const pick = async (s: Stage, name: string) => {
  await s.user.click(within(item(name)).getAllByRole('button')[0]!);
  await active(name);
};

const shown = (one: Element) => one.closest('[hidden]') === null;
/** The yellow bars on the screen, top to bottom. */
const yellow = (): HTMLElement[] =>
  screen
    .queryAllByTestId('warning-bars')
    .filter(shown)
    .flatMap((area) => [...area.querySelectorAll<HTMLElement>('[role=status]')]);
const texts = () => yellow().map((bar) => bar.textContent!);
const RECORDS = /(убран[аыо]|removed|прибрано) \d+ (запис|saved position)/;
const NOTES = /removed \d+ edges? attached|(убран[аыо]) \d+ (связь|связи|связей)/;
const records = () => texts().filter((t) => RECORDS.test(t));
const red = () =>
  screen
    .queryAllByRole('alert')
    .filter(shown)
    .map((one) => one.textContent!);
const close = async (s: Stage, match: RegExp, language: Lang = 'ru') => {
  const bar = yellow().find((one) => match.test(one.textContent!))!;

  await s.user.click(within(bar).getByRole('button', { name: CLOSE[language] }));
};

const rename = async (s: Stage, from: string, to: string) => {
  await s.user.click(within(item(from)).getByRole('button', { name: 'Переименовать' }));
  const field = screen.getByRole('textbox', { name: 'Название схемы' });

  await s.user.clear(field);
  await s.user.type(field, `${to}{Enter}`);
  await waitFor(() => expect(item(to)).toBeTruthy());
  await waitFor(() => expect(screen.queryByTestId('schema-name-editor')).toBeNull());
};

const create = async (s: Stage, name: string) => {
  await s.user.click(screen.getByTestId('create-schema'));
  const field = screen.getByRole('textbox', { name: 'Название схемы' });

  await s.user.clear(field);
  await s.user.type(field, `${name}{Enter}`);
};

const remove = async (s: Stage, name: string) => {
  const row = item(name);

  await s.user.click(within(row).getByRole('button', { name: 'Удалить схему' }));
  const dialog = await screen.findByRole('dialog');

  await s.user.click(within(dialog).getByRole('button', { name: 'Удалить' }));
  await waitFor(() =>
    expect(screen.queryAllByTestId('schema-item').some((one) => one === row)).toBe(false),
  );
};

const move = () =>
  act(() => {
    expect(
      probe.store!.getState().dispatch({
        type: 'moveNodes',
        moves: [{ id: 'n_1', x: 40, y: 80 }],
      } as EditorCommand),
    ).toMatchObject({ ok: true });
  });
const status = () => screen.getByTestId('save-status').dataset['state'];
const leave = async (s: Stage) => {
  await s.user.click(screen.getByTestId('btn-back'));
  await screen.findAllByTestId('project-row');
};

describe('S-1 the bar names the number of entries', () => {
  const ids = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

  it.each<[number, number, Lang, string]>([
    [1, 0, 'ru', 'убрана 1 запись '],
    [1, 1, 'ru', 'убраны 2 записи '],
    [3, 2, 'ru', 'убрано 5 записей '],
    [1, 0, 'uk', 'прибрано 1 запис '],
    [0, 2, 'uk', 'прибрано 2 записи '],
    [3, 2, 'uk', 'прибрано 5 записів '],
    [0, 1, 'en', 'removed 1 saved position '],
    [2, 0, 'en', 'removed 2 saved positions '],
    [3, 2, 'en', 'removed 5 saved positions '],
  ])('%i node + %i edge entries, %s: «%s»', async (nodes, edges, language, text) => {
    // the same id in both sections on the row 1+1
    await open({ X: { nodes: ids(nodes, 'gone'), edges: ids(edges, 'gone') } }, { language });
    await active('X');
    expect(texts()).toEqual([expect.stringContaining(text)]);
    const bar = yellow()[0]!;

    expect(bar.className).toContain('border-warning');
    expect(bar.querySelectorAll('svg')).toHaveLength(2);
    expect(within(bar).getByRole('button', { name: CLOSE[language] })).toBeTruthy();
    expect(red()).toEqual([]);
  });
});

describe('S-2 other actions do not wipe the bar', () => {
  const stands = () => expect(records()).toEqual([expect.stringContaining('убраны 2 записи')]);
  const start = async () => {
    const s = await open({ X: TWO, Y: {} });

    await active('X');
    stands();

    return s;
  };

  it('Y is renamed', async () => {
    const s = await start();

    await rename(s, 'Y', 'Y2');
    stands();
    expect([texts().length, red()]).toEqual([1, []]);
  });

  it('X itself is renamed', async () => {
    const s = await start();

    await rename(s, 'X', 'X2');
    stands();
    expect([texts().length, red()]).toEqual([1, []]);
  });

  it('a schema is created and the storage refuses', async () => {
    const s = await start();

    s.tap.break('writeText', '.json');
    s.tap.break('writeBytes', '.json');
    await create(s, 'New');
    await waitFor(() => expect(red().join()).toContain('Не удалось создать'));
    stands();
  });

  it('Y is clicked and its file cannot be read', async () => {
    const s = await start();

    s.tap.break('readText', s.paths['Y']!);
    await s.user.click(within(item('Y')).getAllByRole('button')[0]!);
    await waitFor(() => expect(red()).toHaveLength(1));
    expect(red()[0]).toContain('Y');
    await active('X');
    stands();
  });

  it('X is edited, Y clicked, the answer is «Отмена»', async () => {
    const s = await start();

    move();
    await s.user.click(within(item('Y')).getAllByRole('button')[0]!);
    const dialog = await screen.findByRole('dialog');

    await s.user.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    await active('X');
    stands();
    expect([texts().length, red()]).toEqual([1, []]);
  });

  it('X is edited and the writing fails', async () => {
    const s = await start();

    s.tap.break('writeText', '.json');
    s.tap.break('writeBytes', '.json');
    move();
    await s.user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(status()).toBe('error'));
    stands();
    expect(red().join()).toContain('Не удалось сохранить');
  });

  it('the contracts view and back', async () => {
    const s = await start();

    act(() => probe.store!.getState().select({ nodes: [], edges: ['e_1'] }));
    await s.user.click(await screen.findByTestId('contracts-entry'));
    await screen.findByTestId('contracts-view');
    await screen.findByRole('button', { name: 'К схеме' });
    stands();
    await s.user.click(screen.getByRole('button', { name: 'К схеме' }));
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
    const s = await start();
    const raw = JSON.parse(await s.inner.readText(s.manifest)) as { schemas: { name: string }[] };

    raw.schemas = raw.schemas.filter((one) => one.name !== 'X');
    await s.inner.writeText(s.manifest, JSON.stringify(raw));
    await s.inner.remove(s.paths['X']!);
    await rename(s, 'Y', 'Y2');
    await waitFor(() => expect(texts()).toHaveLength(2));
    stands();
    // the bar of the lost schema is the lower one (G-10)
    expect(RECORDS.test(texts()[0]!)).toBe(true);
  });
});

it('S-3 edges at a note and entries of nothing: two bars, a third message, one cross', async () => {
  const s = await open({ X: { noteEdges: 2, nodes: ['a', 'b'], edges: ['c'] }, Y: {} });

  await active('X');
  const both = [
    expect.stringContaining('убраны 2 связи'),
    expect.stringContaining('убраны 3 записи'),
  ];

  expect(texts()).toEqual(both);
  s.tap.break('writeText', '.json');
  s.tap.break('writeBytes', '.json');
  await create(s, 'New');
  await waitFor(() => expect(red().join()).toContain('Не удалось создать'));
  expect(texts()).toEqual(both);
  await close(s, NOTES);
  expect(texts()).toEqual([both[1]]);
  expect(red().join()).toContain('Не удалось создать');
});

it('S-4 a refusal that came while the first schema was being read stays beside the bar', async () => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const s = await open(
    { X: TWO, Y: {} },
    {
      before: (tap) => {
        tap.before('readText', '.json', 1, () => undefined);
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

  s.tap.break('readText', s.paths['Y']!);
  await s.user.click(within(item('Y')).getAllByRole('button')[0]!);
  await waitFor(() => expect(red()).toHaveLength(1));
  expect(screen.queryByTestId('title-block')).toBeNull();
  release();
  await active('X');
  expect(red()).toHaveLength(1);
  expect(records()).toEqual([expect.stringContaining('убраны 2 записи')]);
});

describe('S-5 the bar does not go to another schema', () => {
  const start = async (schemas: Record<string, Extra>) => {
    const s = await open(schemas);

    await active('X');
    expect(records()).toHaveLength(1);

    return s;
  };

  it('Y is opened', async () => {
    const s = await start({ X: TWO, Y: {} });

    await pick(s, 'Y');
    expect(records()).toEqual([]);
  });
  it('a new schema is created', async () => {
    const s = await start({ X: TWO, Y: {} });

    await create(s, 'New');
    await active('New');
    expect(records()).toEqual([]);
  });
  it('X is deleted and Y opens by itself', async () => {
    const s = await start({ X: TWO, Y: {} });

    await remove(s, 'X');
    await active('Y');
    expect(records()).toEqual([]);
  });
  it('X is deleted, the neighbour has five entries: one bar with 5', async () => {
    const s = await start({ X: TWO, Y: { nodes: ['a', 'b', 'c'], edges: ['d', 'f'] } });

    await remove(s, 'X');
    await active('Y');
    expect(records()).toEqual([expect.stringContaining('убрано 5 записей')]);
  });
  it('X is deleted, no other schema', async () => {
    const s = await start({ X: TWO });

    await remove(s, 'X');
    await waitFor(() => expect(screen.queryByTestId('title-block')).toBeNull());
    expect(records()).toEqual([]);
  });
});

it('S-6 a closed bar is not returned by a click on the open schema, and is by a new opening', async () => {
  const s = await open({ X: TWO, Y: {} });

  await active('X');
  await close(s, RECORDS);
  expect(records()).toEqual([]);
  await pick(s, 'X');
  expect(records()).toEqual([]);
  await pick(s, 'Y');
  await pick(s, 'X');
  expect(records()).toEqual([expect.stringContaining('убраны 2 записи')]);
  // the list of projects and back is a new opening too
  await leave(s);
  await s.user.click(screen.getByTestId('project-row'));
  await active('X');
  expect(records()).toHaveLength(1);
});

it.each([true, false])(
  'S-7 removed entries are no edit, autosave %s: saved, no undo, no question, not written',
  async (autosave) => {
    const s = await open({ X: TWO }, { autosave });

    await active('X');
    const before = await s.inner.readText(s.paths['X']!);

    await close(s, RECORDS);
    expect(status()).toBe('saved');
    const undo = screen.getByTestId('btn-undo');

    expect(
      undo.hasAttribute('disabled') || undo.getAttribute('aria-disabled') === 'true',
      undo.outerHTML,
    ).toBe(true);
    await leave(s);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await s.inner.readText(s.paths['X']!)).toBe(before);
    expect(s.tap.log.filter((c) => c.op.startsWith('write') && c.path === s.paths['X'])).toEqual(
      [],
    );
  },
);

it.each(['a node is moved and saved', 'X is renamed, no edits'])(
  'S-8 after %s the bar does not come again',
  async (how) => {
    const s = await open({ X: TWO, Y: {} });

    await active('X');
    expect(records()).toHaveLength(1);
    const moved = how.startsWith('a node');

    if (moved) {
      move();
      await s.user.keyboard('{Control>}s{/Control}');
      await waitFor(() => expect(status()).toBe('saved'));
    } else {
      await rename(s, 'X', 'X2');
    }

    const name = moved ? 'X' : 'X2';
    const files = await s.inner.list(s.paths['X']!.replace(/\/[^/]+$/, ''));
    let found = '';

    for (const file of files) {
      const text = await s.inner.readText(
        s.inner.join(s.paths['X']!.replace(/\/[^/]+$/, ''), file.name),
      );

      if ((JSON.parse(text) as { name: string }).name === name) {
        found = text;
      }
    }

    expect((JSON.parse(found) as { layout: unknown }).layout).toEqual({
      nodes: { n_1: moved ? { x: 40, y: 80 } : { x: 0, y: 0 }, n_2: { x: 400, y: 0 } },
      edges: {},
    });
    await pick(s, 'Y');
    await pick(s, name);
    expect(records()).toEqual([]);
  },
);

describe('S-9 no bar when there is nothing to tell', () => {
  const C: Extra = { nodes: ['gone'] };
  const control = async (s: Stage) => {
    await pick(s, 'C');
    expect(records()).toEqual([expect.stringContaining('убрана 1 запись')]);
  };

  it.each<[string, Extra]>([
    ['every entry has its node or edge', {}],
    ['a node without an entry', { unplaced: true }],
    ['an empty schema', { empty: true }],
  ])('%s', async (_, extra) => {
    const s = await open({ X: extra, C });

    await active('X');
    expect(records()).toEqual([]);
    await control(s);
  });

  it('the export of the whole project, and a renaming of the closed X', async () => {
    const s = await open({ Y: {}, X: TWO, C });

    await active('Y');
    await s.user.click(screen.getByRole('button', { name: /Экспорт/ }));
    await s.user.click(await screen.findByText('Весь проект'));
    await s.user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-success');
    expect(records()).toEqual([]);
    await s.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await rename(s, 'X', 'X2');
    expect(records()).toEqual([]);
    await control(s);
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
  const s = await open(
    { X: TWO },
    {
      before: (tap) => {
        tap.log = [];
      },
    },
  );

  await active('X');
  expect(s.tap.log.filter((c) => c.path === s.paths['X']).map((c) => c.op)).toEqual(['readText']);
  expect(s.tap.log.filter((c) => /write|remove|mkdir/.test(c.op))).toEqual([]);
});
