/// <reference lib="dom" />
// Both questions name what is nowhere but in the window, in three languages and both themes, and behave as before.
import { expect, test } from '@playwright/test';
import { buildAppFirst, expectFakeComplete } from '@tests/e2e/platform/support';
import { destroyed } from '@tests/e2e/save/foreign-support';
import {
  TEXTS,
  billingX,
  lay,
  nudge,
  projectFiles,
  reason,
  start,
  takeAway,
} from '@tests/e2e/save/sheet-over-contracts/support';
import { byTestId, expectState } from '@tests/e2e/save/support';
import { alertOf } from '@tests/e2e/shared/locators';
import {
  LANGUAGES,
  WAYS,
  WORDS,
  boxOf,
  expectWords,
  focusedId,
  go,
  refuseContracts,
  refuseSheet,
  shoot,
} from './support';

const THEMES = ['light', 'dark'] as const;
const LONG = { folder: 'p'.repeat(200), file: 's'.repeat(200) };

buildAppFirst();

test.afterEach(async ({ page }) => expectFakeComplete(page));

for (const language of LANGUAGES) {
  const words = WORDS[language];

  for (const theme of THEMES) {
    test(`${language} ${theme}: the diagram is named by both questions, then with the reason`, async ({
      page,
    }) => {
      const place = await start(page, { language, theme, autosave: false });

      await refuseSheet(page, place);
      const files = await projectFiles(page, place);

      // Each question comes after "Cancel" of the one before
      for (const way of WAYS) {
        const dialog = await go(page, way);

        await expectWords(dialog, words[way].schema);
        await expect(dialog.getByRole('alert')).toHaveCount(0);
        await expect(dialog.getByRole('button')).toHaveText(TEXTS[language].buttons);
        await shoot(page, `schema-${way}-${language}-${theme}`);
        await page.keyboard.press('ControlOrMeta+s');
        await expect(dialog.getByRole('alert')).toHaveText(
          `${words.failed.schema} ${reason(language, place)}`,
        );
        await expectWords(dialog, words[way].schema);
        await shoot(page, `schema-error-${way}-${language}-${theme}`);
        await dialog.getByRole('button').first().click();
        await expect(dialog).toHaveCount(0);
      }

      expect(await destroyed(page)).toBe(0);
      expect(await projectFiles(page, place)).toEqual(files);
    });

    test(`${language} ${theme}: the contracts are named by both questions, then with the reason`, async ({
      page,
    }) => {
      const place = await start(page, { language, theme, autosave: false });

      await refuseContracts(page, place, language);
      const files = await projectFiles(page, place);
      const told = (await alertOf(page).textContent()) ?? '';

      expect(told.startsWith(`${words.failed.contracts} `)).toBe(true);
      expect(told).toContain(place.contractsPath);

      for (const way of WAYS) {
        const dialog = await go(page, way);

        await expectWords(dialog, words[way].contracts);
        await expect(dialog.getByRole('alert')).toHaveCount(0);
        await shoot(page, `contracts-${way}-${language}-${theme}`);
        await page.keyboard.press('ControlOrMeta+s');
        await expect(dialog.getByRole('alert')).toHaveText(told);
        await shoot(page, `contracts-error-${way}-${language}-${theme}`);
        await dialog.getByRole('button').first().click();
        await expect(dialog).toHaveCount(0);
      }

      expect(await projectFiles(page, place)).toEqual(files);
    });
  }

  for (const way of WAYS) {
    test(`${language}: 960 by 600, the longest path, the user ${way}: all is seen`, async ({
      page,
    }) => {
      const place = await start(page, { language, autosave: false, ...LONG });

      await refuseSheet(page, place);
      await page.setViewportSize({ width: 960, height: 600 });
      const dialog = await go(page, way);

      await page.keyboard.press('ControlOrMeta+s');
      const alert = dialog.getByRole('alert');

      await expect(alert).toHaveText(`${words.failed.schema} ${reason(language, place)}`);
      await expectWords(dialog, words[way].schema);
      const box = await boxOf(dialog);
      const text = dialog.getByText(words[way].schema.text, { exact: true });
      const buttons = await dialog.getByRole('button').all();

      expect(buttons).toHaveLength(3);

      for (const part of [dialog.getByRole('heading'), text, alert, ...buttons]) {
        await expect(part).toBeInViewport({ ratio: 1 });
        const at = await boxOf(part);

        expect(at.x).toBeGreaterThanOrEqual(box.x);
        expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width);
        expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height);
      }

      for (const button of buttons) {
        await button.click({ trial: true });
      }

      expect(
        await alert.evaluate((element) => element.scrollWidth - element.clientWidth),
      ).toBeLessThanOrEqual(0);
      await shoot(page, `longest-${way}-${language}`);
    });
  }
}

