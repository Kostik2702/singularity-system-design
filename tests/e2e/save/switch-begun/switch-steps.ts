/// <reference lib="dom" />
// Schema switch with the disk held by the test (held-support.ts): how it starts and what is expected after it.
import { expect, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import { diagramNameField } from '@tests/e2e/shared/locators';
import {
  getPaletteItem,
  start,
  typesIn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from '@tests/e2e/save/gesture-support';
import { choose, hold, openOrNone, waitParked, watch } from '@tests/e2e/save/held-support';
import { expectState } from '@tests/e2e/save/support';
import { schemaRow, confirmDelete } from '@tests/e2e/save/list-actions';

export const FLOW_THREE = 'Flow 3';
export const FLOW_FOUR = 'Flow 4';
export const ALL = [DIAGRAM_ONE, DIAGRAM_TWO, FLOW_THREE, FLOW_FOUR];

export function opened(page: Page, name: string) {
  return expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe(name);
}

export function caret(page: Page) {
  return diagramNameField(page).evaluate((element) => {
    const input = element as HTMLInputElement;

    return [
      input.value,
      input.selectionStart,
      input.selectionEnd,
      document.activeElement === element,
    ];
  });
}

export type Begin = (page: Page) => Promise<void>;

export async function byMouse(page: Page): Promise<void> {
  await hold(page);
  await choose(page, DIAGRAM_TWO);
  await waitParked(page);
}

export async function byKey(page: Page): Promise<void> {
  await hold(page);
  await schemaRow(page, DIAGRAM_TWO).focus();
  await page.keyboard.press('Enter');
  await waitParked(page);
}

export async function byDelete(page: Page): Promise<void> {
  await hold(page);
  await confirmDelete(page, DIAGRAM_ONE);
  await waitParked(page);
}

export type Frames = Awaited<ReturnType<typeof watch>>;

export async function twoSheets(page: Page) {
  await start(page, { total: 4 });
  await choose(page, DIAGRAM_TWO);
  await opened(page, DIAGRAM_TWO);
  await getPaletteItem(page, 'queue').click();
  await expect.poll(() => typesIn(page, DIAGRAM_TWO)).toEqual(['queue']);
  await expectState(page, 'saved');
  await choose(page, DIAGRAM_ONE);
  await opened(page, DIAGRAM_ONE);
  await expect(nodes(page)).toHaveCount(2);
}
