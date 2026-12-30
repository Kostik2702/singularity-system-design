// The window of the way out, of the close and the red bar tell what was not saved, with the reason and the path of that
// very refusal. The texts are typed by hand from docs/contracts/ux.md.
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '@/i18n';
import { toJsonText } from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import {
  SCHEMA_X,
  CONTRACTS_PATH_X,
  alerts,
  ctrlS,
  enter,
  hold,
  is,
  listed,
  move,
  ready,
  rename,
  retitle,
  shut,
  store,
} from './apart-room';
import type { Language, Options, Room } from './apart-room';

/** Answers the window that a failed test left open: an unanswered close would hold up the tests after it. */
let answerLeft: (() => Promise<void>) | null = null;

afterEach(async () => {
  await answerLeft?.();
  answerLeft = null;
  shut();
});

const MANIFEST = 'project.json';

type Part = 'contracts' | 'schema';
const WINDOW: Record<Language, Record<Part, string>> = {
  ru: {
    contracts: 'Не удалось сохранить контракты схемы. Правки остались несохранёнными.',
    schema: 'Не удалось сохранить схему. Правки остались несохранёнными.',
  },
  en: {
    contracts: "Could not save the diagram's contracts. The changes are still unsaved.",
    schema: 'Could not save the diagram. The changes are still unsaved.',
  },
  uk: {
    contracts: 'Не вдалося зберегти контракти схеми. Зміни залишилися незбереженими.',
    schema: 'Не вдалося зберегти схему. Зміни залишилися незбереженими.',
  },
};
/** The bar has words of its own, others than those of the window. */
const BAR: Record<Language, Record<Part, string>> = {
  ru: {
    contracts: 'Не удалось сохранить контракты схемы.',
    schema: 'Не удалось сохранить схему.',
  },
  en: {
    contracts: "Could not save the diagram's contracts.",
    schema: 'Could not save the diagram.',
  },
  uk: { contracts: 'Не вдалося зберегти контракти схеми.', schema: 'Не вдалося зберегти схему.' },
};
const REASON: Record<Language, string> = {
  ru: 'Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: ',
  en: 'Check that the folder is writable and try again. File: ',
  uk: 'Перевірте, що тека доступна для запису, і спробуйте ще раз. Файл: ',
};
const FOREIGN =
  'В этой папке теперь другой проект, поэтому приложение ничего в неё не записало. Несохранённые правки, если они есть, остались только в этом окне. Чтобы сохранить их, переименуйте новую папку, верните на её место прежнюю и нажмите «Сохранить». Чтобы работать с новым проектом, вернитесь к списку проектов и откройте его. Файл: ';
const HALF = 'Файл контрактов развёрнутой связи уже записан, а схема — нет.';
const ANSWERS: Record<Language, string[]> = {
  ru: ['Отмена', 'Не сохранять', 'Сохранить'],
  en: ['Cancel', "Don't save", 'Save'],
  uk: ['Скасувати', 'Не зберігати', 'Зберегти'],
};

async function twoSided(world: World) {
  const doc = JSON.parse(await world.get(CONTRACTS_PATH_X)) as { edges: { e_1: object[] } };

  doc.edges.e_1[0] = { ...doc.edges.e_1[0], responsibility: { from: 'A' } };
  await world.put(CONTRACTS_PATH_X, toJsonText(doc));
}

function open(options: Options = {}): Promise<Room> {
  return enter({ autosave: false, prepare: twoSided, ...options });
}

const BACK: Record<Language, string> = { ru: 'К схеме', en: 'Back to schema', uk: 'До схеми' };

/** The title of the contract is edited in the contracts view, and the person is back at the sheet. */
async function edit({ user }: Room, title: string, language: Language = 'ru') {
  act(() => store().select({ nodes: [], edges: ['e_1'] }));
  fireEvent.click(await screen.findByTestId('contracts-entry'));
  const back = () => screen.findAllByRole('button', { name: BACK[language], hidden: true });

  await back();
  await ready();
  retitle(title);
  await user.click((await back())[0]!);
  await screen.findByTestId('title-block');
}

async function reverse({ user }: Room) {
  act(() => store().select({ nodes: [], edges: ['e_1'] }));
  await user.click(await screen.findByTestId('inspector-reverse'));
  await waitFor(() => expect(store().hasUnsavedLink).toBe(true));
}

