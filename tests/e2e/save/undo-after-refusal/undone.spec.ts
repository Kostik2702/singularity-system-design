/// <reference lib="dom" />
// A refused edit is undone: the screen goes on saying that the diagram is not saved, both questions stay, and the files
// of somebody else are left as they lie. With SHOTS=<dir> the screens are saved for the eyes.
import { expect, test, type Page } from '@playwright/test';
import { buildAppFirst, expectFakeComplete, requestClose } from '@tests/e2e/platform/support';
import { destroyed, sheet } from '@tests/e2e/save/foreign-support';
import {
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
} from '@tests/e2e/save/sheet-over-contracts/support';
import type { Place } from '@tests/e2e/save/sheet-over-contracts/support';
import { byTestId, expectState, saveButton, schemaItem } from '@tests/e2e/save/support';
import { alertOf } from '@tests/e2e/shared/locators';

const LANGUAGES = ['ru', 'en', 'uk'] as const;
const THEMES = ['light', 'dark'] as const;
/** The sheet as git brings it: Billing lies elsewhere. */
const FROM_GIT = sheet('sch_x', 'Xray', { node: 'Web App', contractCount: 1 }).replace(
  '"x":480',
  '"x":600',
);
const BEFORE_X = 480;
const TO_LIST = { ru: 'К списку', en: 'Back to list', uk: 'До списку' };
const TO_SHEET = { ru: 'К схеме', en: 'Back to diagram', uk: 'До схеми' };

buildAppFirst();

test.afterEach(async ({ page }) => expectFakeComplete(page));

async function undo(page: Page): Promise<void> {
  await page.locator('[data-testid=btn-undo]:visible').click();
}

/** The move of a node is refused by the file in place of the sheet, then undone. */
async function refuseMove(page: Page, place: Place): Promise<void> {
  const was = await billingX(page);

  await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });
  await nudge(page);
  await saveButton(page).click();
  await expectState(page, 'error');
  await undo(page);
  expect(await billingX(page)).toBe(was);
}

for (const language of LANGUAGES) {
  for (const theme of THEMES) {
    const words = TEXTS[language];
    const name = `${language}-${theme}`;

    test(`${language} ${theme}: the status, the bar and both questions stay`, async ({ page }) => {
      const place = await start(page, { language, theme, autosave: false });

      await refuseMove(page, place);
      const files = await projectFiles(page, place);
      const dialog = page.getByRole('dialog');

      await expectState(page, 'error');
      await expect(byTestId(page, 'save-status')).toContainText(words.status);
      await expect(alertOf(page)).toHaveText(`${words.barSheet} ${reason(language, place)}`);
      await shoot(page, `bar-${name}`);

      for (const [kind, leave] of [
        ['leave', () => schemaItem(page, 'Zulu').click()],
        ['close', () => requestClose(page)],
      ] as const) {
        await leave();
        await expect(dialog.getByRole('button')).toHaveText(words.buttons);
        await shoot(page, `${kind}-${name}`);
        await dialog.getByRole('button', { name: words.buttons[0], exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expectState(page, 'error');
      }

      expect(await destroyed(page)).toBe(0);
      expect(await projectFiles(page, place)).toEqual(files);
    });
  }

  test(`${language}: the contracts are refused, the bar goes with the person to the sheet`, async ({
    page,
  }) => {
    const place = await start(page, { language, autosave: false });

    await editContract(page, language);
    await lay(page, place, { [place.contractsPath]: OTHER_CONTRACTS });
    const files = await projectFiles(page, place);

    await saveButton(page).click();
    await expectState(page, 'error');
    const told = (await alertOf(page).textContent()) ?? '';

    expect(told).toContain(TEXTS[language].barContracts);
    expect(told).toContain(place.contractsPath);
    await undo(page);
    await expect(alertOf(page)).toHaveText(told);
    await shoot(page, `contracts-${language}`);
    await page.getByRole('button', { name: TO_LIST[language], exact: true }).click();
    await page.getByRole('button', { name: TO_SHEET[language], exact: true }).click();
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);

    await expectState(page, 'error');
    await expect(alertOf(page)).toHaveText(told);
    await shoot(page, `contracts-sheet-${language}`);
    expect(await projectFiles(page, place)).toEqual(files);
  });
}

test('autosave: the shortcut undoes, one more try is refused, the question gives the reason', async ({
  page,
}) => {
  const place = await start(page, { language: 'en', autosave: true });

  await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });
  await nudge(page);
  await expectState(page, 'error', 10_000);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => billingX(page)).not.toBe(-1);
  // Past the one try of the timer
  await expectState(page, 'error');
  await schemaItem(page, 'Zulu').click();

  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    `${TEXTS.en.barSheet} ${reason('en', place)}`,
  );
  await page.getByRole('dialog').getByRole('button', { name: "Don't save", exact: true }).click();
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Zed' })).toBeVisible();
  await expectState(page, 'saved');
  await expect(alertOf(page)).toHaveCount(0);
});

test('"Don\'t save" closes the window and writes nothing', async ({ page }) => {
  const place = await start(page, { language: 'en', autosave: false });

  await refuseMove(page, place);
  const files = await projectFiles(page, place);

  await requestClose(page);
  await page.getByRole('dialog').getByRole('button', { name: "Don't save", exact: true }).click();

  await expect.poll(() => destroyed(page)).toBe(1);
  expect(await projectFiles(page, place)).toEqual(files);
});

test('"Save" of the closing window is refused: asked again with the reason and "Don\'t save"', async ({
  page,
}) => {
  const place = await start(page, { language: 'en', autosave: false });
  const dialog = page.getByRole('dialog');

  await refuseMove(page, place);
  await requestClose(page);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(dialog.getByRole('alert')).toHaveText(`${TEXTS.en.barSheet} ${reason('en', place)}`);
  await expect(dialog.getByRole('button')).toHaveText(TEXTS.en.buttons);
  expect(await destroyed(page)).toBe(0);
});

for (const mended of ['taken away', 'replaced by the sheet from git'] as const) {
  test(`the file is ${mended}: "Save" ends the error, the window closes quietly`, async ({
    page,
  }) => {
    const place = await start(page, { language: 'en', autosave: false });

    await refuseMove(page, place);

    if (mended === 'taken away') {
      await takeAway(page, place.sheetPath);
    } else {
      await lay(page, place, { [place.sheetPath]: FROM_GIT });
    }

    await saveButton(page).click();
    await expectState(page, 'saved');
    await expect(alertOf(page)).toHaveCount(0);
    expect(await storedX(page, place.sheetPath)).toBe(mended === 'taken away' ? BEFORE_X : 600);
    await requestClose(page);
    await expect.poll(() => destroyed(page)).toBe(1);
  });
}
