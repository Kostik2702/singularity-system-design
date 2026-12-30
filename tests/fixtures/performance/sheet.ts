/// <reference lib="dom" />
import { expect, type Page } from '@playwright/test';

/** Indexes of nodes wholly visible on the sheet, every third of those nearest to its middle, so no neighbours. */
export async function visibleNodes(page: Page, count: number): Promise<number[]> {
  const found = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid=canvas]');

    if (!canvas) {
      throw new Error('no sheet on the page');
    }

    const sheet = canvas.getBoundingClientRect();
    const list = [...document.querySelectorAll('[data-testid=canvas-node]')];
    const centerX = sheet.x + sheet.width / 2;
    const centerY = sheet.y + sheet.height / 2;

    function isWithinSheet(rect: DOMRect): boolean {
      const isWithinAcross = rect.x > sheet.x + 40 && rect.right < sheet.right - 40;
      const isWithinDown = rect.y > sheet.y + 40 && rect.bottom < sheet.bottom - 40;

      return isWithinAcross && isWithinDown;
    }

    return list
      .map((element, i) => ({ i, rect: element.getBoundingClientRect() }))
      .filter(({ rect }) => isWithinSheet(rect))
      .sort(
        (left, right) =>
          Math.hypot(left.rect.x - centerX, left.rect.y - centerY) -
          Math.hypot(right.rect.x - centerX, right.rect.y - centerY),
      )
      .map(({ i }) => i);
  });
  const picked = found.filter((_, index) => index % 3 === 0).slice(0, count);

  expect(picked.length, 'enough nodes are visible on the sheet for the measurement').toBe(count);

  return picked;
}

/** The current scale of the sheet, read from the transform of its viewport. */
export async function zoomOf(page: Page): Promise<number> {
  return page.evaluate(() => {
    const element = document.querySelector('.react-flow__viewport') as HTMLElement;

    return new DOMMatrixReadOnly(getComputedStyle(element).transform).a;
  });
}
