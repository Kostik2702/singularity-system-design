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
import { App } from '../../../src/app/App';
import { stubSheetDom } from '../../../src/canvas/fixtures-dom';
import type { CloseRequest, Platform } from '../../../src/common/types/app/platform';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { EditorCommand } from '../../../src/common/types/editor/editor-command';
import type { EditorProvider } from '../../../src/editor';
import {
  SETTINGS_DIR,
  SETTINGS_PATH,
  makePlatform,
} from '../../../src/features/app-context/test-support';
import { StorageError } from '../../../src/storage/errors';
import { contractsFileOf } from '../../../src/storage/projects';
import { DEFAULT_SETTINGS, saveSettings } from '../../../src/storage/settings';
import { Tap, memoryWorld, schemaOf, text } from '../../storage/stale-project/support';
import type { Op, RawEntry, Seed, World } from '../../storage/stale-project/support';

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });

export const X: Seed = { id: 'sch_x', name: 'Заказы', file: 'schemas/x.json' };
export const Y: Seed = { id: 'sch_y', name: 'Оплата', file: 'schemas/y.json', contracts: false };
export const Z: Seed = { id: 'sch_z', name: 'Доставка', file: 'schemas/z.json', contracts: false };
/** Another schema of the same name as X. */
export const TWIN: Seed = {
  id: 'sch_twin',
  name: 'Заказы',
  file: 'schemas/twin.json',
  contracts: false,
};
export const XC = contractsFileOf(X.file);

export type Lang = 'ru' | 'en' | 'uk';
export const TITLE: Record<Lang, string> = {
  ru: 'Схема сохранена отдельно',
  en: 'Diagram saved separately',
  uk: 'Схему збережено окремо',
};
export const TEXT: Record<Lang, (name: string) => string> = {
  ru: (n) =>
    `Схему «${n}» убрали из проекта вне этого окна. Ваши правки сохранены отдельной схемой с тем же названием.`,
  en: (n) =>
    `Diagram “${n}” was removed from the project outside this window. Your changes were saved as a separate diagram with the same name.`,
  uk: (n) =>
    `Схему «${n}» прибрали з проєкту поза цим вікном. Ваші зміни збережено окремою схемою з тією самою назвою.`,
};
export const PHRASE: Record<Lang, string> = {
  ru: 'Её контракты не восстановлены: во время сохранения они не были открыты.',
  en: 'Its contracts were not restored: they were not open during the save.',
  uk: 'Її контракти не відновлено: під час збереження їх не було відкрито.',
};
export const KEEP: Record<Lang, string> = { ru: 'Оставить', en: 'Keep', uk: 'Залишити' };
export const DELETE: Record<Lang, string> = {
  ru: 'Удалить схему',
  en: 'Delete diagram',
  uk: 'Видалити схему',
};
export const BAR = (name: string) =>
  `Схему «${name}» убрали из проекта вне этого окна. Она открыта только здесь и исчезнет, если уйти без сохранения.`;
export const REMOVED = 'Её больше нет в проекте: схему убрали вне этого окна.';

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

/** Everything of the two messages that was ever on the screen, however short. */
export interface Seen {
  /** The texts of the windows «saved separately», in the order they came. */
  windows: string[];
  /** The most dialogs that were open at once. */
  most: number;
  /** What became of the bar: '+' it came, '-' it went. */
  bar: string;
}
const windowsNow = (): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>('[role=dialog]')].filter((one) =>
    Object.values(TITLE).some((title) => one.querySelector('h2')?.textContent === title),
  );

/** The bars of the lost schema; not those of the sheet kept hidden under the contracts. */
export const bars = (): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>('[role=status]')].filter(
    (one) =>
      /исчезнет, если уйти без сохранения/.test(one.textContent!) && !one.closest('[hidden]'),
  );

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
  language?: Lang;
  prepare?: (w: World) => Promise<unknown>;
  /** An existing folder: the application is started again over it. */
  world?: World;
}
let stop = () => {};