/** From now on exactly these files refuse. */
function refuse({ tap }: Room, ...ends: string[]) {
  tap.mend();

  for (const one of ends) {
    tap.break('writeText', one);
  }
}

function partOf(path: string) {
  if (path.endsWith(CONTRACTS_PATH_X)) {
    return ['contracts'];
  }

  if (path.endsWith(SCHEMA_X.file)) {
    return ['sheet'];
  }

  return [];
}

function wrote({ tap }: Room, from: number): string[] {
  return tap.log
    .slice(from)
    .filter((one) => one.op === 'writeText')
    .flatMap(({ path }) => partOf(path));
}

/** `act` that ends with a refusal; gives the parts it asked to write. */
async function refused(room: Room, run: () => Promise<unknown>): Promise<string[]> {
  const from = room.tap.log.length;
  let ended = 0;
  const look = new MutationObserver(() => {
    ended += 1;
  });

  look.observe(screen.getByTestId('save-status'), { attributes: true });
  await run();
  await waitFor(() => expect(ended).toBeGreaterThan(0));
  await is('error');
  look.disconnect();

  return wrote(room, from);
}

function press({ user }: Room) {
  return user.click(screen.getByTestId('btn-save'));
}

const WAYS = ['the way out', 'the close'] as const;

type Way = (typeof WAYS)[number];
const ID: Record<Way, string> = { 'the way out': 'leave', 'the close': 'close-guard' };

/** The person asks for the way; the window of it is up. */
async function go(room: Room, way: Way) {
  const closing = way === 'the close' ? room.close() : null;

  if (!closing) {
    await room.user.click(screen.getByTestId('btn-back'));
  }

  await screen.findByTestId(`${ID[way]}-save`);
  answerLeft = async () => {
    const cancel = screen.queryByTestId(`${ID[way]}-cancel`);

    if (cancel) {
      fireEvent.click(cancel);
    }

    await closing?.done;
  };

  return {
    dialog: () => screen.getByTestId(`${ID[way]}-save`).closest<HTMLElement>('[role=dialog]')!,
    answer: (what: 'save' | 'cancel' | 'discard') =>
      room.user.click(screen.getByTestId(`${ID[way]}-${what}`)),
    async cancel() {
      await room.user.click(screen.getByTestId(`${ID[way]}-cancel`));
      await closing?.done;
      answerLeft = null;

      if (closing) {
        expect(closing.stopped()).toBe(true);
      }
    },
  };
}

type Asked = Awaited<ReturnType<typeof go>>;

function buttons(at: Asked) {
  return [...at.dialog().querySelectorAll('button')].map((one) => one.textContent);
}

function reasonsIn(at: Asked) {
  return [...at.dialog().querySelectorAll('[role=alert]')].map((one) => one.textContent!);
}

interface Told {
  words: string;
  reason: string;
  file: string;
}

/** One text: the words, the reason, the file, and nothing else but the folder before the file. */
function expectTold(all: string[], { words, reason, file }: Told) {
  expect(all).toHaveLength(1);
  expect(all[0]!.slice(0, words.length + 1 + reason.length)).toBe(`${words} ${reason}`);
  expect(all[0]!.slice(words.length + 1 + reason.length)).toMatch(/^\/[^ ]*$/);
  expect(all[0]!.slice(-file.length - 1)).toBe(`/${file}`);
}

interface WindowText {
  file: string;
  language?: Language;
  why?: string;
}

function expectWindowTells(
  at: Asked,
  part: Part,
  { file, language = 'ru', why = REASON[language] }: WindowText,
) {
  expectTold(reasonsIn(at), { words: WINDOW[language][part], reason: why, file });
}

interface BarText {
  file: string;
  language?: Language;
  why?: string;
}

/** The bar of the sheet, not the text of the window. */
function expectBarTells(part: Part, { file, language = 'ru', why = REASON[language] }: BarText) {
  expectTold(
    alerts().filter(
      (one) => !Object.values(WINDOW[language]).some((words) => one.startsWith(words)),
    ),
    { words: BAR[language][part], reason: why, file },
  );
}

