/// <reference lib="dom" />
// The area of the yellow bars: locators, geometry, the wheel and losing the open schema.
import { expect, type Locator, type Page } from '@playwright/test';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import { holdWrites, putOnDisk, releaseWrites } from '@tests/e2e/platform/support';
import type { Language } from '@/common/types/i18n/languages';
import type { SchemaListEntry } from '@tests/e2e/shared/types';
import { byTestId } from '@tests/e2e/projects/support';
import { DIR, WORDS, manifestOf } from './world';

/** The yellow bars: every one has a close button. */
export function bars(page: Page, language: Language = 'en'): Locator {
  return page
    .locator('main')
    .getByRole('status')
    .filter({ has: page.getByLabel(WORDS[language].dismiss) });
}

export function cross(bar: Locator, language: Language = 'en'): Locator {
  return bar.getByRole('button', { name: WORDS[language].dismiss, exact: true });
}

export function area(page: Page): Locator {
  return byTestId(page, 'warning-bars');
}

export function node(page: Page, i: number): Locator {
  return byTestId(page, 'canvas-node').nth(i);
}

/** Every corner and the middle of the element are in the window, and what is on top there is the element itself. */
export function whole(one: Locator): Promise<boolean> {
  return one.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const xs = [box.left + 2, (box.left + box.right) / 2, box.right - 2];
    const ys = [box.top + 2, (box.top + box.bottom) / 2, box.bottom - 2];

    return xs.every((x) => ys.every((y) => element.contains(document.elementFromPoint(x, y))));
  });
}

export function frame(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const main = document.querySelector('main')!;
    const rect = main.getBoundingClientRect();
    const bounds = main.lastElementChild!.getBoundingClientRect();
    const alerts = [...main.querySelectorAll('[role=alert]')].map((element) =>
      element.getBoundingClientRect(),
    );

    return {
      over: [root.scrollWidth - innerWidth, root.scrollHeight - innerHeight],
      at: [scrollX, scrollY],
      sideways: main.scrollWidth - main.clientWidth,
      yellow: Math.min(bounds.top, ...alerts.map((alert) => alert.top)) - rect.top,
      center: { top: bounds.top, height: Math.min(bounds.bottom, innerHeight) - bounds.top },
    };
  });
}

export const STILL = { over: [0, 0], at: [0, 0], sideways: 0 };

async function overBars(page: Page): Promise<void> {
  const areaBox = (await area(page).boundingBox())!;

  await page.mouse.move(areaBox.x + 200, areaBox.y + areaBox.height / 2);
}

/** The wheel over the area until it ends, and three turns more. */
export async function wheelToEnd(page: Page): Promise<void> {
  await overBars(page);
  const left = () =>
    area(page).evaluate(
      (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
    );

  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 150);

      return left();
    })
    .toBeLessThanOrEqual(1);

  for (let i = 0; i < 3; i += 1) {
    await page.mouse.wheel(0, 150);
  }
}

export async function toContracts(page: Page): Promise<void> {
  await clickEdge(page, 'e_1');
  await enterContracts(page);
}

/**
 * The open schema is taken out of the project outside the window. The app learns it from the next write of
 * project.json: another schema is renamed, and `meanwhile` happens while that write is on its way.
 */
export async function loseOpen(
  page: Page,
  schemas: SchemaListEntry[],
  meanwhile: () => Promise<void>,
) {
  const open = schemas.find((one) => one.id === 'b0')!;

  await putOnDisk(
    page,
    `${DIR}/project.json`,
    manifestOf(schemas.filter((one) => one.id.startsWith('b') && one !== open)),
  );

  await page.evaluate(
    async (paths) => {
      type Invoke = (command: string, args: unknown) => Promise<unknown>;
      const { invoke } = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } })
        .__TAURI_INTERNALS__;

      for (const path of paths) {
        await invoke('remove_entry', { path });
      }
    },
    [`${DIR}/${open.file}`, `${DIR}/${open.file.replace('.json', '.contracts.json')}`],
  );

  await holdWrites(page);
  await byTestId(page, 'schema-item').nth(1).getByRole('button', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill('Shipping');
  await page.keyboard.press('Enter');
  await meanwhile();
  await releaseWrites(page);
}

export function lost(page: Page): Locator {
  return bars(page).filter({ hasText: 'without saving' });
}

export function saveIt(page: Page): Locator {
  return page.locator('main').getByRole('button', { name: 'Save diagram', exact: true });
}
