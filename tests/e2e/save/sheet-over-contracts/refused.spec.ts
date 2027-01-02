/// <reference lib="dom" />
// The screen while a contracts file lies in place of the sheet: the bar, the status, both questions, the panel
// "Start over"; and how the diagram is saved once the file is gone.
import { expect, test, type Page } from '@playwright/test';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import { buildAppFirst, expectFakeComplete, requestClose } from '@tests/e2e/platform/support';
import { destroyed, sheet } from '@tests/e2e/save/foreign-support';
import { byTestId, expectState, saveButton, schemaItem } from '@tests/e2e/save/support';
import { alertOf } from '@tests/e2e/shared/locators';
import {
  OWN_CONTRACTS,
  OTHER_CONTRACTS,
  TEXTS,
  billingX,
  editContract,
  lay,
  nudge,
  projectFiles,
  reason,
  shoot,
  start,
  storedX,
  takeAway,
} from './support';

const LANGUAGES = ['ru', 'en', 'uk'] as const;
const THEMES = ['light', 'dark'] as const;
const LEAF = sheet('sch_x', 'Xray', { node: 'Web App', contractCount: 1 });
const LONG = { folder: 'p'.repeat(200), file: 's'.repeat(200) };

test.use({ colorScheme: 'light' });

buildAppFirst();

test.afterEach(async ({ page }) => expectFakeComplete(page));

async function expectButtonsInside(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog');
  const alert = dialog.getByRole('alert');

  for (const button of await dialog.getByRole('button').all()) {
    await expect(button).toBeInViewport({ ratio: 1 });
  }

  expect(
    await alert.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(0);
}

for (const language of LANGUAGES) {
  for (const theme of THEMES) {
    const words = TEXTS[language];
    const name = `${language}-${theme}`;

    test(`${language} ${theme}: the bar and both questions give the reason`, async ({ page }) => {
      const place = await start(page, { language, theme });
      const files = await lay(page, place, { [place.sheetPath]: OWN_CONTRACTS });
      const moved = await nudge(page);
      const dialog = page.getByRole('dialog');

      await expect(alertOf(page)).toHaveText(`${words.barSheet} ${reason(language, place)}`);
      await expectState(page, 'error');
      await expect(byTestId(page, 'save-status')).toContainText(words.status);
      expect(await billingX(page)).toBe(moved);
      await shoot(page, `bar-${name}`);

      for (const [kind, leave] of [
        ['leave', () => schemaItem(page, 'Zulu').click()],
        ['close', () => requestClose(page)],
      ] as const) {
        await leave();
        await expect(dialog.getByRole('alert')).toHaveText(
          `${words.barSheet} ${reason(language, place)}`,
        );
        await expect(dialog.getByRole('button')).toHaveText(words.buttons);
        await shoot(page, `${kind}-${name}`);
        await dialog.getByRole('button', { name: words.buttons[0], exact: true }).click();
        await expect(dialog).toHaveCount(0);
      }

      expect(await destroyed(page)).toBe(0);
      expect(await projectFiles(page, place)).toEqual(files);
    });

    test(`${language} ${theme}: "Start over" tells the reason in its panel`, async ({ page }) => {
      const place = await start(page, { language, theme });
      const files = await lay(page, place, {
        [place.sheetPath]: OWN_CONTRACTS,
        [place.contractsPath]: LEAF,
      });

      await clickEdge(page, 'e_1');
      await enterContracts(page);
      const view = byTestId(page, 'contracts-view');
      const panel = view.getByRole('button', { name: words.startOver });

      await panel.click();
      await page
        .getByRole('alertdialog')
        .or(page.getByRole('dialog'))
        .getByRole('button', { name: words.startOver })
        .click();

      await expect(view.getByText(reason(language, place), { exact: true })).toBeVisible();
      await expect(panel).toBeVisible();
      await shoot(page, `panel-${name}`);
      expect(await projectFiles(page, place)).toEqual(files);
    });
  }

  test(`${language}: the contracts alone are refused, the bar speaks of them`, async ({ page }) => {
    const place = await start(page, { language });

    await editContract(page, language);
    await expectState(page, 'saved', 10_000);
    const files = await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });

    await byTestId(page, 'contracts-view').locator('input[value="/changed"]').first().fill('/two');
    await page.keyboard.press('Tab');

    await expect(alertOf(page)).toHaveText(
      `${TEXTS[language].barContracts} ${reason(language, place)}`,
      { timeout: 10_000 },
    );
    await expectState(page, 'error');
    await shoot(page, `contracts-${language}`);
    expect(await projectFiles(page, place)).toEqual(files);
  });
}

