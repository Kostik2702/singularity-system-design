// After a refused "Save" at the way out the upper red bar names what is not on disk; the lower one says why.
import { expect, test } from '@playwright/test';
import { buildAppFirst, expectFakeComplete } from '@tests/e2e/platform/support';
import { chooseLanguage, closeSettings, openSettings } from '@tests/e2e/projects/support';
import { LANGUAGES } from '@tests/e2e/save/only-copy-question/support';
import { start, takeAway } from '@tests/e2e/save/sheet-over-contracts/support';
import { expectState } from '@tests/e2e/save/support';
import { WORDS, editOverForeign, expectWhole, redBars, refusalOf, shoot, stay } from './support';

const THEMES = ['light', 'dark'] as const;
const PARTS = ['schema', 'contracts'] as const;
const LONG = { folder: 'p'.repeat(200), file: 's'.repeat(200) };

buildAppFirst();

test.afterEach(async ({ page }) => expectFakeComplete(page));

for (const language of LANGUAGES) {
  for (const part of PARTS) {
    test(`${language}: the ${part} not on disk, the bar names it and the lower one the reason`, async ({
      page,
    }) => {
      const place = await start(page, { language, autosave: false });

      await editOverForeign(page, place, { part, language });
      await stay(page);

      await expect(redBars(page)).toHaveText([
        WORDS[language].bar[part],
        refusalOf(part, language, place),
      ]);
    });

    for (const theme of THEMES) {
      test(`${language} ${theme}: 960 by 600, the longest path, the ${part}: both bars are whole`, async ({
        page,
      }) => {
        const place = await start(page, { language, theme, autosave: false, ...LONG });

        await editOverForeign(page, place, { part, language });
        await stay(page);
        await page.setViewportSize({ width: 960, height: 600 });

        await expect(redBars(page)).toHaveText([
          WORDS[language].bar[part],
          refusalOf(part, language, place),
        ]);

        for (const bar of await redBars(page).all()) {
          await expectWhole(bar);
        }

        await redBars(page).first().getByRole('button').click({ trial: true });
        await shoot(page, `bar-${part}-${language}-${theme}`);
      });
    }
  }
}

test('the language changes under the standing bar', async ({ page }) => {
  const place = await start(page, { language: 'ru', autosave: false });

  await editOverForeign(page, place, { part: 'contracts', language: 'ru' });
  await stay(page);
  await expect(redBars(page).first()).toHaveText(WORDS.ru.bar.contracts);

  await openSettings(page, 'ru');

  for (const language of ['uk', 'en'] as const) {
    await chooseLanguage(page, language);
    await expect(redBars(page)).toHaveText([
      WORDS[language].bar.contracts,
      refusalOf('contracts', language, place),
    ]);
  }

  await closeSettings(page);
  await expect(redBars(page).first()).toHaveText(WORDS.en.bar.contracts);
});

test('the sheet is written by Ctrl+S, the contracts are not: the bar names them in its place', async ({
  page,
}) => {
  const place = await start(page, { language: 'en', autosave: false });

  await editOverForeign(page, place, { part: 'contracts', language: 'en' });
  await editOverForeign(page, place, { part: 'schema', language: 'en' });
  await stay(page);
  await expect(redBars(page).first()).toHaveText(WORDS.en.bar.schema);

  await takeAway(page, place.sheetPath);
  await page.keyboard.press('ControlOrMeta+s');

  await expect(redBars(page)).toHaveText([
    WORDS.en.bar.contracts,
    refusalOf('contracts', 'en', place),
  ]);

  await takeAway(page, place.contractsPath);
  await page.keyboard.press('ControlOrMeta+s');

  await expect(redBars(page)).toHaveCount(0);
  await expectState(page, 'saved');
});