/** The project is open, its first schema on the sheet. The edge of a schema with contracts counts one. */
export async function enter(options: Options = {}) {
  stubSheetDom();
  const { autosave = true, language = 'ru', seeds = [X, Y, Z] } = options;
  const w = options.world ?? (await memoryWorld(seeds));

  if (!options.world) {
    for (const one of seeds) {
      if (one.contracts === false) {
        continue;
      }

      const sheet = schemaOf(one.id, one.name) as unknown as { edges: object[] };
      const edges = sheet.edges.map((e) => ({ ...e, contractCount: 1 }));

      await w.put(one.file, text({ ...sheet, edges }));
    }

    await options.prepare?.(w);
    await w.inner.mkdir(SETTINGS_DIR);
  }

  await saveSettings(w.inner, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    autosave,
    language,
    projectsRoot: w.root,
  });
  const tap = new Tap(w.inner);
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
    w,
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
export async function takeOut(w: World, ...gone: Seed[]) {
  const ids = gone.map((one) => one.id);
  const entries = (await w.entries()).filter((e) => ids.includes(e.id));
  const files: Record<string, string> = {};

  await w.edit((all) => all.filter((e) => !ids.includes(e.id)));

  for (const e of entries) {
    for (const file of [e.file, contractsFileOf(e.file)]) {
      if (!(await w.has(file))) {
        continue;
      }

      files[file] = await w.get(file);
      await w.remove(file);
    }
  }

  return { entries, files };
}

export type Taken = Awaited<ReturnType<typeof takeOut>>;
/** «Вернули»: what was taken lies there again, first in the list; `change` makes other sheets of them. */
export async function putBack(
  w: World,
  { entries, files }: Taken,
  change: (content: string) => string = (content) => content,
) {
  for (const [file, content] of Object.entries(files)) {
    await w.put(file, change(content));
  }

  await w.edit((all) => [...entries, ...all.filter((e) => !entries.some((b) => b.id === e.id))]);
}

/** Another schema with an entry of its own, laid where X was. */
export const W: RawEntry = { id: 'sch_w', file: X.file, name: 'Склад' };
export async function layW(w: World): Promise<string> {
  const content = text(schemaOf(W.id, W.name, 'of W'));

  await w.put(W.file, content);
  await w.edit((all) => [...all, W]);

  return content;
}

/** The next `times` calls fail. */
export const failTimes = (tap: Tap, op: Op, ends: string, times: number) => {
  for (let i = 0; i < times; i += 1) {
    tap.before(op, ends, 1, () => {
      throw new StorageError('io', `refused ${op}: ${ends}`, { path: ends });
    });
  }
};

/** The next call waits until `release`. */
export function hold(tap: Tap, op: Op, ends: string) {
  let release = () => {};
  let reached = false;
  const gate = new Promise<void>((done) => (release = done));

  tap.before(op, ends, 1, () => {
    reached = true;

    return gate;
  });

  return { release: () => act(async () => release()), reached: () => reached };
}

export const pause = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));
/** After the last write and the last hindrance: a window that was to come would be there by now (NFR-3: 500 ms). */
export const settle = () => pause(700);
export const apart = (): HTMLElement | null => {
  const all = windowsNow();

  expect(all.length).toBeLessThanOrEqual(1);

  return all[0] ?? null;
};

export const comes = () =>
  waitFor(() => expect(apart()).not.toBeNull(), { timeout: 5000 }).then(() => apart()!);
export const said = () => apart()!.querySelector('p')!.textContent!;
const press = (within_: HTMLElement, name: string) => within(within_).getByRole('button', { name });

export async function keep(user: Room['user'], language: Lang = 'ru') {
  await user.click(press(apart()!, KEEP[language]));
  await waitFor(() => expect(apart()).toBeNull());
}

export const askDelete = (user: Room['user']) => user.click(press(apart()!, DELETE.ru));
/** The usual question about the deletion. */
export const question = async (): Promise<HTMLElement> => {
  let found: HTMLElement | undefined;

  await waitFor(() => {
    const all = [...document.querySelectorAll<HTMLElement>('[role=dialog]')];

    found = all.find((one) => /Удалить схему «/.test(one.textContent!));
    expect(found).toBeDefined();
  });

  return found!;
};

export const answer = async (user: Room['user'], name: string) =>
  user.click(press(await question(), name));

/** The bar, one of it; its button and its cross. */
export const bar = (): HTMLElement => {
  const all = bars();

  expect(all).toHaveLength(1);

  return all[0]!;
};