describe('S-1 the contracts alone were refused: the window speaks of them', () => {
  it.each(
    (['ru', 'en', 'uk'] as const).flatMap((language) =>
      WAYS.map((way) => [language, way] as const),
    ),
  )('%s, %s', async (language, way) => {
    const room = await open({ autosave: true, language });

    refuse(room, CONTRACTS_PATH_X);
    await edit(room, 't1', language);
    await is('error');
    const at = await go(room, way);

    expectWindowTells(at, 'contracts', { file: CONTRACTS_PATH_X, language });
    expect(at.dialog().textContent).not.toContain(BAR[language].schema);
    expect(buttons(at)).toEqual(ANSWERS[language]);
    expectBarTells('contracts', { file: CONTRACTS_PATH_X, language });
    await at.cancel();
  });
  it.each(WAYS)('the file is written, its record is refused: the contracts, %s', async (way) => {
    const room = await open({ autosave: true });

    refuse(room, MANIFEST);
    await edit(room, 't1');
    await is('error');
    const at = await go(room, way);

    expectWindowTells(at, 'contracts', { file: MANIFEST });
    expectBarTells('contracts', { file: MANIFEST });
    await at.cancel();
  });
});

describe('S-2 the sheet was refused: its words, its path', () => {
  it.each(WAYS)('both files, %s', async (way) => {
    const room = await open({ autosave: true });

    refuse(room, SCHEMA_X.file, CONTRACTS_PATH_X);
    await edit(room, 't1');
    move();
    await is('error');
    const at = await go(room, way);

    expectWindowTells(at, 'schema', { file: SCHEMA_X.file });
    expectBarTells('schema', { file: SCHEMA_X.file });
    expect(buttons(at)).toEqual(ANSWERS.ru);
    await at.cancel();
  });
  it.each(WAYS)('both files are written, project.json refuses, %s', async (way) => {
    const room = await open({ autosave: true });

    refuse(room, MANIFEST);
    await edit(room, 't1');
    move();
    await is('error');
    const at = await go(room, way);

    expectWindowTells(at, 'schema', { file: MANIFEST });
    expectBarTells('schema', { file: MANIFEST });
    await at.cancel();
  });
  it.each(WAYS)('the sheet alone (as before), %s', async (way) => {
    const room = await open({ autosave: true });

    refuse(room, SCHEMA_X.file);
    move();
    await is('error');
    const at = await go(room, way);

    expectWindowTells(at, 'schema', { file: SCHEMA_X.file });
    expectBarTells('schema', { file: SCHEMA_X.file });
    expect(buttons(at)).toEqual(ANSWERS.ru);
    await at.cancel();
  });
});

describe('S-3 after the refusal of the sheet the contracts were written alone', () => {
  it('beside the returned X, they pass: the bar and the close speak of the sheet', async () => {
    const room = await open();

    move();
    await edit(room, 't1');
    refuse(room, SCHEMA_X.file, CONTRACTS_PATH_X);
    expect(await refused(room, () => press(room))).toEqual(['sheet', 'contracts']);
    await room.user.click(screen.getByTestId('btn-undo'));
    expect(store()).toMatchObject({ hasUnsavedContracts: false, hasUnsavedSchema: true });
    refuse(room, SCHEMA_X.file);
    await room.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
    await room.world.remove(CONTRACTS_PATH_X);
    const from = room.tap.log.length;

    await rename(room.user, 'Доставка', 'Склады');
    await waitFor(() => expect(listed()).toContain('Склады'));
    await waitFor(async () => expect(await room.world.has(CONTRACTS_PATH_X)).toBe(true));
    await is('error');
    expect(new Set(wrote(room, from))).toEqual(new Set(['contracts']));
    expectBarTells('schema', { file: SCHEMA_X.file });
    const at = await go(room, 'the close');

    expect(reasonsIn(at)).toEqual([]);
    await at.answer('save');
    await waitFor(() => expect(reasonsIn(at)).toHaveLength(1));
    expectWindowTells(at, 'schema', { file: SCHEMA_X.file });
    await at.cancel();
  });
  it('a reversal with the sheet refused, then the contracts refused', async () => {
    const room = await open();

    await reverse(room);
    refuse(room, SCHEMA_X.file);
    expect(await refused(room, () => press(room))).toEqual(['contracts', 'sheet']);
    await edit(room, 't1');
    refuse(room, CONTRACTS_PATH_X);
    expect(await refused(room, () => press(room))).toEqual(['contracts']);
    expectBarTells('schema', { file: SCHEMA_X.file });
    const at = await go(room, 'the close');

    await at.answer('save');
    await waitFor(() => expect(reasonsIn(at)).toHaveLength(1));
    expectWindowTells(at, 'schema', { file: SCHEMA_X.file });
    expectBarTells('schema', { file: SCHEMA_X.file });
    expect(buttons(at)).toEqual(['Отмена', 'Сохранить']);
    await at.cancel();
  });
});

