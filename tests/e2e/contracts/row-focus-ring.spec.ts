/// <reference lib="dom" />
// The ring is looked for in screenshot points: the class stays in `className` even when it loses and the ring is cut
// off.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import type { ThemeChoice } from '@tests/e2e/shared/types';
import { createHttpEntry } from '@/model/fixtures-contracts';
import {
  clickEdge,
  colorOf,
  enterContracts,
  openWorld,
  setTheme,
  type World,
} from './support/world';

const SCALE = 4;

test.use({ locale: 'en-US', deviceScaleFactor: SCALE });

function message(id: string) {
  return {
    id,
    form: 'async',
    name: 'Made',
    channel: 'made',
    direction: 'forward',
  };
}

const WORLD: World = {
  nodes: [
    { id: 'a', type: 'client', name: 'Web', x: 60, y: 60 },
    { id: 'b', type: 'service', name: 'Auth', x: 460, y: 60 },
    { id: 'o', type: 'service', name: 'Order', x: 60, y: 360 },
    { id: 'q', type: 'queue', name: 'Orders', x: 380, y: 360 },
    { id: 'n', type: 'service', name: 'Bill', x: 700, y: 360 },
  ],
  edges: [
    { id: 'eh', type: 'http', from: 'a', to: 'b' },
    { id: 'e1', type: 'async', from: 'o', to: 'q' },
    { id: 'e2', type: 'async', from: 'q', to: 'n' },
  ],
  contracts: {
    eh: Array.from({ length: 12 }, (_, i) =>
      createHttpEntry(`c${i}`, {
        method: 'POST',
        title: `Call ${i}`,
        path: `/p${i}`,
        responses: [
          { id: 'r1', status: 200, description: 'ok' },
          { id: 'r2', status: 401, description: 'no' },
        ],
      }),
    ),
    e1: [message('m1')],
    e2: [message('m2')],
  },
};

interface SheetMode {
  isForced?: boolean;
}

function rows(page: Page): Locator {
  return page.locator('[data-row-key]');
}

async function openSheet(
  page: Page,
  theme: ThemeChoice,
  { isForced = false }: SheetMode = {},
): Promise<void> {
  await openWorld(page, WORLD, { viewport: { width: 1440, height: 900 } });
  await setTheme(page, theme);

  if (isForced) {
    await page.emulateMedia({ forcedColors: 'active', colorScheme: theme });
  }
}

async function openList(
  page: Page,
  theme: ThemeChoice,
  { isForced = false }: SheetMode = {},
): Promise<void> {
  await openSheet(page, theme, { isForced });
  await clickEdge(page, 'eh');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(12);
}

/** Focus has to arrive from the keyboard, as it does for a user. */
async function tabTo(page: Page, target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab') {
  for (let i = 0; i < 120; i++) {
    await page.keyboard.press(key);

    const isFocused = await target.evaluate((element) => element === document.activeElement);

    if (isFocused) {
      return;
    }
  }

  throw new Error(`${key}: the focus did not reach the element`);
}

/** Rows not yet seen get their height while scrolling. */
async function settled(target: Locator) {
  return target.evaluate(async (element) => {
    let last = '';

    for (let i = 0, still = 0; i < 300 && still < 5; i++) {
      await new Promise((done) => requestAnimationFrame(done));
      const now = JSON.stringify(element.getBoundingClientRect());

      still = now === last ? still + 1 : 0;
      last = now;
    }

    const { x, y, width, height } = element.getBoundingClientRect();

    return {
      x,
      y,
      width,
      height,
      radius: parseFloat(getComputedStyle(element).borderTopLeftRadius),
    };
  });
}

interface Side {
  /** The colour at the middle of the ring line, when the whole side has one */
  color: string;
  /** Share of side points where the line has its full 2 px in this colour */
  solid: number;
  /** Share of side points where the line is no thicker: another colour right past both of its edges */
  thin: number;
  /** The most frequent colour 3 px inside the element */
  inside: string;
}

/**
 * `at` is how far inside the element edge the outer edge of the ring is, negative outside. One screenshot point at each
 * edge of the line is skipped, as it may be antialiased.
 */
