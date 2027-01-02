/// <reference lib="dom" />
// The two questions about a part that is nowhere but in the window. Every text is typed by hand from the table the
// owner approved, not taken from the application.
import { expect, type Locator, type Page } from '@playwright/test';
import type { Language } from '@/common/types/i18n/languages';
import { requestClose } from '@tests/e2e/platform/support';
import {
  OTHER_CONTRACTS,
  billingX,
  editContract,
  lay,
  nudge,
} from '@tests/e2e/save/sheet-over-contracts/support';
import type { Place } from '@tests/e2e/save/sheet-over-contracts/support';
import { byTestId, expectState, saveButton, schemaItem } from '@tests/e2e/save/support';

export const LANGUAGES = ['ru', 'en', 'uk'] as const;
export const WAYS = ['leaves', 'closes the window'] as const;

export type Way = (typeof WAYS)[number];
export type Part = 'schema' | 'contracts';

interface QuestionWords {
  title: string;
  text: string;
}

interface LanguageWords {
  leaves: Record<Part | 'changes', QuestionWords>;
  'closes the window': Record<Part | 'changes', QuestionWords>;
  failed: Record<Part, string>;
  saving: string;
  slow: string;
  toList: string;
  toSheet: string;
}

export const WORDS: Record<Language, LanguageWords> = {
  ru: {
    leaves: {
      schema: {
        title: 'Сохранить схему?',
        text: 'Схема «Xray» есть только в этом окне: на диск она не записана.',
      },
      contracts: {
        title: 'Сохранить контракты?',
        text: 'Контракты схемы «Xray» есть только в этом окне: на диск они не записаны.',
      },
      changes: {
        title: 'Сохранить изменения?',
        text: 'В схеме «Xray» есть несохранённые правки.',
      },
    },
    'closes the window': {
      schema: {
        title: 'Закрыть окно?',
        text: 'Открытая схема есть только в этом окне: на диск она не записана.',
      },
      contracts: {
        title: 'Закрыть окно?',
        text: 'Контракты открытой схемы есть только в этом окне: на диск они не записаны.',
      },
      changes: {
        title: 'Закрыть окно?',
        text: 'В открытой схеме есть несохранённые правки.',
      },
    },
    failed: {
      schema: 'Не удалось сохранить схему.',
      contracts: 'Не удалось сохранить контракты схемы.',
    },
    saving: 'Сохранение…',
    slow: 'Запись идёт дольше обычного. Закрыть окно, не дожидаясь? Что ещё не записано, может пропасть.',
    toList: 'К списку',
    toSheet: 'К схеме',
  },
  en: {
    leaves: {
      schema: {
        title: 'Save the diagram?',
        text: 'Diagram “Xray” exists only in this window: it has not been written to disk.',
      },
      contracts: {
        title: 'Save the contracts?',
        text: 'The contracts of diagram “Xray” exist only in this window: they have not been written to disk.',
      },
      changes: { title: 'Save changes?', text: 'Diagram “Xray” has unsaved changes.' },
    },
    'closes the window': {
      schema: {
        title: 'Close the window?',
        text: 'The open diagram exists only in this window: it has not been written to disk.',
      },
      contracts: {
        title: 'Close the window?',
        text: 'The contracts of the open diagram exist only in this window: they have not been written to disk.',
      },
      changes: {
        title: 'Close the window?',
        text: 'You have unsaved changes in the open diagram.',
      },
    },
    failed: {
      schema: 'Could not save the diagram.',
      contracts: "Could not save the diagram's contracts.",
    },
    saving: 'Saving…',
    slow: 'Saving is taking longer than usual. Close the window without waiting? What is not written yet may be lost.',
    toList: 'Back to list',
    toSheet: 'Back to diagram',
  },
  uk: {
    leaves: {
      schema: {
        title: 'Зберегти схему?',
        text: 'Схема «Xray» є лише в цьому вікні: на диск її не записано.',
      },
      contracts: {
        title: 'Зберегти контракти?',
        text: 'Контракти схеми «Xray» є лише в цьому вікні: на диск їх не записано.',
      },
      changes: { title: 'Зберегти зміни?', text: 'У схемі «Xray» є незбережені зміни.' },
    },
    'closes the window': {
      schema: {
        title: 'Закрити вікно?',
        text: 'Відкрита схема є лише в цьому вікні: на диск її не записано.',
      },
      contracts: {
        title: 'Закрити вікно?',
        text: 'Контракти відкритої схеми є лише в цьому вікні: на диск їх не записано.',
      },
      changes: { title: 'Закрити вікно?', text: 'У відкритій схемі є незбережені зміни.' },
    },
    failed: {
      schema: 'Не вдалося зберегти схему.',
      contracts: 'Не вдалося зберегти контракти схеми.',
    },
    saving: 'Збереження…',
    slow: 'Запис триває довше, ніж зазвичай. Закрити вікно, не чекаючи? Те, що ще не записано, може зникнути.',
    toList: 'До списку',
    toSheet: 'До схеми',
  },
};

/** The words of the changes, then those of the contracts: both are lost without a save. */
export function wordsOfBoth(language: Language, way: Way): QuestionWords {
  const { changes, contracts } = WORDS[language][way];

  return { title: changes.title, text: `${changes.text} ${contracts.text}` };
}

export async function undo(page: Page): Promise<void> {
  await page.locator('[data-testid=btn-undo]:visible').click();
}

/** The move of a node is refused by a foreign file in place of the sheet, then undone. */
export async function refuseSheet(page: Page, place: Place): Promise<void> {
  const was = await billingX(page);

  await lay(page, place, { [place.sheetPath]: OTHER_CONTRACTS });
  await nudge(page);
  await saveButton(page).click();
  await expectState(page, 'error');
  await undo(page);
  expect(await billingX(page)).toBe(was);
}