for (const way of WAYS) {
  test(`the user ${way}: the focus, the buttons and Esc are those of the usual question`, async ({
    page,
  }) => {
    const place = await start(page, { language: 'en', autosave: false });

    async function lookAt() {
      const dialog = page.getByRole('dialog');

      return {
        focus: await focusedId(page),
        ids: await dialog
          .locator('[data-testid]')
          .evaluateAll((all) => all.map((element) => element.getAttribute('data-testid'))),
      };
    }

    await nudge(page);
    await expectWords(await go(page, way), WORDS.en[way].changes);
    const usual = await lookAt();

    await page.keyboard.press('Escape');
    await byTestId(page, 'btn-undo').locator('visible=true').click();
    await refuseSheet(page, place);
    const files = await projectFiles(page, place);
    const at = await billingX(page);

    await expectWords(await go(page, way), WORDS.en[way].schema);
    expect(await lookAt()).toEqual(usual);
    expect(usual.focus).not.toBeNull();
    await page.keyboard.press('Escape');

    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect({ files: await projectFiles(page, place), at: await billingX(page) }).toEqual({
      files,
      at,
    });
    await expectState(page, 'error');
  });

  test(`the user ${way}: "Redo" from the keyboard does nothing under the question`, async ({
    page,
  }) => {
    const place = await start(page, { language: 'en', autosave: false });

    await refuseSheet(page, place);
    const at = await billingX(page);
    const dialog = await go(page, way);

    await page.keyboard.press('ControlOrMeta+Shift+z');
    await page.keyboard.press('ControlOrMeta+s');
    await expect(dialog.getByRole('alert')).toHaveCount(1);
    await expectWords(dialog, WORDS.en[way].schema);
    expect(await billingX(page)).toBe(at);

    // The control: with no question the same keys bring the edit back, and the words follow
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => billingX(page)).not.toBe(at);
    await expectWords(await go(page, way), WORDS.en[way].changes);
  });

  test(`the user ${way}: Ctrl+S under the question, the sheet is mended, then the contracts`, async ({
    page,
  }) => {
    const language = 'en';
    const place = await start(page, { language, autosave: false });

    await refuseContracts(page, place, language);
    await refuseSheet(page, place);
    const dialog = await go(page, way);

    await expectWords(dialog, WORDS.en[way].schema);
    await takeAway(page, place.sheetPath);
    await page.keyboard.press('ControlOrMeta+s');
    await expectWords(dialog, WORDS.en[way].contracts);
    await expect(dialog.getByRole('alert')).toContainText(WORDS.en.failed.contracts);
    await expect(dialog.getByRole('alert')).toContainText(place.contractsPath);

    await takeAway(page, place.contractsPath);
    await page.keyboard.press('ControlOrMeta+s');
    await expectWords(dialog, WORDS.en[way].changes);
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  });
}

test('project.json is broken: the reason keeps its own words', async ({ page }) => {
  const place = await start(page, { language: 'ru', autosave: false });

  await refuseSheet(page, place);
  await lay(page, place, { [`${place.dir}/project.json`]: '<<<<<<< HEAD\n{}' });
  const dialog = await go(page, 'closes the window');

  await page.keyboard.press('ControlOrMeta+s');
  await expectWords(dialog, WORDS.ru['closes the window'].schema);
  await expect(dialog.getByRole('alert')).toHaveText(
    `Не удалось сохранить схему. Файл project.json не читается (возможно, его изменили вне приложения), поэтому его не перезаписали. Ваши правки остаются открытыми в приложении. Исправьте или восстановите файл, например из git или копии синхронизации, и сохраните ещё раз. Файл: ${place.dir}/project.json`,
  );
});
