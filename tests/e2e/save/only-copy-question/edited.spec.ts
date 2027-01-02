/// <reference lib="dom" />
// The edit that was refused is left in the window: both questions still name what is nowhere but there, and beside
// missing contracts an edit of the sheet is told of too.
import { expect, test, type Page } from '@playwright/test';
import { clickEdge } from '@tests/e2e/contracts/support/world';
import { buildAppFirst, expectFakeComplete, requestClose } from '@tests/e2e/platform/support';
import { destroyed } from '@tests/e2e/save/foreign-support';
import {
  OTHER_CONTRACTS,
  TEXTS,
  billingX,
  editContract,
  lay,
  nudge,
  projectFiles,
  reason,
  start,
  takeAway,
} from '@tests/e2e/save/sheet-over-contracts/support';
import type { Place } from '@tests/e2e/save/sheet-over-contracts/support';
import { byTestId, expectState } from '@tests/e2e/save/support';
import { alertOf } from '@tests/e2e/shared/locators';
import {
  LANGUAGES,
  WAYS,
  WORDS,
  backToSheet,
  expectAllSeen,
  expectWords,
  go,
  holdDisk,
  looksOf,
  refuseContracts,
  refuseSheet,
  refuseWrites,
  releaseDisk,
  seenWords,
  shoot,
  undo,
  watchWords,
  wordsOfBoth,
} from './support';

const THEMES = ['light', 'dark'] as const;
const LONG = { folder: 'p'.repeat(200), file: 's'.repeat(200) };
const SLOW_MS = 10_000;
/** The second sentence of the error line that speaks of the changes. */
const STILL_UNSAVED = {
  ru: 'Правки остались несохранёнными.',
  en: 'The changes are still unsaved.',
  uk: 'Зміни залишилися незбереженими.',
};
const NOT_WRITABLE = {
  ru: 'Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл:',
  en: 'Check that the folder is writable and try again. File:',
  uk: 'Перевірте, що тека доступна для запису, і спробуйте ще раз. Файл:',
};

buildAppFirst();

test.afterEach(async ({ page }) => expectFakeComplete(page));

for (const language of LANGUAGES) {
  const words = WORDS[language];

  test(`${language}: the refused edit of the sheet stays, both questions name the diagram`, async ({
    page,
  }) => {
    const place = await start(page, { language, autosave: true });
    const files = await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });
    const moved = await nudge(page);

    await expectState(page, 'error', SLOW_MS);

    for (const way of WAYS) {
      const dialog = await go(page, way);

      await expectWords(dialog, words[way].schema);
      await expect(dialog.getByRole('alert')).toHaveText(
        `${words.failed.schema} ${reason(language, place)}`,
      );
      await dialog.getByRole('button').first().click();
      await expect(dialog).toHaveCount(0);
    }

    expect(await billingX(page)).toBe(moved);
    expect(await projectFiles(page, place)).toEqual(files);
  });

  test(`${language}: no contracts and an edit of the sheet: the changes, then the contracts`, async ({
    page,
  }) => {
    const place = await start(page, { language, autosave: false });

    await refuseContracts(page, place, language);
    await nudge(page);
    const files = await projectFiles(page, place);

    for (const way of WAYS) {
      const dialog = await go(page, way);

      await expectWords(dialog, wordsOfBoth(language, way));
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await expect(dialog.getByRole('button')).toHaveText(TEXTS[language].buttons);
      await dialog.getByRole('button').first().click();
      await expect(dialog).toHaveCount(0);
    }

    expect(await projectFiles(page, place)).toEqual(files);
  });

  for (const theme of THEMES) {
    for (const way of WAYS) {
      test(`${language} ${theme}: 960 by 600, the longest path, the user ${way}: both sentences are seen`, async ({
        page,
      }) => {
        const place = await start(page, { language, theme, autosave: false, ...LONG });

        await refuseContracts(page, place, language);
        await nudge(page);
        await refuseWrites(page, place.sheetPath);
        await page.setViewportSize({ width: 960, height: 600 });
        const dialog = await go(page, way);

        await page.keyboard.press('ControlOrMeta+s');
        await expect(dialog.getByRole('alert')).toHaveText(
          `${words.failed.schema} ${STILL_UNSAVED[language]} ${NOT_WRITABLE[language]} ${place.sheetPath}`,
        );
        await expectWords(dialog, wordsOfBoth(language, way));
        await expectAllSeen(dialog, wordsOfBoth(language, way).text);
        await shoot(page, `both-longest-${way}-${language}-${theme}`);
      });
    }
  }
}

/** Edits of both parts; the disk does not take the sheet, somebody else's contracts are in place of its own. */
async function refuseEachForItsReason(page: Page, place: Place): Promise<void> {
  await refuseWrites(page, place.sheetPath);
  await lay(page, place, { [place.contractsPath]: OTHER_CONTRACTS });
  await byTestId(page, 'contracts-view').locator('input[value="/changed"]').first().fill('/two');
  await page.keyboard.press('Tab');
  await backToSheet(page, 'ru');
  await nudge(page);
}

async function turnEdge(page: Page, place: Place): Promise<void> {
  await lay(page, place, { [place.contractsPath]: OTHER_CONTRACTS });
  await backToSheet(page, 'ru');
  await clickEdge(page, 'e_1');
  await byTestId(page, 'inspector-reverse').click();
}

