// @vitest-environment node
// The words of the refusals in every language, whole; the approved text is typed in `texts.ts` of the storage tests.
import type { TFunction } from 'i18next';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { errorReason, projectErrorText } from '@/features/app-context';
import { saveErrorText } from '@/features/editor/screen/errors';
import { i18n, initI18n, setLanguage } from '@/i18n';
import { LANGUAGES, say } from '@tests/storage/foreign-file/texts';
import { cleanUp, sheetOf } from '@tests/editor/contracts-outside/support';
import {
  OWN_CONTRACTS,
  OTHER_CONTRACTS,
  SCHEMA_X,
  SHEET,
  createRoom,
  enterRoom,
  lay,
  nameNode,
  refusalOf,
} from './support';
import type { Room } from './support';

const t = i18n.t.bind(i18n) as TFunction;

const SHEET_FAILED = {
  ru: 'Не удалось сохранить схему.',
  en: 'Could not save the diagram.',
  uk: 'Не вдалося зберегти схему.',
};

beforeAll(() => initI18n('en'));

afterEach(async () => {
  await setLanguage('en');
  await cleanUp();
});

async function inEveryLanguage(tell: () => string): Promise<string[]> {
  const said: string[] = [];

  for (const language of LANGUAGES) {
    await setLanguage(language);
    said.push(tell());
  }

  return said;
}

function reasons(room: Room): string[] {
  return LANGUAGES.map((language) =>
    say('schemaFileNotThis', language, { path: room.world.path(SHEET) }),
  );
}

describe('a contracts file in place of the sheet', () => {
  it.each([
    ['of the diagram itself', OWN_CONTRACTS],
    ['of another diagram', OTHER_CONTRACTS],
  ])('%s: the bar names the reason and the file', async (_, content) => {
    const room = await createRoom();

    await lay(room, { sheet: content });
    nameNode(room, 'first');
    await room.save();
    const said = await inEveryLanguage(() => saveErrorText(t, room.open().persistence.lastError));

    expect(said).toEqual(
      reasons(room).map((reason, i) => `${SHEET_FAILED[LANGUAGES[i] ?? 'en']} ${reason}`),
    );
  });

  it('the contracts are refused: the reason is of the sheet, not of their file', async () => {
    const room = await enterRoom();

    await lay(room, { sheet: OTHER_CONTRACTS });
    room.title('mine');
    await room.save();

    expect(await inEveryLanguage(() => errorReason(t, room.open().persistence.lastError))).toEqual(
      reasons(room),
    );
  });
});

it('the sheet of another diagram there keeps its own words', async () => {
  const room = await createRoom();
  const path = room.world.path(SHEET);

  await lay(room, { sheet: sheetOf(['e1'], 'sch_third') });
  nameNode(room, 'first');
  await room.save();
  const said = await inEveryLanguage(() => errorReason(t, room.open().persistence.lastError));

  expect(said).toEqual([
    `Файл ${path} записан для другой схемы. Похоже, файлы схем переставили вручную.`,
    `The file ${path} was written for another diagram. The diagram files seem to have been swapped by hand.`,
    `Файл ${path} записано для іншої схеми. Схоже, файли схем переставили вручну.`,
  ]);
});

it('a path with signs of a template is told as it is', () => {
  const path = '/work/{{owner}} $t(errors.fileTooNew)/x.json';
  const error = { ...refusalOf({ world: { path: () => path } } as never, SCHEMA_X.id) };

  expect(projectErrorText(t, error as never, 'write')).toContain(path);
});
