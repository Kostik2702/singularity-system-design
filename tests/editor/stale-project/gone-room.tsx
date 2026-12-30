// The application itself over a project in which another program takes schemas away. Texts are typed by hand.
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, vi } from 'vitest';
import { App } from '@/app/App';
import type { Platform } from '@/common/types/app/platform';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorProvider } from '@/editor';
import { SETTINGS_DIR, SETTINGS_PATH, makePlatform } from '@/features/app-context/test-support';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import {
  SCHEMA_V,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  cleanup as cleanupFolders,
  createWorld,
} from '@tests/storage/stale-project/gone';
import type { Kind } from '@tests/storage/stale-project/gone';
import { Tap, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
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

export type Language = 'ru' | 'en' | 'uk';
export const REMOVED: Record<Language, string> = {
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
  language?: Language;
  prepare?: (at: World) => Promise<unknown>;
}
interface SettingsOfRun {
  kind: Options['kind'];
  autosave: boolean;
  language: Language;
}

/** The settings file of the run: in the folder of the project on a real disk, else at its usual place. */
async function writeSettings(world: World, { kind, autosave, language }: SettingsOfRun) {
  const isDisk = kind === 'disk';

  await world.inner.mkdir(SETTINGS_DIR.startsWith('/') && isDisk ? world.root : SETTINGS_DIR);
  const settings = isDisk ? world.inner.join(world.root, '.settings.json') : SETTINGS_PATH;

  await saveSettings(world.inner, settings, {
    ...DEFAULT_SETTINGS,
    autosave,
    language,
    projectsRoot: world.root,
  });

  return settings;
}

/** The project is open, its first schema on the sheet. Every edge has one contract. */
export async function enter(options: Options = {}) {
  const { autosave = true, language = 'ru' } = options;
  const seeds = options.seeds ?? [SCHEMA_X, SCHEMA_Y, SCHEMA_Z, SCHEMA_V];
  const world = await createWorld(options.kind ?? 'memory', seeds);

  for (const one of seeds) {
    const sheet = schemaOf(one.id, one.name) as unknown as { edges: object[] };

    await world.put(
      one.file,
      toJsonText({ ...sheet, edges: sheet.edges.map((edge) => ({ ...edge, contractCount: 1 })) }),
    );
  }

  await options.prepare?.(world);
  const settings = await writeSettings(world, { kind: options.kind, autosave, language });
  const tap = new Tap(world.inner);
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

  return { world, tap, user };
}

export type Room = Awaited<ReturnType<typeof enter>>;
export async function shut(): Promise<void> {
  cleanup();
  // a row that held the focus answers its removal two timer turns later (schema-list.tsx): not after the DOM is gone
  await new Promise((resolve) => setTimeout(resolve, 20));
  probe.store = null;
  await cleanupFolders();
}

function rows(): HTMLElement[] {
  return screen.queryAllByTestId('schema-item');
}

function main(row: HTMLElement): HTMLElement {
  return within(row).getAllByRole('button')[0]!;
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
  return screen.queryAllByRole('alert').map((one) => one.textContent!);
}

export function body(): string {
  return document.body.textContent!;
}

/** No message, no window, no bar. */
export function quiet() {
  expect(alerts()).toEqual([]);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(body()).not.toMatch(LATER);

  for (const one of Object.values(REMOVED)) {
    expect(body()).not.toContain(one);
  }
}

export function state() {
  return screen.getByTestId('save-status').dataset['state'];
}

export function send(command: object) {
  act(() => {
    expect(probe.store!.getState().dispatch(command as EditorCommand)).toMatchObject({ ok: true });
  });
}

let place = 40;

/** An edit of the open sheet; gives the new place of its node. */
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

export function placeHere(): number {
  return probe.store!.getState().schema.layout.nodes['n_1']!.x;
}

/** X is edited, and the automatic save has written it. */
export async function autosaved(world: World, file = SCHEMA_X.file): Promise<void> {
  const x = move();

  await waitFor(async () => expect(await placeOf(world, file)).toBe(x));
  await waitFor(() => expect(state()).toBe('saved'));
}

export async function select(user: Room['user'], name: string) {
  await user.click(opener(name));
  await waitFor(() => expect(active()).toBe(name));
  await screen.findByTestId('title-block');
}

export function nameField() {
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Название схемы' });
}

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

/** "Start over", confirmed. */
export async function startOver(user: Room['user']) {
  await user.click(screen.getByRole('button', { name: 'Начать заново' }));
  const dialog = await screen.findByRole('dialog');

  await user.click(within(dialog).getByRole('button', { name: 'Начать заново' }));
}

/** What stands in the panel of the blocked view as an answer to "Start over"; null while there is none. */
export function refusal(): string | null {
  return (
    [...screen.getByTestId('contracts-block-text').children].find(
      (element) => element.tagName !== 'P',
    )?.textContent ?? null
  );
}

export function blocked() {
  return screen.queryByTestId('contracts-block-text') !== null;
}
