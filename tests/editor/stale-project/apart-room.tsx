// SSD-835 (tester), part 2: the application itself over a project whose open schema another program takes away: the
// window «Схема сохранена отдельно» and the yellow bar of the lost schema. Texts are typed by hand from the ticket and
// the approved mockup (SSD-836, questions 3 and 4), never taken from the code under test.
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
import { expect, vi } from 'vitest';
import { App } from '@/app/App';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import type { CloseRequest, Platform } from '@/common/types/app/platform';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorProvider } from '@/editor';
import { SETTINGS_DIR, SETTINGS_PATH, makePlatform } from '@/features/app-context/test-support';
import { StorageError } from '@/storage/errors';
import { contractsFileOf } from '@/storage/projects';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { Tap, memoryWorld, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Op, RawEntry, Seed, World } from '@tests/storage/stale-project/support';

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });

export const SCHEMA_X: Seed = { id: 'sch_x', name: 'Заказы', file: 'schemas/x.json' };
export const SCHEMA_Y: Seed = {
  id: 'sch_y',
  name: 'Оплата',
  file: 'schemas/y.json',
  contracts: false,
};
export const SCHEMA_Z: Seed = {
  id: 'sch_z',
  name: 'Доставка',
  file: 'schemas/z.json',
  contracts: false,
};
/** Another schema of the same name as X. */
export const TWIN: Seed = {
  id: 'sch_twin',
  name: 'Заказы',
  file: 'schemas/twin.json',
  contracts: false,
};
export const CONTRACTS_PATH_X = contractsFileOf(SCHEMA_X.file);

export type Language = 'ru' | 'en' | 'uk';
export const TITLE: Record<Language, string> = {
  ru: 'Схема сохранена отдельно',
  en: 'Diagram saved separately',
  uk: 'Схему збережено окремо',
};
export const TEXT: Record<Language, (name: string) => string> = {
  ru: (name) =>
    `Схему «${name}» убрали из проекта вне этого окна. Ваши правки сохранены отдельной схемой с тем же названием.`,
  en: (name) =>
    `Diagram “${name}” was removed from the project outside this window. Your changes were saved as a separate diagram with the same name.`,
  uk: (name) =>
    `Схему «${name}» прибрали з проєкту поза цим вікном. Ваші зміни збережено окремою схемою з тією самою назвою.`,
};
export const PHRASE: Record<Language, string> = {
  ru: 'Её контракты не восстановлены: во время сохранения они не были открыты.',
  en: 'Its contracts were not restored: they were not open during the save.',
  uk: 'Її контракти не відновлено: під час збереження їх не було відкрито.',
};
export const KEEP: Record<Language, string> = { ru: 'Оставить', en: 'Keep', uk: 'Залишити' };
export const DELETE: Record<Language, string> = {
  ru: 'Удалить схему',
  en: 'Delete diagram',
  uk: 'Видалити схему',
};
export function barText(name: string) {
  return `Схему «${name}» убрали из проекта вне этого окна. Она открыта только здесь и исчезнет, если уйти без сохранения.`;
}

export const REMOVED = 'Её больше нет в проекте: схему убрали вне этого окна.';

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

/** Everything of the two messages that was ever on the screen, however short. */
export interface Seen {
  /** The texts of the windows «saved separately», in the order they came. */
  windows: string[];
  /** The most dialogs that were open at once. */
  most: number;
  /** What became of the bar: '+' it came, '-' it went. */
  bar: string;
}

function windowsNow(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role=dialog]')].filter((one) =>
    Object.values(TITLE).some((title) => one.querySelector('h2')?.textContent === title),
  );
}

/** The bars of the lost schema; not those of the sheet kept hidden under the contracts. */
export function bars(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role=status]')].filter(
    (one) =>
      /исчезнет, если уйти без сохранения/.test(one.textContent!) && !one.closest('[hidden]'),
  );
}

