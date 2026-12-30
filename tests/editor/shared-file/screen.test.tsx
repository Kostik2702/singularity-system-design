// What the person sees when project.json had several entries of one schema file: the list, the yellow bar, its close
// button and the focus after it, over a storage in memory. The approved texts are typed by hand.
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import type { Platform } from '@/common/types/app/platform';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorProvider } from '@/editor';
import { SETTINGS_DIR, SETTINGS_PATH, makePlatform } from '@/features/app-context/test-support';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import {
  SHARED,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  broken,
  bytesAt,
  copies,
  entryOf,
  ids,
  latin,
  put,
  putBytes,
  putContracts,
  createSeed,
  setEntries,
  sheet,
} from '@tests/storage/shared-file/support';
import type { Shop } from '@tests/storage/shared-file/support';
import { Tap, contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Seed, World } from '@tests/storage/stale-project/support';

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

type Language = 'ru' | 'en' | 'uk';
/** The approved text of the bar. */
const BAR: Record<Language, (file: string, kept: string, names: string) => string> = {
  ru: (file, kept, names) =>
    `В project.json на файл ${file} указывало несколько схем. Оставлена «${kept}»: в файле лежит она. Убрано из списка: ${names}. Файл схемы не изменён; project.json исправится при следующем сохранении.`,
  en: (file, kept, names) =>
    `In project.json, several diagrams pointed to the file ${file}. “${kept}” was kept: it is the one in the file. Removed from the list: ${names}. The diagram file was not changed; project.json will be corrected on the next save.`,
  uk: (file, kept, names) =>
    `У project.json на файл ${file} вказувало кілька схем. Залишено «${kept}»: у файлі лежить саме вона. Прибрано зі списку: ${names}. Файл схеми не змінено; project.json виправиться під час наступного збереження.`,
};
const USUAL = BAR.ru(SHARED, SCHEMA_Y.name, SCHEMA_X.name);
const CLOSE: Record<Language, string> = { ru: 'Закрыть', en: 'Dismiss', uk: 'Закрити' };

interface Stage {
  world: World;
  tap: Tap;
  user: ReturnType<typeof userEvent.setup>;
}

/** The application at the list of projects, «Shop» in it. */
async function start(
  shop: Shop = {},
  {
    language = 'ru',
    prepare,
  }: { language?: Language; prepare?: (world: World) => Promise<unknown> } = {},
): Promise<Stage> {
  const world = await broken(shop);

  await world.put('project.json', toJsonText({ ...(await world.raw()), name: 'Shop' }));
  await prepare?.(world);
  await world.inner.mkdir(SETTINGS_DIR);
  await saveSettings(world.inner, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    autosave: false,
    language,
    projectsRoot: world.root,
  });
  const tap = new Tap(world.inner);
  const platform: Platform = {
    ...makePlatform(tap),
    onCloseRequested: async () => () => undefined,
  };

  render(<App platform={async () => platform} />);
  await screen.findAllByTestId('project-row');

  return { world, tap, user: userEvent.setup() };
}

function rowOf(name: string): HTMLElement {
  return screen.getAllByTestId('project-row').find((row) => row.textContent!.includes(name))!;
}

function enter(user: Stage['user'], name = 'Shop') {
  return user.click(rowOf(name));
}

async function open(...args: Parameters<typeof start>): Promise<Stage> {
  const stage = await start(...args);

  await enter(stage.user);
  await screen.findByTestId('title-block');

  return stage;
}

function listed(): string[] {
  return screen
    .queryAllByTestId('schema-item')
    .map((item) => within(item).getAllByRole('button')[0]!.textContent!);
}

function item(name: string): HTMLElement {
  return screen.getAllByTestId('schema-item').find((one) => one.textContent!.includes(name))!;
}

async function pick(user: Stage['user'], name: string) {
  await user.click(within(item(name)).getAllByRole('button')[0]!);
  await waitFor(() => expect(item(name).dataset['active']).toBe('true'));
}

/** The bars that speak of project.json, wherever they are; not those of the sheet kept hidden under the contracts. */
function bars(): string[] {
  return screen
    .queryAllByText(/project\.json (исправится|will be corrected|виправиться)/)
    .map((one) => one.closest('[role]')!)
    .filter((bar) => bar.closest('[hidden]') === null)
    .map((bar) => {
      expect(bar.getAttribute('role')).toBe('status');

      return bar.textContent!;
    });
}

