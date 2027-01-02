// The screen of the editor fell, its last write was refused: the window over the next screen names what is not on disk.
import { expect, test } from '@playwright/test';
import { buildAppFirst, expectFakeComplete } from '@tests/e2e/platform/support';
import {
  LANGUAGES,
  refuseContracts,
  refuseWrites,
} from '@tests/e2e/save/only-copy-question/support';
import { lay, nudge, start } from '@tests/e2e/save/sheet-over-contracts/support';
import { byTestId } from '@tests/e2e/save/support';
import { buttonNamed } from '@tests/e2e/shared/locators';
import {
  WORDS,
  editOverForeign,
  expectLeft,
  expectWhole,
  fall,
  leftOfBoth,
  leftWindow,
  loseContracts,
  pathOf,
  reasonOf,
  shoot,
  stay,
} from './support';

const THEMES = ['light', 'dark'] as const;
const PARTS = ['schema', 'contracts'] as const;
const LONG = { folder: 'p'.repeat(200), file: 's'.repeat(200) };

buildAppFirst();

test.afterEach(async ({ page }) => expectFakeComplete(page));

for (const language of LANGUAGES) {
  const words = WORDS[language];

  for (const part of PARTS) {
    test(`${language}: the ${part} not on disk, the window names it once`, async ({ page }) => {
      const place = await start(page, { language, autosave: true });

      await editOverForeign(page, place, { part, language });
      await fall(page);

      await expectLeft(page, words.left[part]);
      await expect(leftWindow(page).getByRole('alert')).toHaveText(reasonOf(part, language, place));
      await expect(page.locator('main[role=alert]')).toContainText(words.crash);

      await leftWindow(page).getByRole('button', { name: words.done, exact: true }).click();
      await expect(leftWindow(page)).toHaveCount(0);
      await byTestId(page, 'project-row')
        .or(page.locator('main[role=alert] button').last())
        .click();
      await expect(byTestId(page, 'project-row')).toHaveCount(1);
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }

  for (const theme of THEMES) {
    for (const part of [...PARTS, 'both'] as const) {
      test(`${language} ${theme}: 960 by 600, the longest path, ${part}: the window is whole`, async ({
        page,
      }) => {
        const place = await start(page, { language, theme, autosave: false, ...LONG });

        if (part === 'both') {
          await refuseContracts(page, place, language);
          await nudge(page);
        } else {
          await editOverForeign(page, place, { part, language });
          await stay(page);
        }

        await page.setViewportSize({ width: 960, height: 600 });
        await fall(page);

        await expectLeft(page, part === 'both' ? leftOfBoth(language) : words.left[part]);
        const dialog = leftWindow(page);
        const alert = dialog.getByRole('alert');

        await expect(alert).toContainText(pathOf(part === 'both' ? 'contracts' : part, place));

        for (const shown of [dialog, dialog.getByRole('heading'), alert]) {
          await expectWhole(shown);
        }

        await expect(byTestId(page, 'left-unsaved-dialog')).toBeInViewport({ ratio: 1 });
        await buttonNamed(page, words.done).click({ trial: true });
        await shoot(page, `left-${part}-${language}-${theme}`);
      });
    }
  }
}

test('the disk refuses a usual edit: the window speaks of the changes as before', async ({
  page,
}) => {
  const place = await start(page, { language: 'en', autosave: true });

  await refuseWrites(page, place.sheetPath);
  await nudge(page);
  await fall(page);

  await expectLeft(page, WORDS.en.left.changes);
});

test('the first refusal comes with the last write: the sheet by the disk, the contracts by a file', async ({
  page,
}) => {
  const place = await start(page, { language: 'en', autosave: true });

  await refuseWrites(page, place.sheetPath);
  await loseContracts(page, place, 'en');
  await nudge(page);
  await fall(page);

  await expectLeft(page, leftOfBoth('en'));
});

test('the screen falls twice with another loss: each window has its own words', async ({
  page,
}) => {
  const place = await start(page, { language: 'en', autosave: true });
  const own = (await lay(page, place, {}))[place.contractsPath] ?? '';

  await editOverForeign(page, place, { part: 'contracts', language: 'en' });
  await fall(page);
  await expectLeft(page, WORDS.en.left.contracts);
  await leftWindow(page).getByRole('button', { name: 'Done', exact: true }).click();

  await lay(page, place, { [place.contractsPath]: own });
  await buttonNamed(page, 'Try again').click();
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Web App' })).toBeVisible();
  await editOverForeign(page, place, { part: 'schema', language: 'en' });
  await fall(page);

  await expectLeft(page, WORDS.en.left.schema);
});