function watch(): { seen: Seen; stop(): void } {
  const seen: Seen = { windows: [], most: 0, bar: '' };
  let there: HTMLElement[] = [];
  let bar = false;
  const look = () => {
    const now = windowsNow();

    for (const one of now) {
      if (!there.includes(one)) {
        seen.windows.push(one.textContent!);
      }
    }

    there = now;
    seen.most = Math.max(seen.most, document.querySelectorAll('[role=dialog]').length);

    if (bars().length > 0 !== bar) {
      bar = !bar;
      seen.bar += bar ? '+' : '-';
    }
  };

  const observer = new MutationObserver(look);

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['hidden'],
  });

  return { seen, stop: () => observer.disconnect() };
}

export interface Options {
  seeds?: readonly Seed[];
  autosave?: boolean;
  language?: Language;
  prepare?: (disk: World) => Promise<unknown>;
  /** An existing folder: the application is started again over it. */
  world?: World;
}

function stopNothing() {}

let stop = stopNothing;

/** The project is open, its first schema on the sheet. The edge of a schema with contracts counts one. */
export async function enter(options: Options = {}) {
  stubSheetDom();
  const { autosave = true, language = 'ru', seeds = [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] } = options;
  const world = options.world ?? (await memoryWorld(seeds));

  if (!options.world) {
    for (const one of seeds) {
      if (one.contracts === false) {
        continue;
      }

      const sheet = schemaOf(one.id, one.name) as unknown as { edges: object[] };
      const edges = sheet.edges.map((edge) => ({ ...edge, contractCount: 1 }));

      await world.put(one.file, toJsonText({ ...sheet, edges }));
    }

    await options.prepare?.(world);
    await world.inner.mkdir(SETTINGS_DIR);
  }

  await saveSettings(world.inner, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    autosave,
    language,
    projectsRoot: world.root,
  });
  const tap = new Tap(world.inner);
  let ask: ((request: CloseRequest) => Promise<void>) | null = null;
  let refuse: ((error: unknown) => void) | undefined;
  const platform: Platform = {
    ...makePlatform(tap),
    onCloseRequested: async (handler, onCloseFailed) => {
      ask = handler;
      refuse = onCloseFailed;

      return () => undefined;
    },
  };
  const watcher = watch();

  stop = watcher.stop;
  render(<App platform={async () => platform} />);
  const user = userEvent.setup();

  await user.click(await screen.findByTestId('project-row'));
  await screen.findByTestId('title-block');
  tap.log = [];

  return {
    world,
    tap,
    user,
    seen: watcher.seen,
    /** The window of the application is asked to close; `stopped` says that it stays. */
    close() {
      const preventDefault = vi.fn();
      const done = act(() => ask!({ preventDefault } as never));

      return { done, stopped: () => preventDefault.mock.calls.length > 0 };
    },
    /** The platform could not close the window it was told to close. */
    closeFailed: () => act(() => refuse!(new Error('the window stays'))),
  };
}

export type Room = Awaited<ReturnType<typeof enter>>;
export function shut(): void {
  stop();
  cleanup();
  probe.store = null;
}

/** «Убрали»: the entries, the sheets and the contracts of the schemas are gone from the folder. Returns them. */
export async function takeOut(world: World, ...gone: Seed[]) {
  const ids = gone.map((one) => one.id);
  const entries = (await world.entries()).filter((entry) => ids.includes(entry.id));
  const files: Record<string, string> = {};

  await world.edit((all) => all.filter((entry) => !ids.includes(entry.id)));

  for (const entry of entries) {
    for (const file of [entry.file, contractsFileOf(entry.file)]) {
      if (!(await world.has(file))) {
        continue;
      }

      files[file] = await world.get(file);
      await world.remove(file);
    }
  }

  return { entries, files };
}

export type Taken = Awaited<ReturnType<typeof takeOut>>;
/** «Вернули»: what was taken lies there again, first in the list; `change` makes other sheets of them. */
export async function putBack(
  world: World,
  { entries, files }: Taken,
  change: (content: string) => string = (content) => content,
) {
  for (const [file, content] of Object.entries(files)) {
    await world.put(file, change(content));
  }

  await world.edit((all) => [
    ...entries,
    ...all.filter((entry) => !entries.some((listedEntry) => listedEntry.id === entry.id)),
  ]);
}