for (const [name, { refuse, part, file }] of [
  [
    'each part is refused for its own reason',
    { refuse: refuseEachForItsReason, part: 'schema', file: 'sheetPath' },
  ],
  ['the edge is turned round', { refuse: turnEdge, part: 'contracts', file: 'contractsPath' }],
] as const) {
  test(`autosave, ${name}: the error line speaks of the changes as before`, async ({ page }) => {
    const place = await start(page, { language: 'ru', autosave: true });

    await editContract(page, 'ru');
    await expectState(page, 'saved', SLOW_MS);
    await refuse(page, place);
    const first = WORDS.ru.failed[part];

    await expect(alertOf(page)).toContainText(first, { timeout: SLOW_MS });
    await expect(alertOf(page)).toContainText(place[file]);
    const told = (await alertOf(page).textContent()) ?? '';

    for (const way of WAYS) {
      const dialog = await go(page, way);

      await expectWords(dialog, wordsOfBoth('ru', way));
      await expect(dialog.getByRole('alert')).toHaveText(
        told.replace(first, `${first} ${STILL_UNSAVED.ru}`),
      );
      await expect(dialog.getByRole('button')).toHaveText(TEXTS.ru.buttons);
      await dialog.getByRole('button').first().click();
      await expect(dialog).toHaveCount(0);
    }
  });
}

for (const way of WAYS) {
  test(`the user ${way}: two sentences, the focus, the buttons and Esc of the usual question`, async ({
    page,
  }) => {
    const place = await start(page, { language: 'en', autosave: false });

    await nudge(page);
    await expectWords(await go(page, way), WORDS.en[way].changes);
    const usual = await looksOf(page);

    await page.keyboard.press('Escape');
    await undo(page);
    await refuseContracts(page, place, 'en');
    const at = await nudge(page);
    const files = await projectFiles(page, place);

    await expectWords(await go(page, way), wordsOfBoth('en', way));
    expect(await looksOf(page)).toEqual(usual);
    expect(usual.focus).not.toBeNull();
    await page.keyboard.press('Escape');

    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect({ files: await projectFiles(page, place), at: await billingX(page) }).toEqual({
      files,
      at,
    });
  });

  test(`the user ${way}: Ctrl+S under the question writes the sheet, then the contracts`, async ({
    page,
  }) => {
    const place = await start(page, { language: 'en', autosave: false });

    await refuseContracts(page, place, 'en');
    await nudge(page);
    const dialog = await go(page, way);

    await expectWords(dialog, wordsOfBoth('en', way));
    await page.keyboard.press('ControlOrMeta+s');
    await expectWords(dialog, WORDS.en[way].contracts);
    await expect(dialog.getByRole('alert')).toContainText(WORDS.en.failed.contracts);
    await expect(dialog.getByRole('alert')).not.toContainText(STILL_UNSAVED.en);

    await takeAway(page, place.contractsPath);
    await page.keyboard.press('ControlOrMeta+s');
    await expectWords(dialog, WORDS.en[way].changes);
    await expect(dialog.getByRole('alert')).toHaveCount(0);
  });
}

test('the disk is slow: both sentences stay beside "Saving…", then the contracts are named', async ({
  page,
}) => {
  const place = await start(page, { language: 'ru', autosave: false });
  const both = wordsOfBoth('ru', 'closes the window');
  const { contracts } = WORDS.ru['closes the window'];

  await refuseContracts(page, place, 'ru');
  await nudge(page);
  const dialog = await go(page, 'closes the window');

  await watchWords(page);
  await holdDisk(page);
  await byTestId(page, 'close-guard-save').click();
  await expect(byTestId(page, 'close-guard-save')).toHaveText(WORDS.ru.saving);
  await expectWords(dialog, both);

  await byTestId(page, 'close-guard-wait').click({ timeout: SLOW_MS });
  await expect(byTestId(page, 'close-guard-save')).toHaveText(WORDS.ru.saving);
  await expectWords(dialog, both);
  await releaseDisk(page);

  await expect(dialog.getByRole('alert')).toContainText(WORDS.ru.failed.contracts);
  await expectWords(dialog, contracts);
  expect(await seenWords(page)).toEqual([both.text, WORDS.ru.slow, both.text, contracts.text]);
  expect(await destroyed(page)).toBe(0);
});

test('a name still being typed counts as an edit of the sheet when the window is closed', async ({
  page,
}) => {
  const place = await start(page, { language: 'en', autosave: false });

  await refuseContracts(page, place, 'en');
  await byTestId(page, 'canvas-node').filter({ hasText: 'Billing' }).click();
  await byTestId(page, 'inspector-name').fill('Ledger');
  await requestClose(page);

  await expectWords(page.getByRole('dialog'), wordsOfBoth('en', 'closes the window'));
  await page.keyboard.press('Escape');
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Ledger' })).toHaveCount(1);
});

test('the longest path, a refused edit of the sheet stays: all is seen', async ({ page }) => {
  const place = await start(page, { language: 'ru', autosave: false, ...LONG });

  await refuseSheet(page, place);
  await nudge(page);
  await page.setViewportSize({ width: 960, height: 600 });

  for (const way of WAYS) {
    const dialog = await go(page, way);

    await page.keyboard.press('ControlOrMeta+s');
    await expect(dialog.getByRole('alert')).toHaveText(
      `${WORDS.ru.failed.schema} ${reason('ru', place)}`,
    );
    await expectWords(dialog, WORDS.ru[way].schema);
    await expectAllSeen(dialog, WORDS.ru[way].schema.text);
    await dialog.getByRole('button').first().click();
    await expect(dialog).toHaveCount(0);
  }
});