export const barComes = () => waitFor(() => bar(), { timeout: 5000 });
export const barGoes = () => waitFor(() => expect(bars()).toHaveLength(0), { timeout: 5000 });
export const barButton = () => press(bar(), 'Сохранить схему');
export const barCross = () => press(bar(), 'Закрыть');

const rows = (): HTMLElement[] => screen.queryAllByTestId('schema-item');
const main = (row: HTMLElement): HTMLElement =>
  within(row).getAllByRole('button', { hidden: true })[0]!;

export const listed = (): string[] => rows().map((row) => main(row).textContent!);
export const item = (name: string): HTMLElement =>
  rows().find((row) => main(row).textContent === name)!;
export const opener = (name: string): HTMLElement => main(item(name));
export const active = (): string | null =>
  rows()
    .filter((row) => row.dataset['active'] === 'true')
    .map((row) => main(row).textContent!)[0] ?? null;
export const alerts = (): string[] =>
  screen
    .queryAllByRole('alert', { hidden: true })
    .filter((one) => !one.closest('[hidden]'))
    .map((one) => one.textContent!);
export const status = () => screen.getByTestId('save-status').dataset['state'];
export const is = (state: string) => waitFor(() => expect(status()).toBe(state), { timeout: 8000 });

export const store = () => probe.store!.getState();
export const send = (command: object) =>
  act(() => {
    expect(store().dispatch(command as EditorCommand)).toMatchObject({ ok: true });
  });
let place = 40;

/** «Правка»: the node of the open sheet is moved; gives its new place. */
export const move = (): number => {
  place += 8;
  send({ type: 'moveNodes', moves: [{ id: 'n_1', x: place, y: 80 }] });

  return place;
};

export const placeOf = async (w: World, rel: string): Promise<number> =>
  (JSON.parse(await w.get(rel)) as { layout: { nodes: { n_1: { x: number } } } }).layout.nodes.n_1
    .x;
export const placed = (w: World, rel: string, x: number) =>
  waitFor(async () => expect(await placeOf(w, rel)).toBe(x), { timeout: 8000 });
export const retitle = (value: string) =>
  send({ type: 'setContractValue', edgeId: 'e_1', contractId: 'c_1', path: ['title'], value });
export const titleOf = async (w: World, rel = XC): Promise<string | null> => {
  if (!(await w.has(rel))) {
    return null;
  }

  const doc = JSON.parse(await w.get(rel)) as { edges: { e_1: { title?: string }[] } };

  return doc.edges.e_1[0]!.title ?? '';
};

export const save = (user: Room['user']) => user.click(screen.getByTestId('btn-save'));
export const ctrlS = (user: Room['user']) => user.keyboard('{Control>}s{/Control}');
export const select = async (user: Room['user'], name: string) => {
  await user.click(opener(name));
  await waitFor(() => expect(active()).toBe(name));
};

export const nameField = () =>
  screen.getByRole<HTMLInputElement>('textbox', { name: 'Название схемы' });
export const openName = (user: Room['user'], name: string) =>
  user.click(within(item(name)).getByRole('button', { name: 'Переименовать' }));
export async function rename(user: Room['user'], from: string, to: string) {
  await openName(user, from);
  await user.clear(nameField());
  await user.type(nameField(), `${to}{Enter}`);
}

/** The rename of Z tells the window what is lost. */
export async function learn(user: Room['user'], to = 'Склады') {
  // a lost open schema stands last
  const from = listed().findLast((name) => name !== X.name)!;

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

export const ready = () =>
  waitFor(() => expect(store().contracts).toMatchObject({ kind: 'ready' }), { timeout: 8000 });

/** A mouse button goes down on the page, or up: the smallest hindrance of FR-16. */
export const down = () => fireEvent.pointerDown(document.body, { button: 0, buttons: 1 });
export const up = () => fireEvent.pointerUp(document.body, { button: 0 });

/** One entry of X, at this file, under its id. */
export const recorded = async (w: World, file = X.file, seed: Seed = X) => {
  const mine = (await w.entries()).filter((e) => e.id === seed.id);

  expect(mine).toHaveLength(1);
  expect(mine[0]!.file).toBe(file);
};