test('the edge is turned round: the bar speaks of the contracts, nothing is written', async ({
  page,
}) => {
  const place = await start(page, { language: 'ru', autosave: false });
  const files = await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });

  await clickEdge(page, 'e_1');
  await byTestId(page, 'inspector-reverse').click();
  await expectState(page, 'dirty');
  await saveButton(page).click();

  await expect(alertOf(page)).toHaveText(`${TEXTS.ru.barContracts} ${reason('ru', place)}`);
  await expectState(page, 'error');
  expect(await projectFiles(page, place)).toEqual(files);
});

test('an export of the whole project gives the reason and writes nothing', async ({ page }) => {
  const place = await start(page, { language: 'ru', autosave: false });
  const files = await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });

  await schemaItem(page, 'Zulu').click();
  await expect(schemaItem(page, 'Zulu')).toHaveAttribute('data-active', 'true');
  await byTestId(page, 'btn-export').first().click();
  await page.getByRole('radio', { name: 'Весь проект' }).click();
  await byTestId(page, 'export-format-markdown').click();
  await byTestId(page, 'export-run').click();

  await expect(byTestId(page, 'export-error')).toContainText(reason('ru', place));
  await shoot(page, 'export');
  expect(await projectFiles(page, place)).toEqual(files);
});

test('an export of the open diagram takes it from the window', async ({ page }) => {
  const place = await start(page, { language: 'ru', autosave: false });
  const files = await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });

  await nudge(page);
  await byTestId(page, 'btn-export').first().click();
  await byTestId(page, 'export-format-markdown').click();
  await byTestId(page, 'export-run').click();

  await expect(byTestId(page, 'export-result')).toBeVisible();
  const { [`${place.dir}/export/x.md`]: text, ...others } = await projectFiles(page, place);

  expect(text).toContain('Billing');
  expect(others).toEqual(files);
});

for (const mended of ['taken away', 'replaced by the sheet'] as const) {
  test(`the file is ${mended}: "Save" writes the edit and the bar goes`, async ({ page }) => {
    const place = await start(page, { language: 'en' });
    const before = await storedX(page, place.sheetPath);

    await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });
    await nudge(page);
    await expectState(page, 'error', 10_000);

    if (mended === 'taken away') {
      await takeAway(page, place.sheetPath);
    } else {
      await lay(page, place, { [place.sheetPath]: LEAF });
    }

    await saveButton(page).click();

    await expectState(page, 'saved');
    await expect(alertOf(page)).toHaveCount(0);
    expect(await storedX(page, place.sheetPath)).toBeGreaterThan(before);
  });

  test(`the file is ${mended}: the window closes with no question`, async ({ page }) => {
    const place = await start(page, { language: 'en' });

    await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });
    await nudge(page);
    await expectState(page, 'error', 10_000);

    if (mended === 'taken away') {
      await takeAway(page, place.sheetPath);
    } else {
      await lay(page, place, { [place.sheetPath]: LEAF });
    }

    await requestClose(page);

    await expect.poll(() => destroyed(page)).toBe(1);
    expect(await storedX(page, place.sheetPath)).toBeGreaterThan(480);
  });
}

for (const width of [960, 1280]) {
  test(`the longest path at ${String(width)}: the text wraps, every button is in reach`, async ({
    page,
  }) => {
    const place = await start(page, { language: 'ru', ...LONG });

    await page.setViewportSize({ width, height: 600 });
    await lay(page, place, { [place.sheetPath]: OWN_CONTRACTS });
    await nudge(page);
    await expect(alertOf(page)).toContainText(place.sheetPath, { timeout: 10_000 });
    expect(
      await alertOf(page).evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(0);

    for (const leave of [() => schemaItem(page, 'Zulu').click(), () => requestClose(page)]) {
      await leave();
      await expect(page.getByRole('dialog').getByRole('alert')).toContainText(place.sheetPath);
      await expectButtonsInside(page);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }

    await shoot(page, `long-${String(width)}`);
  });
}