/** Another schema with an entry of its own, laid where X was. */
export const SCHEMA_W: RawEntry = { id: 'sch_w', file: SCHEMA_X.file, name: 'Склад' };
export async function laySchemaW(world: World): Promise<string> {
  const content = toJsonText(schemaOf(SCHEMA_W.id, SCHEMA_W.name, 'of W'));

  await world.put(SCHEMA_W.file, content);
  await world.edit((all) => [...all, SCHEMA_W]);

  return content;
}

/** The next `times` calls fail. */
export function failTimes(tap: Tap, op: Op, ends: string, times: number) {
  for (let i = 0; i < times; i += 1) {
    tap.before({ op, ends, nth: 1 }, () => {
      throw new StorageError('io', `refused ${op}: ${ends}`, { path: ends });
    });
  }
}

/** The next call waits until `release`. */
export function hold(tap: Tap, op: Op, ends: string) {
  let release = () => {};
  let reached = false;
  const gate = new Promise<void>((done) => {
    release = done;
  });

  tap.before({ op, ends, nth: 1 }, () => {
    reached = true;

    return gate;
  });

  return { release: () => act(async () => release()), reached: () => reached };
}

export function pause(ms: number) {
  return act(() => new Promise((done) => setTimeout(done, ms)));
}

/** After the last write and the last hindrance: a window that was to come would be there by now (NFR-3: 500 ms). */
export function settle() {
  return pause(700);
}

export function apart(): HTMLElement | null {
  const all = windowsNow();

  expect(all.length).toBeLessThanOrEqual(1);

  return all[0] ?? null;
}

export function comes() {
  return waitFor(() => expect(apart()).not.toBeNull(), { timeout: 5000 }).then(() => apart()!);
}

export function said() {
  return apart()!.querySelector('p')!.textContent!;
}

function press(within_: HTMLElement, name: string) {
  return within(within_).getByRole('button', { name });
}

export async function keep(user: Room['user'], language: Language = 'ru') {
  await user.click(press(apart()!, KEEP[language]));
  await waitFor(() => expect(apart()).toBeNull());
}

export function askDelete(user: Room['user']) {
  return user.click(press(apart()!, DELETE.ru));
}

/** The usual question about the deletion. */
export async function question(): Promise<HTMLElement> {
  let found: HTMLElement | undefined;

  await waitFor(() => {
    const all = [...document.querySelectorAll<HTMLElement>('[role=dialog]')];

    found = all.find((one) => /Удалить схему «/.test(one.textContent!));
    expect(found).toBeDefined();
  });

  return found!;
}

export async function answer(user: Room['user'], name: string) {
  return user.click(press(await question(), name));
}

/** The bar, one of it; its button and its cross. */
export function bar(): HTMLElement {
  const all = bars();

  expect(all).toHaveLength(1);

  return all[0]!;
}

export function barComes() {
  return waitFor(() => bar(), { timeout: 5000 });
}

export function barGoes() {
  return waitFor(() => expect(bars()).toHaveLength(0), { timeout: 5000 });
}

export function barButton() {
  return press(bar(), 'Сохранить схему');
}

export function barCross() {
  return press(bar(), 'Закрыть');
}

function rows(): HTMLElement[] {
  return screen.queryAllByTestId('schema-item');
}

function main(row: HTMLElement): HTMLElement {
  return within(row).getAllByRole('button', { hidden: true })[0]!;
}

export function listed(): string[] {
  return rows().map((row) => main(row).textContent!);
}

export function item(name: string): HTMLElement {
  return rows().find((row) => main(row).textContent === name)!;
}

export function opener(name: string): HTMLElement {
  return main(item(name));
}

export function active(): string | null {
  return (
    rows()
      .filter((row) => row.dataset['active'] === 'true')
      .map((row) => main(row).textContent!)[0] ?? null
  );
}

