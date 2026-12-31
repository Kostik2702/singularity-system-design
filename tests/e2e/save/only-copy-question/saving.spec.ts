/// <reference lib="dom" />
// The autosave before the question, and the closing question while the disk is slow: its words hold to the end.
import { expect, test } from '@playwright/test';
import { buildAppFirst, expectFakeComplete } from '@tests/e2e/platform/support';
import {
  OTHER_CONTRACTS,
  editContract,
  lay,
  nudge,
  start,
} from '@tests/e2e/save/sheet-over-contracts/support';
import { byTestId, expectState } from '@tests/e2e/save/support';
import { alertOf } from '@tests/e2e/shared/locators';
import {
  WAYS,
  WORDS,
  backToSheet,
  expectWords,
  go,
  holdDisk,
  refuseContracts,
  refuseSheet,
  releaseDisk,
  seenWords,
  undo,
  watchWords,
} from './support';

const PARTS = ['schema', 'contracts'] as const;
const SLOW_MS = 10_000;

buildAppFirst();

test.afterEach(async ({ page }) => expectFakeComplete(page));

for (const part of PARTS) {
  for (const way of WAYS) {
    test(`autosave, the ${part}, the user ${way}: the refused try gives the reason`, async ({
      page,
    }) => {
      const place = await start(page, { language: 'ru', autosave: true });

      if (part === 'schema') {
        await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });
        await nudge(page);
      } else {
        await editContract(page, 'ru');
        await expectState(page, 'saved', SLOW_MS);
        await lay(page, place, { [place.contractsPath]: OTHER_CONTRACTS });
        await byTestId(page, 'contracts-view')
          .locator('input[value="/changed"]')
          .first()
          .fill('/two');
        await page.keyboard.press('Tab');
      }

      await expectState(page, 'error', SLOW_MS);
      await undo(page);

      if (part === 'contracts') {
        await backToSheet(page, 'ru');
      }

      await expectState(page, 'error');
      const told = (await alertOf(page).textContent()) ?? '';
      const dialog = await go(page, way);

      await expectWords(dialog, WORDS.ru[way][part]);
      expect(told.startsWith(`${WORDS.ru.failed[part]} `)).toBe(true);
      await expect(dialog.getByRole('alert')).toHaveText(told);
      await expect(dialog).not.toContainText('Правки остались несохранёнными.');
    });
  }

  test(`the disk is slow, the ${part}: the closing question keeps its words to the refusal`, async ({
    page,
  }) => {
    const place = await start(page, { language: 'ru', autosave: false });

    if (part === 'schema') {
      await refuseSheet(page, place);
    } else {
      await refuseContracts(page, place, 'ru');
    }

    const told = (await alertOf(page).textContent()) ?? '';
    const own = WORDS.ru['closes the window'][part];
    const dialog = await go(page, 'closes the window');

    await expectWords(dialog, own);
    await watchWords(page);
    await holdDisk(page);
    await byTestId(page, 'close-guard-save').click();
    await expect(byTestId(page, 'close-guard-save')).toHaveText(WORDS.ru.saving);
    await expectWords(dialog, own);

    await byTestId(page, 'close-guard-wait').click({ timeout: SLOW_MS });
    await expect(byTestId(page, 'close-guard-save')).toHaveText(WORDS.ru.saving);
    await expectWords(dialog, own);
    await releaseDisk(page);

    await expect(dialog.getByRole('alert')).toHaveText(told);
    await expectWords(dialog, own);
    expect(await seenWords(page)).toEqual([own.text, WORDS.ru.slow, own.text]);
  });
}