describe('S-4 a save under the open window changes its text', () => {
  /** Ctrl+S with the first write held: until its end the window says what it said. */
  async function saveUnder(room: Room, at: Asked, first: string): Promise<string[]> {
    const before = at.dialog().textContent;
    const gate = hold(room.tap, 'writeText', first);

    return refused(room, async () => {
      await ctrlS(room.user);
      await waitFor(() => expect(gate.reached()).toBe(true));
      expect(at.dialog().textContent).toBe(before);
      await gate.release();
    });
  }

  async function inEnglish(at: Asked, part: Part, file: string) {
    await act(async () => {
      await setLanguage('en');
    });
    expectWindowTells(at, part, { file, language: 'en' });
    expectBarTells(part, { file, language: 'en' });
  }

  it('the close: the contracts, then both', async () => {
    const room = await open();

    await edit(room, 't1');
    move();
    const at = await go(room, 'the close');

    expect(reasonsIn(at)).toEqual([]);
    refuse(room, CONTRACTS_PATH_X);
    expect(await saveUnder(room, at, SCHEMA_X.file)).toEqual(['sheet', 'contracts']);
    expectWindowTells(at, 'contracts', { file: CONTRACTS_PATH_X });
    expectBarTells('contracts', { file: CONTRACTS_PATH_X });
    move();
    refuse(room, SCHEMA_X.file, CONTRACTS_PATH_X);
    expect(await saveUnder(room, at, SCHEMA_X.file)).toEqual(['sheet', 'contracts']);
    expectWindowTells(at, 'schema', { file: SCHEMA_X.file });
    expectBarTells('schema', { file: SCHEMA_X.file });
    await inEnglish(at, 'schema', SCHEMA_X.file);
    await at.cancel();
  });
  it('the way out: both, then the contracts', async () => {
    const room = await open();

    await edit(room, 't1');
    move();
    const at = await go(room, 'the way out');

    expect(reasonsIn(at)).toEqual([]);
    refuse(room, SCHEMA_X.file, CONTRACTS_PATH_X);
    expect(await saveUnder(room, at, SCHEMA_X.file)).toEqual(['sheet', 'contracts']);
    expectWindowTells(at, 'schema', { file: SCHEMA_X.file });
    expectBarTells('schema', { file: SCHEMA_X.file });
    refuse(room, CONTRACTS_PATH_X);
    expect(await saveUnder(room, at, SCHEMA_X.file)).toEqual(['sheet', 'contracts']);
    expectWindowTells(at, 'contracts', { file: CONTRACTS_PATH_X });
    expectBarTells('contracts', { file: CONTRACTS_PATH_X });
    await inEnglish(at, 'contracts', CONTRACTS_PATH_X);
    await at.cancel();
  });
});

/** Another project lies in the folder; gives the way to put the former one back. */
async function swap({ world }: Room) {
  const was = await world.get(MANIFEST);

  await world.put(MANIFEST, toJsonText({ ...(JSON.parse(was) as object), id: 'prj_other' }));

  return () => world.put(MANIFEST, was);
}

