/// <reference lib="dom" />
// Steps shared by the files of this folder: "+" with the disk held, the field of the name, the export.
import { expect, type Page } from '@playwright/test';
import { diagramNameField } from '@tests/e2e/shared/locators';
import { byTestId } from '@tests/e2e/save/support';
import { DIAGRAM_THREE } from '@tests/e2e/save/gesture-support';
import { pressPlus, rename } from '@tests/e2e/save/held-support';

export const TWO = ['client', 'database'];

/** The press that `act` makes is what starts the creation; the disk is free until then. */
export async function plusOpen(page: Page, name = DIAGRAM_THREE) {
  await pressPlus(page);
  await expect(diagramNameField(page)).toBeFocused();
  await expect(diagramNameField(page)).toHaveValue(name);
}

/** The screen is not redrawn under what was begun. */
export function always(frames: { open: string }[], open: string) {
  expect([...new Set(frames.map((frame) => frame.open))]).toEqual([open]);
}

/** The field was on screen and focused in every frame, over the same diagram. */
export function expectFieldHeld(
  frames: { value: string | null; isFocused: boolean; open: string }[],
  open: string,
) {
  expect(frames.filter((frame) => frame.value === null || !frame.isFocused)).toEqual([]);
  always(frames, open);
}

export async function exported(page: Page, scope: 'Current diagram' | 'Whole project') {
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  await byTestId(page, 'export-scope').getByText(scope, { exact: true }).click();
  await byTestId(page, 'export-format-markdown').click();
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 15_000 });
  await expect(byTestId(page, 'export-error')).toHaveCount(0);

  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };

    return Object.fromEntries(
      snap.nodes
        .filter((node) => node.path.includes('/export/') && node.data !== undefined)
        .map((node) => [
          node.path.split('/').at(-1)!,
          new TextDecoder().decode(
            Uint8Array.from(atob(node.data!), (character) => character.charCodeAt(0)),
          ),
        ]),
    );
  });
}

export async function enterName(page: Page, row: string, name = 'Нов') {
  await rename(page, { from: row, to: name });
  await page.keyboard.press('Enter');
}

export const DIAGRAM_FOUR = 'Diagram 4';

/** Under a window the bar is hidden from the accessibility tree, so it is found by markup. */
export function bar(page: Page) {
  return page.locator('[role=alert]').filter({ hasText: 'Could not create' });
}
