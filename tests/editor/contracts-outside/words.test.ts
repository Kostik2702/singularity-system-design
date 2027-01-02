// @vitest-environment node
// The words about a refused save and about the copy, typed from the requirement in every language.
import type { TFunction } from 'i18next';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { i18n, initI18n, setLanguage } from '@/i18n';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';
import { noticeText, saveErrorText } from '@/features/editor/screen/errors';
import {
  CONTRACTS_PATH_X,
  COPY_PATH,
  NEWER,
  SCHEMA_Z,
  cleanUp,
  createCall,
  enterRoom,
  expectQuiet,
  fileOf,
  putTheirs,
  saveTitle,
  theirs,
} from './support';
import type { Room } from './support';
import { TWICE } from './repeated/files';

beforeAll(() => initI18n('en'));

afterEach(async () => {
  await setLanguage('en');
  await cleanUp();
});

const LANGUAGES = ['ru', 'en', 'uk'] as const;

type Words = Record<(typeof LANGUAGES)[number], string>;

const CHANGED: Words = {
  ru: 'Файл контрактов изменили вне приложения, пока схема была открыта. Изменённый файл сохранён рядом как {{path}}; записаны контракты из приложения.',
  en: 'The contracts file was changed outside the app while the diagram was open. The changed file has been kept next to it as {{path}}; the contracts from the app were saved.',
  uk: 'Файл контрактів змінили поза застосунком, поки схема була відкрита. Змінений файл збережено поруч як {{path}}; записано контракти із застосунку.',
};

const REPEATED: Words = {
  ru: 'В файле контрактов одна и та же запись повторялась, приложение прочитало только последнюю. Прежний файл сохранён рядом как {{path}}; записаны контракты из приложения.',
  en: 'The contracts file had the same entry more than once, and the app read only the last one. The previous file has been kept next to it as {{path}}; the contracts from the app were saved.',
  uk: 'У файлі контрактів один і той самий запис повторювався, застосунок прочитав лише останній. Попередній файл збережено поруч як {{path}}; записано контракти із застосунку.',
};

const TOO_NEW: Words = {
  ru: 'Файл создан более новой версией приложения. Обновите приложение. Путь: {{path}}',
  en: 'The file was created by a newer version of the app. Update the app. Path: {{path}}',
  uk: 'Файл створено новішою версією застосунку. Оновіть застосунок. Шлях: {{path}}',
};

const OF_OTHER: Words = {
  ru: 'Файл {{path}} записан для другой схемы. Похоже, файлы схем переставили вручную.',
  en: 'The file {{path}} was written for another diagram. The diagram files seem to have been swapped by hand.',
  uk: 'Файл {{path}} записано для іншої схеми. Схоже, файли схем переставили вручну.',
};

const UNREAD: Words = {
  ru: 'Проверьте, что файл на месте и доступен для чтения. Файл: {{path}}',
  en: 'Check that the file is in place and readable. File: {{path}}',
  uk: 'Перевірте, що файл на місці й доступний для читання. Файл: {{path}}',
};

const UNWRITTEN: Words = {
  ru: 'Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: {{path}}',
  en: 'Check that the folder is writable and try again. File: {{path}}',
  uk: 'Перевірте, що тека доступна для запису, і спробуйте ще раз. Файл: {{path}}',
};

interface Obstacle {
  file: string;
  words: Words;
  /** The call that is refused. */
  broken?: string;
}

const OBSTACLES: [string, Obstacle][] = [
  ['a newer version', { file: NEWER, words: TOO_NEW }],
  [
    'the file of another diagram',
    { file: fileOf({ z1: [createCall('z')] }, SCHEMA_Z.id), words: OF_OTHER },
  ],
  [
    'the file is not read',
    { file: theirs(), words: UNREAD, broken: `readBytes ${CONTRACTS_PATH_X}` },
  ],
  [
    'the copy is not written',
    { file: theirs(), words: UNWRITTEN, broken: `writeBytes ${COPY_PATH}` },
  ],
];

/** Every text is checked with the path of the very file it is about. */
function wordsOf(words: Words, path: string): string[] {
  return LANGUAGES.map((language) => words[language].replace('{{path}}', path));
}

async function inEveryLanguage(say: () => string): Promise<string[]> {
  const said: string[] = [];

  for (const language of LANGUAGES) {
    await setLanguage(language);
    said.push(say());
  }

  return said;
}

function pathInError(room: Room): string {
  const { lastError } = room.open().persistence;

  return (lastError as { projectError?: { path: string } } | null)?.projectError?.path ?? 'none';
}

describe('a refused save names the file and the reason in three languages', () => {
  it.each(OBSTACLES)('%s', async (_what, { file, words, broken }) => {
    const room = await enterRoom();

    await putTheirs(room, file);

    // Refused with the full path, as a real disk does it
    room.calls.fails = (entry) => entry === broken;
    await saveTitle(room, 'mine');
    room.calls.fails = null;
    const path = pathInError(room);
    const said = await inEveryLanguage(() =>
      saveErrorText(i18n.t as TFunction, room.open().persistence.lastError),
    );

    expect(path).toMatch(
      words === UNWRITTEN
        ? /\/schemas\/x\.contracts\.\d{8}T\d{6}Z\.bak\.json$/
        : /\/schemas\/x\.contracts\.json$/,
    );
    expect(said.map((text, i) => text.endsWith(wordsOf(words, path)[i] ?? '?'))).toEqual([
      true,
      true,
      true,
    ]);
    await room.world.remove(CONTRACTS_PATH_X);
    await room.save();
    await expectQuiet(room, 'mine');
  });
});

it.each([
  ['a changed file', theirs(), CHANGED],
  ['a file with a key twice', TWICE, REPEATED],
])(
  'the bar about %s says so in three languages, with the path of the copy',
  async (_what, file, words) => {
    const room = await enterRoom();

    await putTheirs(room, file);
    await saveTitle(room, 'mine');
    const path = room.world.path((await room.copyNames())[0] ?? 'no copy');
    const said = await inEveryLanguage(() =>
      noticeText(i18n.t as TFunction, room.notice() as EditorNotice),
    );

    expect(said).toEqual(wordsOf(words, path));
  },
);
