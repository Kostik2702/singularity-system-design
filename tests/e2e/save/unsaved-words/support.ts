/// <reference lib="dom" />
// The bar after a refused "Save" and the window after the screen fell, in the built application. Every text is typed by
// hand from the table the owner approved, not taken from the application.
import { expect, type Locator, type Page } from '@playwright/test';
import type { Language } from '@/common/types/i18n/languages';
import {
  OTHER_CONTRACTS,
  TEXTS,
  editContract,
  lay,
  nudge,
  reason,
} from '@tests/e2e/save/sheet-over-contracts/support';
import type { Place } from '@tests/e2e/save/sheet-over-contracts/support';
import { backToSheet } from '@tests/e2e/save/only-copy-question/support';
import type { Part } from '@tests/e2e/save/only-copy-question/support';
import { byTestId, expectState, leaveDialog, schemaItem } from '@tests/e2e/save/support';

interface WindowWords {
  title: string;
  text: string;
}

interface UnsavedWords {
  bar: Record<Part | 'changes', string>;
  left: Record<Part | 'changes', WindowWords>;
  foreignContracts: (path: string) => string;
  dismiss: string;
  done: string;
  crash: string;
}

export const WORDS: Record<Language, UnsavedWords> = {
  ru: {
    bar: {
      schema: 'Схема остаётся открытой: она есть только в этом окне, на диск не записана.',
      contracts:
        'Схема остаётся открытой: её контракты есть только в этом окне, на диск не записаны.',
      changes: 'Несохранённые правки не удалось сохранить. Текущая схема остаётся открытой.',
    },
    left: {
      schema: {
        title: 'Схема не сохранена',
        text: 'Схему не удалось сохранить при выходе из редактора. На диске её нет.',
      },
      contracts: {
        title: 'Контракты не сохранены',
        text: 'Контракты схемы не удалось сохранить при выходе из редактора. На диске их нет.',
      },
      changes: {
        title: 'Правки не сохранены',
        text: 'Последние правки не удалось сохранить при выходе из редактора.',
      },
    },
    foreignContracts: (path) =>
      `Файл ${path} записан для другой схемы. Похоже, файлы схем переставили вручную.`,
    dismiss: 'Закрыть',
    done: 'Готово',
    crash: 'Что-то пошло не так',
  },
  en: {
    bar: {
      schema:
        'The diagram stays open: it exists only in this window and has not been written to disk.',
      contracts:
        'The diagram stays open: its contracts exist only in this window and have not been written to disk.',
      changes: 'Unsaved changes could not be saved. The current diagram stays open.',
    },
    left: {
      schema: {
        title: 'The diagram was not saved',
        text: 'The diagram could not be saved when you left the editor. It is not on disk.',
      },
      contracts: {
        title: 'The contracts were not saved',
        text: "The diagram's contracts could not be saved when you left the editor. They are not on disk.",
      },
      changes: {
        title: 'Changes were not saved',
        text: 'The last changes could not be saved when you left the editor.',
      },
    },
    foreignContracts: (path) =>
      `The file ${path} was written for another diagram. The diagram files seem to have been swapped by hand.`,
    dismiss: 'Dismiss',
    done: 'Done',
    crash: 'Something went wrong',
  },
  uk: {
    bar: {
      schema: 'Схема залишається відкритою: вона є лише в цьому вікні, на диск її не записано.',
      contracts:
        'Схема залишається відкритою: її контракти є лише в цьому вікні, на диск їх не записано.',
      changes: 'Незбережені зміни не вдалося зберегти. Поточна схема залишається відкритою.',
    },
    left: {
      schema: {
        title: 'Схему не збережено',
        text: 'Схему не вдалося зберегти під час виходу з редактора. На диску її немає.',
      },
      contracts: {
        title: 'Контракти не збережено',
        text: 'Контракти схеми не вдалося зберегти під час виходу з редактора. На диску їх немає.',
      },
      changes: {
        title: 'Зміни не збережено',
        text: 'Останні зміни не вдалося зберегти під час виходу з редактора.',
      },
    },
    foreignContracts: (path) =>
      `Файл ${path} записано для іншої схеми. Схоже, файли схем переставили вручну.`,
    dismiss: 'Закрити',
    done: 'Готово',
    crash: 'Щось пішло не так',
  },
};