describe('S-5 another project in the folder: the reason and «Не сохранять» agree', () => {
  it.each(WAYS)('the contracts were the last to be refused, %s', async (way) => {
    const room = await open();

    await reverse(room);
    refuse(room, SCHEMA_X.file);
    expect(await refused(room, () => press(room))).toEqual(['contracts', 'sheet']);
    await edit(room, 't1');
    const at = await go(room, way);

    expect(buttons(at)).toEqual(['Отмена', 'Сохранить']);
    refuse(room);
    const back = await swap(room);

    await refused(room, () => ctrlS(room.user));
    await waitFor(() => expect(buttons(at)).toEqual(ANSWERS.ru));
    expectWindowTells(at, 'schema', { file: MANIFEST, language: 'ru', why: FOREIGN });
    expectBarTells('schema', { file: MANIFEST, language: 'ru', why: FOREIGN });
    await back();
    refuse(room, CONTRACTS_PATH_X);
    expect(await refused(room, () => ctrlS(room.user))).toEqual(['contracts']);
    await waitFor(() => expect(buttons(at)).toEqual(['Отмена', 'Сохранить']));
    expectWindowTells(at, 'schema', { file: SCHEMA_X.file });
    expectBarTells('schema', { file: SCHEMA_X.file });
    await at.cancel();
  });
  it('the sheet was refused for it, then the contracts for the write (G-4): the last reason', async () => {
    const room = await open();

    await reverse(room);
    refuse(room, SCHEMA_X.file);
    await refused(room, () => press(room));
    refuse(room);
    const back = await swap(room);

    // the contracts are on disk: the sheet alone is left, and it is the one refused
    await refused(room, () => press(room));
    expectBarTells('schema', { file: MANIFEST, language: 'ru', why: FOREIGN });
    await back();
    await edit(room, 't1');
    refuse(room, CONTRACTS_PATH_X);
    expect(await refused(room, () => press(room))).toEqual(['contracts']);
    expectBarTells('schema', { file: CONTRACTS_PATH_X });
    const at = await go(room, 'the way out');

    expect(buttons(at)).toEqual(['Отмена', 'Сохранить']);
    await at.answer('save');
    await waitFor(() => expect(reasonsIn(at)).toHaveLength(1));
    expectWindowTells(at, 'schema', { file: CONTRACTS_PATH_X });
    await at.cancel();
  });
  it.each(WAYS)(
    'the contracts alone were refused for it: their words, that reason, %s',
    async (way) => {
      const room = await open({ autosave: true });

      await swap(room);
      await edit(room, 't1');
      await is('error');
      const at = await go(room, way);

      expectWindowTells(at, 'contracts', { file: MANIFEST, language: 'ru', why: FOREIGN });
      expectBarTells('contracts', { file: MANIFEST, language: 'ru', why: FOREIGN });
      expect(buttons(at)).toEqual(ANSWERS.ru);
      await at.cancel();
    },
  );
});

describe('S-6 a reversal: the contracts are written, their record is not', () => {
  it.each(WAYS)('the window speaks of the schema, %s', async (way) => {
    const room = await open();

    await reverse(room);
    refuse(room, MANIFEST);
    expect(await refused(room, () => press(room))).toEqual(['contracts']);
    const at = await go(room, way);

    await at.answer('save');
    await waitFor(() => expect(reasonsIn(at)).toHaveLength(1));
    expectWindowTells(at, 'schema', { file: MANIFEST });
    expect(at.dialog().textContent).toContain(HALF);
    expect(at.dialog().textContent).not.toContain(BAR.ru.contracts);
    expect(buttons(at)).toEqual(['Отмена', 'Сохранить']);
    // the bar stays the same whatever the window says
    expectBarTells('contracts', { file: MANIFEST });
    await at.cancel();
  });
});

describe('beyond the scenarios: the close waits for a write', () => {
  it('«Сохранение…», the long write and «Ждать дальше», then the refusal of the contracts', async () => {
    const room = await open();

    await edit(room, 't1');
    const at = await go(room, 'the close');

    refuse(room, CONTRACTS_PATH_X);
    const gate = hold(room.tap, 'writeText', CONTRACTS_PATH_X);

    await at.answer('save');
    const saving = () => screen.getByTestId<HTMLButtonElement>('close-guard-save');

    await waitFor(() => expect(saving().textContent).toBe('Сохранение…'));
    expect(saving().disabled).toBe(true);
    expect(reasonsIn(at)).toEqual([]);
    const wait = await screen.findByTestId('close-guard-wait', {}, { timeout: 12_000 });
    const slow = wait.closest<HTMLElement>('[role=dialog]')!;

    expect(slow.textContent).toContain('Запись идёт дольше обычного.');
    expect(slow.querySelectorAll('[role=alert]')).toHaveLength(0);
    await room.user.click(wait);
    await waitFor(() => expect(saving().textContent).toBe('Сохранение…'));
    await gate.release();
    await waitFor(() => expect(reasonsIn(at)).toHaveLength(1));
    expectWindowTells(at, 'contracts', { file: CONTRACTS_PATH_X });
    expect(buttons(at)).toEqual(ANSWERS.ru);
    await at.cancel();
  });
});
