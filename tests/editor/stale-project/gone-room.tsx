// SSD-835 (tester): the application itself over a project in which another program takes schemas away. Texts are typed by
// hand from the ticket (SSD-891) and from the tickets that brought the older ones.
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, vi } from 'vitest';
import { App } from '../../../src/app/App';
import type { Platform } from '../../../src/common/types/app/platform';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { EditorCommand } from '../../../src/common/types/editor/editor-command';
import type { EditorProvider } from '../../../src/editor';
import {
  SETTINGS_DIR,
  SETTINGS_PATH,
  makePlatform,
} from '../../../src/features/app-context/test-support';
import { DEFAULT_SETTINGS, saveSettings } from '../../../src/storage/settings';
import { V, X, Y, Z, cleanup as cleanupFolders, world } from '../../storage/stale-project/gone';
import type { Kind } from '../../storage/stale-project/gone';
import { Tap, schemaOf, text } from '../../storage/stale-project/support';
import type { Seed, World } from '../../storage/stale-project/support';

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

export type Lang = 'ru' | 'en' | 'uk';
export const REMOVED: Record<Lang, string> = {
  ru: 'Её больше нет в проекте: схему убрали вне этого окна.',
  en: 'It is no longer in the project: the diagram was removed outside this window.',
  uk: 'Її більше немає в проєкті: схему прибрали поза цим вікном.',
};
/** The two messages of the second part of the ticket, by a piece of each: neither is expected in these suites. */
const LATER = /Схема сохранена отдельно|исчезнет, если уйти без сохранения/;

export interface Options {
  kind?: Kind;
  seeds?: readonly Seed[];
  autosave?: boolean;
  language?: Lang;
  prepare?: (w: World) => Promise<unknown>;
}
/** The project is open, its first schema on the sheet. Every edge has one contract. */
export async function enter(options: Options = {}) {
  const { autosave = true, language = 'ru' } = options;
  const w = await world(options.kind ?? 'memory', options.seeds ?? [X, Y, Z, V]);

  for (const one of options.seeds ?? [X, Y, Z, V]) {
    const sheet = schemaOf(one.id, one.name) as unknown as { edges: object[] };

    await w.put(
      one.file,
      text({ ...sheet, edges: sheet.edges.map((e) => ({ ...e, contractCount: 1 })) }),
    );
  }

  await options.prepare?.(w);
  await w.inner.mkdir(
    SETTINGS_DIR.startsWith('/') && options.kind === 'disk' ? w.root : SETTINGS_DIR,
  );
  const settings = options.kind === 'disk' ? w.inner.join(w.root, '.settings.json') : SETTINGS_PATH;

  await saveSettings(w.inner, settings, {
    ...DEFAULT_SETTINGS,
    autosave,
    language,
    projectsRoot: w.root,
  });
  const tap = new Tap(w.inner);
  const platform: Platform = {
    ...makePlatform(tap),
    settingsPath: settings,
    onCloseRequested: async () => () => undefined,
  };

  render(<App platform={async () => platform} />);
  const user = userEvent.setup();

  await user.click(await screen.findByTestId('project-row'));
  await screen.findByTestId('title-block');
  tap.log = [];

  return { w, tap, user };
}

export type Room = Awaited<ReturnType<typeof enter>>;
export async function shut(): Promise<void> {
  cleanup();
  // a row that held the focus answers its removal two timer turns later (schema-list.tsx): not after the DOM is gone
  await new Promise((resolve) => setTimeout(resolve, 20));
  probe.store = null;
  await cleanupFolders();
}

const rows = (): HTMLElement[] => screen.queryAllByTestId('schema-item');
const main = (row: HTMLElement): HTMLElement => within(row).getAllByRole('button')[0]!;

export const listed = (): string[] => rows().map((row) => main(row).textContent!);
export const item = (name: string): HTMLElement =>
  rows().find((row) => main(row).textContent === name)!;
export const opener = (name: string): HTMLElement => main(item(name));
export const active = (): string | null =>
  rows()
    .filter((row) => row.dataset['active'] === 'true')
    .map((row) => main(row).textContent!)[0] ?? null;
export const alerts = (): string[] => screen.queryAllByRole('alert').map((one) => one.textContent!);
export const body = (): string => document.body.textContent!;
/** No message, no window, no bar. */
export const quiet = () => {
  expect(alerts()).toEqual([]);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(body()).not.toMatch(LATER);

  for (const one of Object.values(REMOVED)) {
    expect(body()).not.toContain(one);
  }
};

export const state = () => screen.getByTestId('save-status').dataset['state'];

export const send = (command: object) =>
  act(() => {
    expect(probe.store!.getState().dispatch(command as EditorCommand)).toMatchObject({ ok: true });
  });
let place = 40;

/** An edit of the open sheet; gives the new place of its node. */
export const move = (): number => {
  place += 8;
  send({ type: 'moveNodes', moves: [{ id: 'n_1', x: place, y: 80 }] });

  return place;
};

export const placeOf = async (w: World, rel: string): Promise<number> =>
  (JSON.parse(await w.get(rel)) as { layout: { nodes: { n_1: { x: number } } } }).layout.nodes.n_1
    .x;
export const placeHere = (): number => probe.store!.getState().schema.layout.nodes['n_1']!.x;
/** X is edited, and the automatic save has written it. */
export async function autosaved(w: World, file = X.file): Promise<void> {
  const x = move();

  await waitFor(async () => expect(await placeOf(w, file)).toBe(x));
  await waitFor(() => expect(state()).toBe('saved'));
}

export const select = async (user: Room['user'], name: string) => {
  await user.click(opener(name));
  await waitFor(() => expect(active()).toBe(name));
  await screen.findByTestId('title-block');
};

export const nameField = () =>
  screen.getByRole<HTMLInputElement>('textbox', { name: 'Название схемы' });
export async function editName(user: Room['user'], from: string, to: string) {
  await user.click(within(item(from)).getByRole('button', { name: 'Переименовать' }));
  await user.clear(nameField());
  await user.type(nameField(), to);
}

export async function rename(user: Room['user'], from: string, to: string) {
  await editName(user, from, to);
  await user.keyboard('{Enter}');
}

export async function askDelete(user: Room['user'], name: string): Promise<HTMLElement> {
  await user.click(within(item(name)).getByRole('button', { name: 'Удалить схему' }));

  return screen.findByRole('dialog');
}

export async function drop(user: Room['user'], name: string) {
  const dialog = await askDelete(user, name);

  await user.click(within(dialog).getByRole('button', { name: 'Удалить' }));
}

export async function create(user: Room['user'], name: string) {
  await user.click(screen.getByTestId('create-schema'));
  await user.clear(nameField());
  await user.type(nameField(), `${name}{Enter}`);
}

export async function toContracts(user: Room['user']) {
  act(() => probe.store!.getState().select({ nodes: [], edges: ['e_1'] }));
  await user.click(await screen.findByTestId('contracts-entry'));
  await screen.findAllByRole('button', { name: 'К схеме' });
}

/** «Начать заново», confirmed. */
export async function startOver(user: Room['user']) {
  await user.click(screen.getByRole('button', { name: 'Начать заново' }));
  const dialog = await screen.findByRole('dialog');

  await user.click(within(dialog).getByRole('button', { name: 'Начать заново' }));
}

/** What stands in the panel of the blocked view as an answer to «Начать заново»; null while there is none. */
export const refusal = (): string | null =>
  [...screen.getByTestId('contracts-block-text').children].find((el) => el.tagName !== 'P')
    ?.textContent ?? null;
export const blocked = () => screen.queryByTestId('contracts-block-text') !== null;