async function ring(page: Page, element: Locator, at: number): Promise<Side[]> {
  const box = await settled(element);
  const view = page.viewportSize()!;
  const left = Math.max(0, Math.floor(box.x) - 5);
  const top = Math.max(0, Math.floor(box.y) - 5);
  const clip = {
    x: left,
    y: top,
    width: Math.min(view.width, Math.ceil(box.x + box.width) + 5) - left,
    height: Math.min(view.height, Math.ceil(box.y + box.height) + 5) - top,
  };
  const png = await page.screenshot({ clip, animations: 'disabled' });

  return page.evaluate(
    async ([base64, box, clip, at, scale]) => {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d')!;

      context.drawImage(image, 0, 0);
      const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
      const left = box.x - clip.x;
      const top = box.y - clip.y;
      const point = (x: number, y: number): string => {
        const [i, row] = [Math.floor(x * scale), Math.floor(y * scale)];

        const isBefore = i < 0 || row < 0;
        const isPast = i >= width || row >= height;

        if (isBefore || isPast) {
          return 'beyond the screenshot edge';
        }

        const index = (row * width + i) * 4;

        return `rgb(${data[index]}, ${data[index + 1]}, ${data[index + 2]})`;
      };

      const common = (all: string[]): string => {
        const count = new Map<string, number>();

        for (const one of all) {
          count.set(one, (count.get(one) ?? 0) + 1);
        }

        return [...count].sort((leftEntry, right) => right[1] - leftEntry[1])[0]![0];
      };

      const px = 1 / scale;
      const inset = box.radius + 4;
      /** `depth` goes from the edge inwards, `offset` along the side */
      const sides: [number, (offset: number, depth: number) => string][] = [
        [box.width, (offset, depth) => point(left + offset, top + depth)],
        [box.height, (offset, depth) => point(left + box.width - depth, top + offset)],
        [box.width, (offset, depth) => point(left + offset, top + box.height - depth)],
        [box.height, (offset, depth) => point(left + depth, top + offset)],
      ];

      return sides.map(([length, look]) => {
        const along: number[] = [];

        for (let offset = inset; offset < length - inset; offset += px) {
          along.push(offset);
        }

        const color = common(along.map((offset) => look(offset, at + 1)));
        const across: number[] = [];

        for (let depth = at + 1.5 * px; depth < at + 2 - px; depth += px) {
          across.push(depth);
        }

        const part = (ok: (offset: number) => boolean) => along.filter(ok).length / along.length;
        // The browser draws an edge on a whole pixel while the element may sit on a fraction: a shift of up to half a
        // pixel
        const shifted = [0, 1, -1, 2, -2].map((shift) => {
          const by = shift * px;
          const beyond = [at - 1.5 * px + by, at + 2 + 1.5 * px + by];

          return {
            color,
            solid: part((offset) => across.every((depth) => look(offset, depth + by) === color)),
            thin: part((offset) => beyond.every((depth) => look(offset, depth) !== color)),
            inside: common(along.map((offset) => look(offset, 3))),
          };
        });

        return shifted.sort(
          (leftShift, right) => right.solid + right.thin - leftShift.solid - leftShift.thin,
        )[0]!;
      });
    },
    [png.toString('base64'), box, clip, at, SCALE] as const,
  );
}

interface Ring {
  name: string;
  color: string;
  at?: number;
}

/** `at` as in `ring` */
async function expectRing(page: Page, element: Locator, { name, color, at = 0 }: Ring) {
  const got = await ring(page, element, at);

  expect(
    got.map(({ color, solid, thin }) => ({ color, solid, thin })),
    `${name}: top, right, bottom, left`,
  ).toEqual(Array.from({ length: 4 }, () => ({ color, solid: 1, thin: 1 })));

  for (const side of got) {
    expect(side.inside, `${name}: background at the ring`).not.toBe(color);
  }

  return got;
}

function accent(page: Page) {
  return colorOf(page, 'var(--color-accent)');
}