export function alerts(): string[] {
  return screen
    .queryAllByRole('alert', { hidden: true })
    .filter((one) => !one.closest('[hidden]'))
    .map((one) => one.textContent!);
}

export function status() {
  return screen.getByTestId('save-status').dataset['state'];
}

export function is(state: string) {
  return waitFor(() => expect(status()).toBe(state), { timeout: 8000 });
}

export function store() {
  return probe.store!.getState();
}

export function send(command: object) {
  act(() => {
    expect(store().dispatch(command as EditorCommand)).toMatchObject({ ok: true });
  });
}

let place = 40;

/** «Правка»: the node of the open sheet is moved; gives its new place. */
export function move(): number {
  place += 8;
  send({ type: 'moveNodes', moves: [{ id: 'n_1', x: place, y: 80 }] });

  return place;
}

export async function placeOf(world: World, relativePath: string): Promise<number> {
  return (
    JSON.parse(await world.get(relativePath)) as { layout: { nodes: { n_1: { x: number } } } }
  ).layout.nodes.n_1.x;
}

export function placed(world: World, relativePath: string, x: number) {
  return waitFor(async () => expect(await placeOf(world, relativePath)).toBe(x), { timeout: 8000 });
}

export function retitle(value: string) {
  send({ type: 'setContractValue', edgeId: 'e_1', contractId: 'c_1', path: ['title'], value });
}

export async function titleOf(
  world: World,
  relativePath = CONTRACTS_PATH_X,
): Promise<string | null> {
  if (!(await world.has(relativePath))) {
    return null;
  }

  const doc = JSON.parse(await world.get(relativePath)) as { edges: { e_1: { title?: string }[] } };

  return doc.edges.e_1[0]!.title ?? '';
}

export function save(user: Room['user']) {
  return user.click(screen.getByTestId('btn-save'));
}

export function ctrlS(user: Room['user']) {
  return user.keyboard('{Control>}s{/Control}');
}

export async function select(user: Room['user'], name: string) {
  await user.click(opener(name));
  await waitFor(() => expect(active()).toBe(name));
}

export function nameField() {
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Название схемы' });
}

export function openName(user: Room['user'], name: string) {
  return user.click(within(item(name)).getByRole('button', { name: 'Переименовать' }));
}

export async function rename(user: Room['user'], from: string, to: string) {
  await openName(user, from);
  await user.clear(nameField());
  await user.type(nameField(), `${to}{Enter}`);
}

/** The rename of Z tells the window what is lost. */
export async function learn(user: Room['user'], to = 'Склады') {
  // a lost open schema stands last
  const from = listed().findLast((name) => name !== SCHEMA_X.name)!;

  await rename(user, from, to);
  await waitFor(() => expect(listed()).toContain(to));
}

export async function toContracts() {
  act(() => store().select({ nodes: [], edges: ['e_1'] }));
  // without a pointer: a pressed one stays pressed
  fireEvent.click(await screen.findByTestId('contracts-entry'));
  await screen.findAllByRole('button', { name: 'К схеме', hidden: true });
}

export async function toSheet(user: Room['user']) {
  await user.click(screen.getAllByRole('button', { name: 'К схеме' })[0]!);
  await screen.findByTestId('title-block');
}

export function ready() {
  return waitFor(() => expect(store().contracts).toMatchObject({ kind: 'ready' }), {
    timeout: 8000,
  });
}

/** A mouse button goes down on the page, or up: the smallest hindrance of FR-16. */
export function down() {
  return fireEvent.pointerDown(document.body, { button: 0, buttons: 1 });
}

export function up() {
  return fireEvent.pointerUp(document.body, { button: 0 });
}

/** One entry of X, at this file, under its id. */
export async function recorded(world: World, file = SCHEMA_X.file, seed: Seed = SCHEMA_X) {
  const mine = (await world.entries()).filter((entry) => entry.id === seed.id);

  expect(mine).toHaveLength(1);
  expect(mine[0]!.file).toBe(file);
}