export async function backToSheet(page: Page, language: Language): Promise<void> {
  const { toList, toSheet } = WORDS[language];

  await page.getByRole('button', { name: toList, exact: true }).click();
  await page.getByRole('button', { name: toSheet, exact: true }).first().click();
  await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
}

/** The edit of a contract is refused by the contracts of another diagram in their place, then undone. */
export async function refuseContracts(page: Page, place: Place, language: Language): Promise<void> {
  await editContract(page, language);
  await lay(page, place, { [place.contractsPath]: OTHER_CONTRACTS });
  await saveButton(page).click();
  await expectState(page, 'error');
  await undo(page);
  await backToSheet(page, language);
  await expectState(page, 'error');
}

export async function go(page: Page, way: Way): Promise<Locator> {
  if (way === 'leaves') {
    await schemaItem(page, 'Zulu').click();
  } else {
    await requestClose(page);
  }

  const dialog = page.getByRole('dialog');

  await expect(dialog).toHaveCount(1);

  return dialog;
}

/** The title is the name of the dialog and the text its description, for a screen reader too. */
export async function expectWords(dialog: Locator, { title, text }: QuestionWords): Promise<void> {
  await expect(dialog.getByRole('heading')).toHaveText(title);
  await expect(dialog).toHaveAccessibleName(title);
  await expect(dialog).toHaveAccessibleDescription(text);
}

/** Where the element is drawn; one that is not drawn is an error. */
async function boxOf(element: Locator) {
  const box = await element.boundingBox();

  if (box === null) {
    throw new Error('the element is not drawn');
  }

  return box;
}

function focusedId(page: Page): Promise<string | null> {
  return page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);
}

/** What has the focus in the open question, and its marks in their order. */
export async function looksOf(page: Page) {
  return {
    focus: await focusedId(page),
    ids: await page
      .getByRole('dialog')
      .locator('[data-testid]')
      .evaluateAll((all) => all.map((element) => element.getAttribute('data-testid'))),
  };
}

async function expectInside(part: Locator, dialog: Locator): Promise<void> {
  await expect(part).toBeInViewport({ ratio: 1 });
  const box = await boxOf(dialog);
  const at = await boxOf(part);

  expect(at.x).toBeGreaterThanOrEqual(box.x);
  expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width);
  expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height);
}

/** The title, the text, the error and the three buttons are drawn whole, and the buttons can be pressed. */
export async function expectAllSeen(dialog: Locator, text: string): Promise<void> {
  const alert = dialog.getByRole('alert');
  const said = dialog.getByText(text, { exact: true });
  const buttons = await dialog.getByRole('button').all();

  expect(buttons).toHaveLength(3);

  for (const part of [dialog.getByRole('heading'), said, alert, ...buttons]) {
    await expectInside(part, dialog);
  }

  for (const button of buttons) {
    await button.click({ trial: true });
  }

  expect(
    await alert.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(0);
}

type RefusingWindow = Window & {
  __TAURI_INTERNALS__: {
    invoke(command: string, args?: unknown, init?: unknown): Promise<unknown>;
  };
};

/** From now on the disk does not let this file be written. */
export async function refuseWrites(page: Page, file: string): Promise<void> {
  await page.evaluate((refused) => {
    const internals = (window as unknown as RefusingWindow).__TAURI_INTERNALS__;
    const { invoke } = internals;

    internals.invoke = (command, args, init) => {
      const path = (init as { headers?: Record<string, string> } | undefined)?.headers?.path ?? '';

      if (command === 'write_file_atomic' && decodeURIComponent(path) === refused) {
        return Promise.reject(new Error('Permission denied (os error 13)'));
      }

      return invoke(command, args, init);
    };
  }, file);
}

type HeldWindow = Window & {
  __TAURI_INTERNALS__: {
    invoke(command: string, args?: unknown, init?: unknown): Promise<unknown>;
  };
  __RELEASE_DISK__: () => void;
  __SEEN__: string[];
};

/** From now on the disk answers nothing until `releaseDisk`. */
export async function holdDisk(page: Page): Promise<void> {
  await page.evaluate(() => {
    const held = window as unknown as HeldWindow;
    const { invoke } = held.__TAURI_INTERNALS__;
    const released = new Promise<void>((resolve) => {
      held.__RELEASE_DISK__ = resolve;
    });

    held.__TAURI_INTERNALS__.invoke = async (command, args, init) => {
      if (/^(plugin:fs|write_file_atomic|remove_entry)/.test(command)) {
        await released;
      }

      return invoke(command, args, init);
    };
  });
}

export async function releaseDisk(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as HeldWindow).__RELEASE_DISK__());
}

/** Remembers every text the closing question shows from now on, however briefly. */
export async function watchWords(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: string[] = [];

    function look(): void {
      const text = document.querySelector('[data-testid=close-guard-dialog]')?.textContent;

      if (text && seen.at(-1) !== text) {
        seen.push(text);
      }
    }

    (window as unknown as HeldWindow).__SEEN__ = seen;
    look();
    new MutationObserver(look).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
}

export function seenWords(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as HeldWindow).__SEEN__);
}

const SHOTS = process.env['SHOTS'];

/** With SHOTS=<dir> the question is saved for the eyes in the usual and in the smallest window. */
export async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) {
    return;
  }

  for (const [width, height] of [
    [960, 600],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({
      path: `${SHOTS}/${name}-${String(width)}.png`,
      animations: 'disabled',
    });
  }
}