for (const theme of ['dark', 'light'] as const) {
  test(`the row focus ring shows on every side, ${theme}`, async ({ page }) => {
    await openList(page, theme);
    const color = await accent(page);

    if (theme === 'dark') {
      await tabTo(page, rows(page).first());
      await expectRing(page, rows(page).first(), { name: 'first', color });
    }

    const middle = rows(page).nth(5);

    await tabTo(page, middle);
    const [rest] = await expectRing(page, middle, { name: 'middle', color });

    await middle.hover({ position: { x: 60, y: 20 } });
    const [hovered] = await expectRing(page, middle, { name: 'middle, under the pointer', color });

    // Control: the pointer really does change the row background
    expect(hovered!.inside).not.toBe(rest!.inside);

    if (theme === 'dark') {
      await page.mouse.move(0, 0);
      await tabTo(page, rows(page).last());
      await expectRing(page, rows(page).last(), { name: 'last', color });
    }
  });

  test(`the row focus ring in forced-colors, ${theme} palette`, async ({ page }) => {
    await openList(page, theme, { isForced: true });
    const middle = rows(page).nth(5);

    await tabTo(page, middle);
    const [top] = await ring(page, middle, 0);
    // The mode works in the screenshot itself: the row background and the ring colour are system ones
    const system = await Promise.all(['Canvas', 'ButtonFace'].map((name) => colorOf(page, name)));

    expect(system).toContain(top!.inside);
    expect(top!.color, 'the ring colour comes from the system, not the theme').not.toBe(
      await accent(page),
    );
    await expectRing(page, middle, { name: 'middle', color: top!.color });
  });
}

test('the row focus ring after returning from a contract with Esc', async ({ page }) => {
  await openList(page, 'dark');
  await tabTo(page, rows(page).nth(5));
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'contract-detail')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(rows(page).nth(5)).toBeFocused();
  await expectRing(page, rows(page).nth(5), { name: 'after Esc', color: await accent(page) });
});

test('the row focus ring in a chain through a queue, which is read only', async ({ page }) => {
  await openSheet(page, 'dark');
  await clickEdge(page, 'e1');
  await clickEdge(page, 'e2', 'Shift');
  await enterContracts(page);
  await expect(rows(page).first()).toBeVisible();
  await expect(byTestId(page, 'row-actions')).toHaveCount(0);
  await tabTo(page, rows(page).first());
  await expectRing(page, rows(page).first(), { name: 'chain', color: await accent(page) });
});

test("going back with Shift+Tab through a scrolled list shows each row's focus ring", async ({
  page,
}) => {
  test.slow();
  await openList(page, 'dark');
  const color = await accent(page);

  await tabTo(page, rows(page).last());
  const scrolled = () =>
    page.locator('[data-actions]').evaluate((element) => {
      let area = element.parentElement!;

      while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) {
        area = area.parentElement!;
      }

      return area.scrollTop;
    });
  const end = await scrolled();

  expect(end).toBeGreaterThan(100);

  for (let i = 10; i >= 0; i--) {
    await tabTo(page, rows(page).nth(i), 'Shift+Tab');
    await expectRing(page, rows(page).nth(i), { name: `up, row ${i}`, color });
  }

  expect(await scrolled()).toBeLessThan(end);
});

test('a row under a held mouse button has no focus ring', async ({ page }) => {
  await openList(page, 'dark');
  const color = await accent(page);
  const row = rows(page).nth(2);

  await row.hover({ position: { x: 60, y: 20 } });
  await page.mouse.down();
  await expect(row).toBeFocused();

  for (const side of await ring(page, row, 0)) {
    // A solid background from the edge inwards, without the focus colour
    expect(side.color).toBe(side.inside);
    expect(side.color).not.toBe(color);
    expect(side.solid).toBe(1);
  }

  // Control: from the keyboard the same sampling finds the ring on the same row
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await tabTo(page, rows(page).nth(3));
  await tabTo(page, row, 'Shift+Tab');
  await expectRing(page, row, { name: 'the same row from the keyboard', color });
});

test('focus rings of the row buttons, the schema list and the node edge are outside, with a 1 px gap', async ({
  page,
}) => {
  await openSheet(page, 'dark');
  const color = await accent(page);

  await byTestId(page, 'canvas-node').first().click();
  const edge = byTestId(page, 'inspector-edge-row').first();

  await tabTo(page, edge);
  await expectRing(page, edge, { name: 'node edge', color, at: -3 });
  const schema = page.locator('button[aria-current="true"]').first();

  await tabTo(page, schema, 'Shift+Tab');
  await expectRing(page, schema, { name: 'schema list row', color, at: -3 });

  await clickEdge(page, 'eh');
  await enterContracts(page);
  const item = byTestId(page, 'contract-row').nth(5);
  const buttons = item.getByTestId('row-actions').getByRole('button');

  await tabTo(page, buttons.first());
  await expectRing(page, buttons.first(), { name: 'first row button', color, at: -3 });
  await tabTo(page, buttons.last());
  await expectRing(page, buttons.last(), { name: 'last row button', color, at: -3 });
  expect(await item.evaluate((listItem) => getComputedStyle(listItem).contentVisibility)).toBe(
    'auto',
  );
});
