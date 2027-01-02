// @vitest-environment node
// The words of the bar in every language, typed from the accepted picture.
import { afterEach, expect, it } from 'vitest';
import { setLanguage } from '@/i18n';
import {
  OPENED,
  SCHEMA_X,
  SHEET,
  barNow,
  barText,
  cleanUp,
  foreign,
  openSheetRoom,
  putSheet,
  saveMove,
  sheetCopyNames,
} from './support';

afterEach(async () => {
  await setLanguage('en');
  await cleanUp();
});

const LANGUAGES = ['ru', 'en', 'uk'] as const;

type Words = Record<(typeof LANGUAGES)[number], string>;

const CHANGED: Words = {
  ru: 'Файл схемы «{{name}}» изменили вне приложения, пока она была открыта. Изменённый файл сохранён рядом как {{path}}; записана схема из приложения.',
  en: 'The file of diagram “{{name}}” was changed outside the app while the diagram was open. The changed file has been kept next to it as {{path}}; the diagram from the app was saved.',
  uk: 'Файл схеми «{{name}}» змінили поза застосунком, поки вона була відкрита. Змінений файл збережено поруч як {{path}}; записано схему із застосунку.',
};

const REPEATED: Words = {
  ru: 'В файле схемы «{{name}}» одна и та же запись повторялась, приложение прочитало только последнюю. Прежний файл сохранён рядом как {{path}}; записана схема из приложения.',
  en: 'The file of diagram “{{name}}” had the same entry more than once, and the app read only the last one. The previous file has been kept next to it as {{path}}; the diagram from the app was saved.',
  uk: 'У файлі схеми «{{name}}» один і той самий запис повторювався, застосунок прочитав лише останній. Попередній файл збережено поруч як {{path}}; записано схему із застосунку.',
};

/** A name that a template could take for its own marks. */
const NAMES = ['Заказы', '<b>A & B</b> "{{path}}" $t(app.title) $&'];
const TWICE = OPENED.replace('"name": "Web"', '"name": "Old", "name": "Web"');

it.each(
  NAMES.flatMap((name) => [
    { name, what: 'a changed sheet', before: OPENED, after: foreign(), words: CHANGED },
    { name, what: 'a sheet with a key twice', before: TWICE, after: TWICE, words: REPEATED },
  ]),
)(
  '$what of "$name": the language changes under the bar',
  async ({ name, before, after, words }) => {
    const room = await openSheetRoom({ first: ({ put }) => put(SHEET, before) });

    await room.session.rename(SCHEMA_X.id, name);
    await putSheet(room, after);
    await saveMove(room, 50);
    const [copy = 'no copy'] = await sheetCopyNames(room);
    const bar = barNow(room);

    if (bar === null) {
      return expect.fail('no bar stands');
    }

    const said: string[] = [];

    for (const language of LANGUAGES) {
      await setLanguage(language);
      said.push(barText(bar));
    }

    expect(said).toEqual(
      LANGUAGES.map((language) =>
        words[language]
          .replace('{{name}}', () => name)
          .replace(/\{\{path\}\}(?=;)/, () => room.world.path(copy)),
      ),
    );
  },
);