/** The words of the changes, then those of the contracts: both are lost. */
export function leftOfBoth(language: Language): WindowWords {
  const { changes, contracts } = WORDS[language].left;

  return { title: changes.title, text: `${changes.text} ${contracts.text}` };
}

export function pathOf(part: Part, place: Place): string {
  return part === 'schema' ? place.sheetPath : place.contractsPath;
}

/** Why a foreign file in place of the part was not written over. */
export function reasonOf(part: Part, language: Language, place: Place): string {
  return part === 'schema'
    ? reason(language, place)
    : WORDS[language].foreignContracts(place.contractsPath);
}

/** The lower red bar. */
export function refusalOf(part: Part, language: Language, place: Place): string {
  const { barSheet, barContracts } = TEXTS[language];

  return `${part === 'schema' ? barSheet : barContracts} ${reasonOf(part, language, place)}`;
}

/** The red bars from the top; they are looked up under an open dialog too. */
export function redBars(page: Page): Locator {
  return page.locator('[role="alert"]');
}

/** Somebody else's file in place of the part, and an edit of this part. */
export async function editOverForeign(
  page: Page,
  place: Place,
  { part, language }: { part: Part; language: Language },
): Promise<void> {
  if (part === 'schema') {
    await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });
    await nudge(page);
  } else {
    await loseContracts(page, place, language);
  }
}

/** The contracts are read before the foreign file comes; the edit after it is never written. */
export async function loseContracts(page: Page, place: Place, language: Language): Promise<void> {
  await editContract(page, language);
  await lay(page, place, { [place.contractsPath]: OTHER_CONTRACTS });
  await byTestId(page, 'contracts-view').locator('input[value="/changed"]').first().fill('/two');
  await page.keyboard.press('Tab');
  await backToSheet(page, language);
}

/** The person goes to the diagram Zulu and answers "Save"; the save is refused, and Xray stays. */
export async function stay(page: Page): Promise<void> {
  await schemaItem(page, 'Zulu').click();
  await byTestId(page, 'leave-save').click();
  await expect(leaveDialog(page)).toHaveCount(0);
  await expectState(page, 'error');
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Web App' })).toBeVisible();
}

/** The screen of the editor falls while it draws the next icon; the message of the fall itself has none. */
export async function fall(page: Page): Promise<void> {
  await page.evaluate(() => {
    const draw = document.createElementNS.bind(document);

    document.createElementNS = (() => {
      throw new Error('the screen fell');
    }) as typeof document.createElementNS;

    new MutationObserver((_, observer) => {
      if (document.querySelector('main[role=alert]') !== null) {
        observer.disconnect();
        document.createElementNS = draw;
      }
    }).observe(document.body, { subtree: true, childList: true });
  });

  await byTestId(page, 'canvas-node').filter({ hasText: 'Web App' }).click();
}

export function leftWindow(page: Page): Locator {
  return page.getByRole('dialog').filter({ has: byTestId(page, 'left-unsaved-dialog') });
}

/** The title is the name of the window and the text its description, for a screen reader too. */
export async function expectLeft(page: Page, { title, text }: WindowWords): Promise<void> {
  const dialog = leftWindow(page);

  await expect(dialog).toHaveCount(1);
  await expect(dialog.getByRole('heading')).toHaveText(title);
  await expect(byTestId(page, 'left-unsaved-dialog')).toHaveText(text);
  await expect(dialog).toHaveAccessibleName(title);
  await expect(dialog).toHaveAccessibleDescription(text);
}

/** Drawn whole in the window of the browser, and no text is cut at the side. */
export async function expectWhole(part: Locator): Promise<void> {
  await expect(part).toBeInViewport({ ratio: 1 });
  expect(
    await part.evaluate((element) => ({
      side: Math.max(0, element.scrollWidth - element.clientWidth),
      below: Math.max(0, element.scrollHeight - element.clientHeight),
    })),
  ).toEqual({ side: 0, below: 0 });
}

const SHOTS = process.env['SHOTS'];

/** With SHOTS=<dir> the screen is saved for the eyes in the usual and in the smallest window. */
export async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) {
    return;
  }

  for (const [width, height] of [
    [1280, 800],
    [960, 600],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({
      path: `${SHOTS}/${name}-${String(width)}.png`,
      animations: 'disabled',
    });
  }
}
