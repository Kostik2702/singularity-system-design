/// <reference lib="dom" />
// The message of the fall, its texts, and the list of projects under it.
import { expect, type Page } from '@playwright/test';
import { openEmptySheet, byTestId } from '@tests/e2e/editor/support';
import { anyDialog } from '@tests/e2e/shared/locators';
import { APP_URL, diskFiles, requestClose } from '@tests/e2e/platform/support';
import { keepDisk, destroyed, question } from './disk';

export const KEY = 'ssd.open-project.v1';
/** The texts of the message, word for word as approved. */
export const TEXTS = {
  ru: {
    title: 'Приложение начало работу заново',
    text: 'Произошёл сбой, и приложение перезапустилось. Правки, которые не успели сохраниться, пропали. Откройте проект и проверьте последние изменения.',
    back: 'К списку проектов',
    open: 'Открыть проект',
  },
  en: {
    title: 'The app started over',
    text: 'Something went wrong and the app restarted. Changes that had not been saved are lost. Open the project and check your latest changes.',
    back: 'Back to projects',
    open: 'Open project',
  },
  uk: {
    title: 'Застосунок почав роботу заново',
    text: 'Стався збій, і застосунок перезапустився. Зміни, які не встигли зберегтися, втрачено. Відкрийте проєкт і перевірте останні зміни.',
    back: 'До списку проєктів',
    open: 'Відкрити проєкт',
  },
} as const;

export type Language = keyof typeof TEXTS;

export function record(page: Page) {
  return page.evaluate((key) => sessionStorage.getItem(key), KEY);
}

export async function answer(page: Page, name: string): Promise<void> {
  await expect(anyDialog(page), 'the message of the fall').toHaveCount(1);
  await anyDialog(page).getByRole('button', { name, exact: true }).click();
}

/** The message of the fall over the list; answered with "Back to projects", which leaves the list alone. */
export async function expectMessageAndBack(page: Page, language: Language): Promise<void> {
  await expect(anyDialog(page)).toHaveCount(1);
  await expect(
    page.getByRole('dialog', { name: TEXTS[language].title, exact: true }),
  ).toBeVisible();
  await answer(page, TEXTS[language].back);
  await expect(anyDialog(page)).toHaveCount(0);
}

export async function expectClosesAtOnce(page: Page): Promise<void> {
  await requestClose(page);
  await expect.poll(() => destroyed(page)).toBe(1);
  await expect(question(page)).toHaveCount(0);
}

export async function reopen(page: Page): Promise<void> {
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
}

export const ROOT_DIR = '/home/user/Documents';

export function row(page: Page, name: string) {
  return byTestId(page, 'project-row').filter({ hasText: name });
}

/** A second project next to the first one; the page ends on its editor. */
export async function addProject(page: Page, name: string): Promise<void> {
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row').first()).toBeVisible();
  await keepDisk(page, await diskFiles(page));
  await openEmptySheet(page, { project: name, url: APP_URL });
}

export function raiseFlag(page: Page, key: string) {
  return page.evaluate((storageKey) => sessionStorage.setItem(storageKey, '1'), key);
}
