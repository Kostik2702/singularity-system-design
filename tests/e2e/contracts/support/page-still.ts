// Shared with editor/page-still.spec.ts. See docs/code/testing.md, "tests/e2e: the page stays still".
import { expect, type Locator, type Page } from '@playwright/test';

export interface Place {
  /** `header` is the top of the page header */
  page: { height: number; width: number; y: number; x: number; header: number };
  window: { height: number; width: number };
  /** The closest ancestor of the element that scrolls vertically */
  area: { top: number; max: number; scrollWidth: number };
}

/** Measures once nothing has changed for 8 frames in a row. `inside` is any element within the area. */
export async function placeOf(inside: Locator): Promise<Place> {
  return inside.evaluate(async (from) => {
    let area: Element | null = from;

    while (area !== null && !/auto|scroll/.test(getComputedStyle(area).overflowY)) {
      area = area.parentElement;
    }

    if (area === null) {
      throw new Error('there is no scroll region');
    }

    const root = document.documentElement;
    const read = () => ({
      page: {
        height: root.scrollHeight,
        width: root.scrollWidth,
        y: window.scrollY,
        x: window.scrollX,
        header: document.querySelector('header')!.getBoundingClientRect().top,
      },
      window: { height: root.clientHeight, width: root.clientWidth },
      area: {
        top: area.scrollTop,
        max: area.scrollHeight - area.clientHeight,
        scrollWidth: area.scrollWidth,
      },
    });
    let last = '';
    let still = 0;

    for (let i = 0; i < 300; i++) {
      await new Promise((done) => requestAnimationFrame(done));
      const now = read();
      const text = JSON.stringify(now);

      still = text === last ? still + 1 : 0;
      last = text;

      if (still === 8) {
        return now;
      }
    }

    throw new Error('the screen did not settle within 300 frames');
  });
}

/** The height of rows not yet seen is approximate, so it repeats until the end stops moving away */
export async function areaToEnd(inside: Locator): Promise<Place> {
  for (let i = 0; i < 40; i++) {
    const now = await placeOf(inside);

    if (now.area.top >= now.area.max - 1) {
      return now;
    }

    await inside.evaluate((from) => {
      let area: Element = from;

      while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) {
        area = area.parentElement!;
      }

      area.scrollTop = area.scrollHeight;
    });
  }

  throw new Error('the area did not reach the end');
}

/** Control: without a scrolling area the check of the page proves nothing */
export function expectAreaScrolls(place: Place): void {
  expect(place.area.max, 'the area content is longer than the area').toBeGreaterThan(100);
}

export function expectPageStill(place: Place): void {
  expect(place.page).toEqual({ ...place.window, y: 0, x: 0, header: 0 });
}

/** Inside the window and cut by no scrolling ancestor */
export async function expectWhole(what: Locator): Promise<void> {
  const cut = await what.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const out: string[] = [];
    const check = (name: string, top: number, bottom: number) => {
      if (box.top < top - 1 || box.bottom > bottom + 1) {
        out.push(`${name}: ${box.top}..${box.bottom} outside ${top}..${bottom}`);
      }
    };

    check('window', 0, window.innerHeight);

    for (let up = element.parentElement; up !== null; up = up.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(up).overflowY)) {
        const rect = up.getBoundingClientRect();

        check(up.tagName, rect.top, rect.bottom);
      }
    }

    return out;
  });

  expect(cut).toEqual([]);
}

export async function wheelDown(page: Page, over: Locator, times: number): Promise<void> {
  const box = (await over.boundingBox())!;
  const { height } = page.viewportSize()!;
  const top = Math.max(box.y, 0);
  const bottom = Math.min(box.y + box.height, height);

  await page.mouse.move(box.x + box.width / 2, (top + bottom) / 2);

  for (let i = 0; i < times; i++) {
    await page.mouse.wheel(0, 900);
  }
}
