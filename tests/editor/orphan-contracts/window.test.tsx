// The whole application over a project where contracts lie in place of the sheet of a diagram that left the project.
// The texts are typed by hand from the approved ones.
import { act, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Language } from '@/common/types/i18n/languages';
import { setLanguage } from '@/i18n';
import { LANGUAGES, say } from '@tests/storage/foreign-file/texts';
import { contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import {
  CONTRACTS_PATH_X,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  alerts,
  bar,
  barComes,
  barText,
  enter,
  learn,
  move,
  opener,
  placed,
  ready,
  recorded,
  rename,
  retitle,
  save,
  shut,
  store,
  titleOf,
  toContracts,
  toSheet,
} from '@tests/editor/stale-project/apart/room';
import type { Room } from '@tests/editor/stale-project/apart/room';

afterEach(async () => {
  shut();
  await setLanguage('ru');
});

const REMOVED: Record<Language, string> = {
  ru: 'Её больше нет в проекте: схему убрали вне этого окна.',
  en: 'It is no longer in the project: the diagram was removed outside this window.',
  uk: 'Її більше немає в проєкті: схему прибрали поза цим вікном.',
};

const ORPHAN = toJsonText(contractsOf('sch_gone'));
const NEWER = toJsonText({ ...contractsOf('sch_gone'), formatVersion: 99 });
const LISTED = toJsonText(contractsOf(SCHEMA_Z.id));

const NEXT = 'schemas/x-2.json';
const NEXT_CONTRACTS = 'schemas/x-2.contracts.json';

/** The entry is taken out past the window, and `content` lies in place of the sheet. */
async function replace(world: World, { id, file }: { id: string; file: string }, content: string) {
  await world.edit((all) => all.filter((entry) => entry.id !== id));
  await world.put(file, content);
}

/** The red bar, the only one, ends with these words in every language. */
async function expectTold(words: (language: Language) => string): Promise<void> {
  await waitFor(() => expect(alerts()).toHaveLength(1));

  for (const language of LANGUAGES) {
    await act(async () => {
      await setLanguage(language);
    });

    expect(alerts()).toEqual([expect.stringMatching(/^\S.*\. /)]);
    expect(alerts()[0]?.slice(-words(language).length)).toBe(words(language));
  }
}

async function expectSavedApart(world: World, x: number): Promise<void> {
  await placed(world, NEXT, x);
  await waitFor(() => recorded(world, NEXT));
}

describe('the open diagram with an edit', () => {
  it.each([
    ['its contracts are loaded', { isLoaded: true, title: 'mine' }],
    ['its contracts were not read', { isLoaded: false, title: null }],
  ])('%s: the bar stands, the save goes to the next name', async (_, { isLoaded, title }) => {
    const { world, user } = await enter({ autosave: false });

    if (isLoaded) {
      await toContracts();
      await ready();
      retitle('mine');
      await toSheet(user);
    }

    const x = move();
    const beside = await world.get(CONTRACTS_PATH_X);

    await replace(world, SCHEMA_X, ORPHAN);
    await learn(user);
    await barComes();
    expect(bar().querySelector('span')?.textContent).toBe(barText(SCHEMA_X.name));
    expect(store().schema.layout.nodes['n_1']).toMatchObject({ x });
    await save(user);
    await expectSavedApart(world, x);

    expect(await titleOf(world, NEXT_CONTRACTS)).toBe(title);
    expect({
      sheet: await world.get(SCHEMA_X.file),
      contracts: await world.get(CONTRACTS_PATH_X),
    }).toEqual({ sheet: ORPHAN, contracts: beside });
  });
});

const ACTS = {
  open: (user: Room['user']) => user.click(opener(SCHEMA_Y.name)),
  rename: (user: Room['user']) => rename(user, SCHEMA_Y.name, 'Счета'),
};

describe('a closed diagram that left the project', () => {
  it.each([
    ['opened, contracts outside the project', { content: ORPHAN, run: ACTS.open }],
    ['renamed, contracts outside the project', { content: ORPHAN, run: ACTS.rename }],
    ['opened, contracts of a listed diagram', { content: LISTED, run: ACTS.open }],
    ['renamed, contracts of a listed diagram', { content: LISTED, run: ACTS.rename }],
    ['opened, a newer format', { content: NEWER, run: ACTS.open }],
    ['renamed, a newer format', { content: NEWER, run: ACTS.rename }],
  ])('%s: told that it is no longer in the project', async (_, { content, run }) => {
    const { world, user } = await enter();

    await replace(world, SCHEMA_Y, content);
    const files = await world.snap();

    await run(user);
    await expectTold((language) => REMOVED[language]);

    expect(await world.snap()).toEqual(files);
  });
});

it('the entry is back without its sheet: the refusal names the file, not a loss', async () => {
  const { world, user } = await enter();

  await world.put(SCHEMA_Y.file, ORPHAN);
  await user.click(opener(SCHEMA_Y.name));
  const path = world.path(SCHEMA_Y.file);

  await expectTold((language) => say('schemaFileNotThis', language, { path }));
  expect(await world.get(SCHEMA_Y.file)).toBe(ORPHAN);
});