function closerOf(part: string, language: Language = 'ru'): HTMLElement {
  const bar = [...document.querySelectorAll<HTMLElement>('[role=status],[role=alert]')].find(
    (one) => one.textContent!.includes(part),
  )!;

  return within(bar).getByRole('button', { name: CLOSE[language] });
}

function alerts(): string[] {
  return screen.queryAllByRole('alert').map((one) => one.textContent!);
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

function state() {
  return screen.getByTestId('save-status').dataset['state'];
}

async function save(user: Stage['user'], end = 'saved') {
  await user.keyboard('{Control>}s{/Control}');
  await waitFor(() => expect(state()).toBe(end));
}

async function moved(world: World, relativePath: string): Promise<boolean> {
  return (
    (JSON.parse(await world.get(relativePath)) as { layout: { nodes: { n_1: { x: number } } } })
      .layout.nodes.n_1.x === 40
  );
}

async function leave(user: Stage['user']) {
  await user.click(screen.getByTestId('btn-back'));
  await screen.findAllByTestId('project-row');
}

async function reopen(user: Stage['user'], name = 'Shop') {
  await leave(user);
  await enter(user, name);
  await screen.findByTestId('title-block');
}

async function contracts(user: Stage['user']) {
  act(() => probe.store!.getState().select({ nodes: [], edges: ['e_1'] }));
  await user.click(await screen.findByTestId('contracts-entry'));
  await screen.findByTestId('contracts-view');
  await screen.findByRole('button', { name: 'К схеме' });
}

/** Another project in the same folder of projects, sound and older. */
async function sound(world: World): Promise<void> {
  const dir = world.inner.join(world.root, 'calm');

  await world.inner.mkdir(world.inner.join(dir, 'schemas'));
  await world.inner.writeText(world.inner.join(dir, 'schemas', 'c.json'), sheet({ id: 'sch_c' }));
  await world.inner.writeText(
    world.inner.join(dir, 'project.json'),
    toJsonText({
      ...(await world.raw()),
      id: 'prj_c',
      name: 'Calm',
      updatedAt: '2020-01-01T00:00:00.000Z',
      schemas: [entryOf(createSeed('sch_c', 'Тихая', 'schemas/c.json'))],
    }),
  );
}

/** Z holds a Note with a link to it: opening it says that the link was removed. */
async function twoOwnersAndNote(world: World): Promise<void> {
  const note = toJsonText({
    ...(JSON.parse(sheet(SCHEMA_Z)) as object),
    nodes: [
      { id: 'n_1', type: 'client', name: 'A' },
      { id: 'n_2', type: 'note', name: 'N' },
    ],
  });

  await twoOwners(world);
  await world.put(SCHEMA_Z.file, note);
}

const [schemaA, schemaB] = [
  createSeed('sch_a', 'А1', 'schemas/a.json'),
  createSeed('sch_b', 'Б1', 'schemas/a.json'),
];
const TWO: Shop = { entries: [SCHEMA_Z, SCHEMA_X, SCHEMA_Y, schemaA, schemaB] };

function twoOwners(world: World) {
  return world.put(schemaA.file, sheet(schemaB));
}

describe('the list of projects', () => {
  it('S-5 the shared file cannot be read: the text of a project that was not read, and back again', async () => {
    const { world, tap, user } = await start({}, { prepare: sound });

    expect(rowOf('Shop').textContent).toContain('2 схемы');
    // the same folder, read when it is refused
    cleanup();
    tap.break('readBytes', SHARED);
    const before = await world.snap();
    const platform: Platform = {
      ...makePlatform(tap),
      onCloseRequested: async () => () => undefined,
    };

    render(<App platform={async () => platform} />);
    const error = await screen.findByTestId('project-error');

    expect(error.textContent).toBe('Не удалось прочитать проект. Проверьте доступ к папке.');
    expect(document.body.textContent).not.toMatch(/поврежд|удалите/i);
    expect(await world.snap()).toEqual(before);
    cleanup();
    tap.mend();
    render(<App platform={async () => platform} />);
    await waitFor(() => expect(rowOf('Shop').textContent).toContain('2 схемы'));
    await enter(user);
    await screen.findByTestId('title-block');
    expect(listed()).toEqual([SCHEMA_Z.name, SCHEMA_Y.name]);
  });

  it('S-9 a broken project is a common row, first by its date, and opens', async () => {
    const { user } = await start(TWO, {
      prepare: async (world) => {
        await twoOwners(world);
        await sound(world);
      },
    });
    const rows = screen.getAllByTestId('project-row');

    expect(rows.map((row) => /Shop|Calm/.exec(row.textContent!)?.[0])).toEqual(['Shop', 'Calm']);
    expect(rows[0]!.textContent).toContain('3 схемы');
    expect(rows[0]!.textContent).toContain('2026');
    expect(rows[0]!.hasAttribute('disabled')).toBe(false);
    expect(screen.queryByTestId('project-error')).toBeNull();
    expect(document.body.textContent).not.toMatch(/поврежд/i);
    await enter(user);
    await screen.findByTestId('title-block');
    expect(listed()).toEqual([SCHEMA_Z.name, SCHEMA_Y.name, schemaB.name]);
  });
});

it('S-10 looking, and a save without edits, writes nothing; the bar comes at every opening', async () => {
  const { world, tap, user } = await start({}, { prepare: (at) => putContracts(at, SCHEMA_Y) });

  await world.put('schemas/.x.json.0123abcd.tmp', 'half');
  const before = await world.snap();

  delete before['schemas/.x.json.0123abcd.tmp'];
  await enter(user);
  await screen.findByTestId('title-block');
  expect(bars()).toEqual([USUAL]);
  await pick(user, SCHEMA_Y.name);
  await contracts(user);
  await user.click(screen.getByRole('button', { name: 'К схеме' }));
  await pick(user, SCHEMA_Z.name);
  await user.keyboard('{Control>}s{/Control}');
  await reopen(user);
  expect(bars()).toEqual([USUAL]);
  await leave(user);
  expect(await world.snap()).toEqual(before);
  expect(tap.log.filter((call) => /^write/.test(call.op))).toEqual([]);
  // the control: the same journal sees a write
  await enter(user);
  await screen.findByTestId('title-block');
  move();
  await save(user);
  expect(tap.log.filter((call) => /^write/.test(call.op))).not.toEqual([]);
});

it('S-11 Y is saved: project.json is put right, the bar stays till the project is left and never comes again', async () => {
  const { world, user } = await open();

  await pick(user, SCHEMA_Y.name);
  move();
  await save(user);
  expect(await ids(world)).toEqual([SCHEMA_Z.id, SCHEMA_Y.id]);
  expect(await moved(world, SHARED)).toBe(true);
  expect(bars()).toEqual([USUAL]);
  await reopen(user);
  expect(bars()).toEqual([]);
  expect(listed()).toEqual([SCHEMA_Z.name, SCHEMA_Y.name]);
});

it('S-13 the rename is refused: the common error beside the bar, and the bar at the next opening', async () => {
  const { world, tap, user } = await open();
  const before = await world.snap();

  tap.break('writeText', 'project.json');
  await user.click(within(item(SCHEMA_Z.name)).getByRole('button', { name: 'Переименовать' }));
  const field = screen.getByRole('textbox', { name: 'Название схемы' });

  await user.clear(field);
  await user.type(field, 'Новая{Enter}');
  await waitFor(() => expect(alerts().join()).toContain('Не удалось переименовать схему.'));
  expect(bars()).toEqual([USUAL]);
  expect(await world.snap()).toEqual(before);
  tap.mend();
  await user.keyboard('{Escape}');
  await reopen(user);
  expect(listed()).toEqual([SCHEMA_Z.name, SCHEMA_Y.name]);
  expect(bars()).toEqual([USUAL]);
});

interface HeldCase {
  inside: Seed;
  held: Seed;
  left: string[];
}

it.each<[string, HeldCase]>([
  [
    'Y is in the file, X in the window',
    { inside: SCHEMA_Y, held: SCHEMA_X, left: [SCHEMA_Z.id, SCHEMA_Y.id, SCHEMA_X.id] },
  ],
  [
    'X is in the file, Y in the window',
    { inside: SCHEMA_X, held: SCHEMA_Y, left: [SCHEMA_X.id, SCHEMA_Z.id, SCHEMA_Y.id] },
  ],
])('S-16 %s: the edits go to a schema of their own', async (_, { inside, held, left }) => {
  const { world, user } = await open({
    entries: held === SCHEMA_X ? [SCHEMA_X, SCHEMA_Z] : [SCHEMA_Z, SCHEMA_Y],
    inside: held,
  });

  expect(bars()).toEqual([]);
  await pick(user, held.name);
  await setEntries(world, [SCHEMA_X, SCHEMA_Z, SCHEMA_Y]);
  await put(world, inside);
  move();
  await save(user);
  expect(await ids(world)).toEqual(left);
  expect(await world.get(SHARED)).toBe(sheet(inside));
  expect(await world.fileOf(held.id)).toBe('schemas/x-2.json');
  expect(await moved(world, 'schemas/x-2.json')).toBe(true);
  expect(alerts()).toEqual([]);
  await reopen(user);
  expect(listed().sort()).toEqual([SCHEMA_X.name, SCHEMA_Y.name, SCHEMA_Z.name].sort());
  expect(bars()).toEqual([]);
});

it('S-18 the contracts of Y beside the sheet of X: not shown, then in a copy told once, the bar stays', async () => {
  const theirs = `\uFEFF${toJsonText({ 'x-team': 'платежи', ...contractsOf(SCHEMA_Y.id, '/of/other') })}`;
  const { world, user } = await open(
    { inside: SCHEMA_X },
    { prepare: (at) => putBytes(at, 'schemas/x.contracts.json', theirs) },
  );
  const bar = BAR.ru(SHARED, SCHEMA_X.name, SCHEMA_Y.name);

  expect(listed()).toEqual([SCHEMA_X.name, SCHEMA_Z.name]);
  await contracts(user);
  expect(screen.getByTestId('contracts-view').textContent).not.toContain('/of/other');
  expect(bars()).toEqual([bar]);
  const beside = await bytesAt(world, 'schemas/x.contracts.json');

  expect({ beside, copies: await copies(world) }).toEqual({ beside: latin(theirs), copies: [] });
  const add = (id: string) =>
    act(() => {
      probe.store!.getState().dispatch({
        type: 'addContract',
        edgeId: 'e_1',
        contract: { id, form: 'http', method: 'GET', path: `/${id}` },
      } as EditorCommand);
    });

  add('one');
  await save(user);
  expect(await copies(world)).toEqual([latin(theirs)]);
  expect(document.body.textContent).toContain('Он сохранён рядом как');
  expect(bars()).toEqual([bar]);
  await user.click(closerOf('Он сохранён рядом как'));
  add('two');
  await save(user);
  expect(await copies(world)).toEqual([latin(theirs)]);
  expect(document.body.textContent).not.toContain('Он сохранён рядом как');
  expect(bars()).toEqual([bar]);
});

describe('the bar', () => {
  it.each<[Language, string, string[]]>([
    ['ru', 'Оплата', ['Заказы']],
    ['en', '<b>Pay</b> {{file}}', ['Orders', '$t(common.delete)']],
    ['uk', 'Замовлення', ['Замовлення', 'Замовлення']],
  ])('S-20 %s: the text letter by letter', async (language, kept, removed) => {
    const entries = [
      ...removed.map((name, i) => createSeed(`sch_r${i}`, name, SHARED)),
      { ...SCHEMA_Y, name: kept },
      SCHEMA_Z,
    ];

    await open({ entries }, { language });
    expect(bars()).toEqual([BAR[language](SHARED, kept, removed.join(', '))]);
    expect(alerts()).toEqual([]);
    expect(document.querySelector('b')).toBeNull();
    expect(closerOf('project.json', language)).toBeTruthy();
  });

  it.each([
    ['is there', 1],
    ['was closed', 0],
  ])(
    'S-21 the bar %s: no other action changes that; another project has none',
    async (_, count) => {
      const { world, user } = await start({}, { prepare: sound });

      await enter(user);
      await screen.findByTestId('title-block');

      if (count === 0) {
        await user.click(closerOf('project.json'));
      }

      const same = () => expect(bars()).toEqual(count === 1 ? [USUAL] : []);

      same();
      await pick(user, SCHEMA_Y.name);
      same();
      await user.click(screen.getByTestId('create-schema'));
      await user.clear(screen.getByRole('textbox', { name: 'Название схемы' }));
      await user.type(screen.getByRole('textbox', { name: 'Название схемы' }), 'Ещё{Enter}');
      await waitFor(() => expect(listed()).toEqual([SCHEMA_Z.name, SCHEMA_Y.name, 'Ещё']));
      same();
      await pick(user, SCHEMA_Z.name);
      await user.click(within(item(SCHEMA_Z.name)).getByRole('button', { name: 'Переименовать' }));
      await user.clear(screen.getByRole('textbox', { name: 'Название схемы' }));
      await user.type(screen.getByRole('textbox', { name: 'Название схемы' }), 'Новая{Enter}');
      await waitFor(() => expect(listed()).toEqual(['Новая', SCHEMA_Y.name, 'Ещё']));
      same();
      move();
      await save(user);
      expect(await moved(world, SCHEMA_Z.file)).toBe(true);
      same();
      await contracts(user);
      same();
      await user.click(screen.getByRole('button', { name: 'К схеме' }));
      await screen.findByTestId('title-block');
      same();
      await leave(user);
      await enter(user, 'Calm');
      await screen.findByTestId('title-block');
      expect(bars()).toEqual([]);
      expect(listed()).toEqual(['Тихая']);
    },
  );

  it('S-22 the first schema does not open: the red bar with the reason, the yellow one above it', async () => {
    const bad = sheet(SCHEMA_Y, {
      edges: [{ id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_404' } }],
    });
    const { user } = await start({ entries: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z], inside: bad });

    await enter(user);
    await waitFor(() => expect(alerts()).toHaveLength(1));
    expect(alerts()[0]).toContain(`Не удалось открыть схему «${SCHEMA_Y.name}».`);
    expect(screen.queryByTestId('title-block')).toBeNull();
    expect(bars()).toEqual([USUAL]);
    const [yellow, red] = [closerOf('исправится'), closerOf('Не удалось открыть')];

    expect(yellow.compareDocumentPosition(red)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await user.click(yellow);
    expect(bars()).toEqual([]);
    expect(alerts()).toHaveLength(1);
  });

  it('S-22 the first schema is still being read', async () => {
    const { tap, user } = await start({ entries: [SCHEMA_Z, SCHEMA_X, SCHEMA_Y] });
    let go = () => {};
    const held = new Promise<void>((resolve) => {
      go = resolve;
    });

    tap.before({ op: 'readText', ends: SCHEMA_Z.file, nth: 1 }, () => held);
    await enter(user);
    await waitFor(() => expect(bars()).toEqual([USUAL]));
    expect(screen.queryByTestId('title-block')).toBeNull();
    expect(document.body.textContent).toMatch(/Открываем схему/i);
    await user.click(closerOf('исправится'));
    expect(bars()).toEqual([]);
    expect(document.body.textContent).toMatch(/Открываем схему/i);
    go();
    await screen.findByTestId('title-block');
    expect(bars()).toEqual([]);
  });

  it('S-22 the last schema is deleted: the offer to make the first one, the bar above it', async () => {
    const { world, user } = await open({ entries: [SCHEMA_X, SCHEMA_Y] });

    await user.click(within(item(SCHEMA_Y.name)).getByRole('button', { name: 'Удалить схему' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Удалить' }),
    );
    await screen.findByTestId('create-first-schema');
    expect(await ids(world)).toEqual([]);
    expect(bars()).toEqual([USUAL]);
    closerOf('исправится').focus();
    await user.keyboard('{Enter}');
    expect(bars()).toEqual([]);
    expect(screen.queryByTestId('create-first-schema')).not.toBeNull();
    // no row is left: the "+" of the list, as after a deletion
    expect(document.activeElement).toBe(screen.getByTestId('create-schema'));
  });

  it('S-23 two files, a message about Note and a failed save: each on its own', async () => {
    const { tap, user } = await open(TWO, { prepare: twoOwnersAndNote });
    const [first, second] = [USUAL, BAR.ru(schemaA.file, schemaB.name, schemaA.name)];
    const NOTE = 'убрана 1 связь, подключённая к узлу Note';

    tap.break('writeText', 'project.json');
    move();
    await save(user, 'error');

    const nameOfMessage = (one: string) => {
      if (one === first) {
        return 'x.json';
      }

      if (one === second) {
        return 'a.json';
      }

      if (one.includes(NOTE)) {
        return 'note';
      }

      return 'save';
    };

    const order = () =>
      [...document.querySelectorAll('[role=status],[role=alert]')]
        .map((one) => one.textContent!)
        .filter((one) => /исправится|Note|Не удалось сохранить/.test(one))
        .map(nameOfMessage);

    expect(order()).toEqual(['x.json', 'a.json', 'note', 'save']);
    await user.click(closerOf(SHARED));
    expect(order()).toEqual(['a.json', 'note', 'save']);
    await user.click(closerOf(NOTE));
    expect(order()).toEqual(['a.json', 'save']);
    await user.click(closerOf(schemaA.file));
    expect(order()).toEqual(['save']);
  });

  it('S-27 the entry of X comes while the project is open: put right by the save, no bar', async () => {
    const { world, user } = await open({ entries: [SCHEMA_Z, SCHEMA_Y] });

    await setEntries(world, [SCHEMA_Z, SCHEMA_Y, SCHEMA_X]);
    move();
    await save(user);
    expect(await ids(world)).toEqual([SCHEMA_Z.id, SCHEMA_Y.id]);
    expect(await moved(world, SCHEMA_Z.file)).toBe(true);
    expect(await world.get(SHARED)).toBe(sheet(SCHEMA_Y));
    expect(bars()).toEqual([]);
    await reopen(user);
    expect(listed()).toEqual([SCHEMA_Z.name, SCHEMA_Y.name]);
    expect(bars()).toEqual([]);
  });
});

describe('S-25 the focus after the close button', () => {
  const press = async (user: Stage['user'], part = SHARED) => {
    closerOf(part).focus();
    await user.keyboard('{Enter}');
  };

  const rowButton = (name: string) => within(item(name)).getAllByRole('button')[0]!;

  it('Z is open: its row', async () => {
    const { user } = await open({ entries: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });

    await pick(user, SCHEMA_Z.name);
    await press(user);
    expect(bars()).toEqual([]);
    expect(document.activeElement).toBe(rowButton(SCHEMA_Z.name));
  });

  it('two bars: the row of the open schema, the second bar stays', async () => {
    const { user } = await open(TWO, { prepare: twoOwners });

    await press(user, schemaA.file);
    expect(bars()).toEqual([USUAL]);
    expect(document.activeElement).toBe(rowButton(SCHEMA_Z.name));
  });

  it('the contracts, the list: «К схеме»; one contract: «К списку»', async () => {
    const { user } = await open(TWO, {
      prepare: async (world) => {
        await twoOwners(world);
        await putContracts(world, SCHEMA_Z);
      },
    });

    await contracts(user);
    await press(user);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'К схеме' }));
    await user.click(within(screen.getAllByTestId('contract-row')[0]!).getAllByRole('button')[0]!);
    const back = await screen.findByRole('button', { name: 'К списку' });

    await press(user, schemaA.file);
    expect(bars()).toEqual([]);
    expect(document.activeElement).toBe(back);
  });

  it('no schema has opened: the first row', async () => {
    const { user } = await start({
      entries: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z],
      inside: sheet(SCHEMA_Y, { formatVersion: 99 }),
    });

    await enter(user);
    await waitFor(() => expect(alerts()).toHaveLength(1));
    await press(user);
    expect(document.activeElement).toBe(rowButton(SCHEMA_Y.name));
  });

  it('the focus elsewhere is not touched', async () => {
    await open();
    rowButton(SCHEMA_Y.name).focus();
    act(() => closerOf(SHARED).click());
    expect(bars()).toEqual([]);
    expect(document.activeElement).toBe(rowButton(SCHEMA_Y.name));
  });
});
