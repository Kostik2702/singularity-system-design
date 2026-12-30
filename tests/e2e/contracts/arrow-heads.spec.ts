/// <reference lib="dom" />
// Shape and colour come from screenshot points, place and size from the page, so the system font does not matter.
// `screenshot({ fullPage: true })` drops the emulation, so only the area is shot.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { item, openGallery } from '@tests/e2e/design-system/support';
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

const THEMES: readonly ThemeChoice[] = ['dark', 'light'];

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
    { id: 'c', type: 'client', name: 'Chat', x: 60, y: 220 },
    { id: 'd', type: 'service', name: 'Hub', x: 460, y: 220 },
    { id: 'o', type: 'service', name: 'Order', x: 60, y: 380 },
    { id: 'q', type: 'queue', name: 'Orders', x: 380, y: 380 },
    { id: 'n', type: 'service', name: 'Bill', x: 700, y: 380 },
  ],
  edges: [
    { id: 'eh', type: 'http', from: 'a', to: 'b' },
    { id: 'ew', type: 'websocket', from: 'c', to: 'd' },
    { id: 'e1', type: 'async', from: 'o', to: 'q' },
    { id: 'e2', type: 'async', from: 'q', to: 'n' },
  ],
  contracts: {
    eh: [
      createHttpEntry('c0', {
        method: 'POST',
        title: 'Login',
        path: '/login',
        responses: [{ id: 'r1', status: 200, description: 'ok' }],
      }),
    ],
    e1: [message('m1')],
    e2: [message('m2')],
  },
};

async function openSheet(page: Page, theme: ThemeChoice): Promise<void> {
  await openWorld(page, WORLD, { viewport: { width: 1440, height: 900 } });
  await setTheme(page, theme);
  await page.emulateMedia({ forcedColors: 'active', colorScheme: theme });
}

async function openHttp(page: Page, theme: ThemeChoice): Promise<Locator> {
  await openSheet(page, theme);
  await clickEdge(page, 'eh');
  await enterContracts(page);
  const row = page.locator('[data-row-key]').first();

  await expect(row).toBeVisible();
  await page.mouse.move(0, 0);

  return row;
}

async function openChain(page: Page, theme: ThemeChoice): Promise<Locator> {
  await openSheet(page, theme);
  await clickEdge(page, 'e1');
  await clickEdge(page, 'e2', 'Shift');
  await enterContracts(page);
  const row = page.locator('[data-row-key]').first();

  await expect(row).toBeVisible();
  await page.mouse.move(0, 0);

  return row;
}

type End = 'left' | 'right';
interface Head {
  end: End;
  /** Painted share of a column near the base, in the middle and near the tip, if the tip points to `end` */
  columns: [number, number, number];
  /** Points inside the triangle, without its antialiased edge */
  colors: string[];
}
interface Arrow {
  isDashed: boolean;
  /** Painted points of the line, away from the heads */
  line: string[];
  background: string;
  heads: Head[];
}

/** A line is an element of zero height with a top border, its heads are ::before and ::after. */
async function arrows(page: Page, root: Locator): Promise<Arrow[]> {
  await root.scrollIntoViewIfNeeded();
  const found = await root.evaluate((element) =>
    [...element.querySelectorAll('*')].flatMap((line) => {
      const own = getComputedStyle(line);
      const px = (value: string) => parseFloat(value);
      const rect = line.getBoundingClientRect();
      const heads = (['::before', '::after'] as const).flatMap((which) => {
        const style = getComputedStyle(line, which);

        if (style.content !== '""' || style.position !== 'absolute') {
          return [];
        }

        // `border-box`: the borders that draw the head are already counted in the size
        if (style.boxSizing !== 'border-box') {
          throw new Error(`box-sizing: ${style.boxSizing}`);
        }

        const [width, height] = [px(style.width), px(style.height)];
        const x = rect.x + px(own.borderLeftWidth) + px(style.left);

        return [{ x, y: rect.y + px(own.borderTopWidth) + px(style.top), width, height }];
      });

      if (heads.length === 0 || own.borderTopStyle === 'none') {
        return [];
      }

      return [
        {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          thick: px(own.borderTopWidth),
          dashed: own.borderTopStyle === 'dashed',
          heads,
        },
      ];
    }),
  );
  const result: Arrow[] = [];

  for (const line of found) {
    const clip = {
      x: Math.floor(line.x) - 4,
      y: Math.floor(line.y) - 10,
      width: Math.ceil(line.width) + 9,
      height: 22,
    };
    const png = await page.screenshot({ clip, animations: 'disabled' });

    result.push(
      await page.evaluate(
        async ([base64, line, clip, scale]) => {
          const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext('2d')!;

          context.drawImage(image, 0, 0);
          const { data, width } = context.getImageData(0, 0, image.width, image.height);

          type Rgb = [number, number, number];
          const point = (x: number, y: number): Rgb => {
            const index =
              (Math.floor((y - clip.y) * scale) * width + Math.floor((x - clip.x) * scale)) * 4;

            return [data[index]!, data[index + 1]!, data[index + 2]!];
          };

          const text = (color: Rgb) => `rgb(${color.join(', ')})`;
          const range = (from: number, to: number) => {
            const all: number[] = [];

            for (let coordinate = from + 0.5 / scale; coordinate < to; coordinate += 1 / scale) {
              all.push(coordinate);
            }

            return all;
          };

          const common = (all: Rgb[]): Rgb => {
            const count = new Map<string, { counts: number; color: Rgb }>();

            for (const color of all) {
              const was = count.get(text(color));

              count.set(text(color), { counts: (was?.counts ?? 0) + 1, color });
            }

            return [...count.values()].sort((left, right) => right.counts - left.counts)[0]!.color;
          };

          // The background is the most frequent colour around the line, away from the heads
          const middle = range(line.x + line.width * 0.3, line.x + line.width * 0.7);
          const background = common(
            middle.flatMap((x) => range(line.y + 2, line.y + 5).map((y) => point(x, y))),
          );
          const far = (left: Rgb, right: Rgb) =>
            Math.abs(left[0] - right[0]) +
            Math.abs(left[1] - right[1]) +
            Math.abs(left[2] - right[2]);
          const strip = middle.map((x) => point(x, line.y + line.thick / 2));
          const ink = common(strip.filter((color) => far(color, background) > 60));
          const inked = (color: Rgb) => far(color, ink) < far(color, background);
          const heads = line.heads.map((head) => {
            const end =
              head.x + head.width / 2 > line.x + line.width / 2
                ? ('right' as const)
                : ('left' as const);
            // `part` goes from the base (0) to the tip (1)
            const at = (part: number) =>
              end === 'right' ? head.x + head.width * part : head.x + head.width * (1 - part);
            const column = (part: number) => {
              const ys = range(head.y, head.y + head.height);

              return ys.filter((y) => inked(point(at(part), y))).length / ys.length;
            };

            const colors = new Set<string>();

            for (const part of [0.15, 0.3, 0.45, 0.6]) {
              const half = (head.height / 2) * (1 - part) - 1;
              const mid = head.y + head.height / 2;

              for (const y of range(mid - half, mid + half)) {
                colors.add(text(point(at(part), y)));
              }
            }

            return {
              end,
              columns: [column(0.125), column(0.5), column(0.75)] as [number, number, number],
              colors: [...colors],
            };
          });

          return {
            isDashed: line.dashed,
            // Some points of a dashed line are background and antialiased ends of dashes
            line: line.dashed ? [text(ink)] : [...new Set(strip.map(text))],
            background: text(background),
            heads,
          };
        },
        [png.toString('base64'), line, clip, SCALE] as const,
      ),
    );
  }

  return result;
}

interface Expected {
  name: string;
  want: { ends: End[]; isDashed: boolean }[];
}

async function expectArrows(page: Page, root: Locator, { name, want }: Expected): Promise<Arrow[]> {
  const got = await arrows(page, root);

  expect(
    got.map((arrow) => ({
      ends: arrow.heads.map((head) => head.end).sort(),
      isDashed: arrow.isDashed,
    })),
    `${name}: arrows`,
  ).toEqual(want);
  // The mode works in the screenshot itself: the background is a system one
  const system = await Promise.all(['Canvas', 'ButtonFace'].map((one) => colorOf(page, one)));

  for (const [i, arrow] of got.entries()) {
    expect(system, `${name}, arrow ${i}: the background in the screenshot`).toContain(
      arrow.background,
    );
    expect(arrow.line, `${name}, arrow ${i}: a single line colour`).toHaveLength(1);
    expect(arrow.line[0]).not.toBe(arrow.background);

    for (const head of arrow.heads) {
      const say = `${name}, arrow ${i}, head ${head.end}: columns ${head.columns.join(' / ')}`;
      const [base, middle, tip] = head.columns;

      // The triangle covers 7/8, 1/2 and 1/4 of the height here, a square all of it. The very tip is skipped, as the
      // lifeline of the same colour runs through it in the full view. The tolerance is half a pixel.
      expect(Math.abs(base - 7 / 8), say).toBeLessThan(0.15);
      expect(Math.abs(middle - 1 / 2), say).toBeLessThan(0.15);
      expect(Math.abs(tip - 1 / 4), say).toBeLessThan(0.15);
      expect(head.colors, `${say}: colour`).toEqual(arrow.line);
    }
  }

  return got;
}

const RIGHT = { ends: ['right' as const], isDashed: false };
const LEFT = { ends: ['left' as const], isDashed: false };
const DASHED_RIGHT = { ...RIGHT, isDashed: true };
const DASHED_LEFT = { ...LEFT, isDashed: true };

for (const theme of THEMES) {
  test(`HTTP: header, row and contract, ${theme} palette`, async ({ page }) => {
    const row = await openHttp(page, theme);
    // The sender on the left, the receiver on the right
    const cards = byTestId(page, 'contracts-sides').locator('[data-end]');

    expect(
      await cards.evaluateAll((all) => all.map((element) => element.getAttribute('data-end'))),
    ).toEqual(['a', 'b']);
    await expectArrows(page, byTestId(page, 'contracts-sides'), { name: 'header', want: [RIGHT] });
    await expectArrows(page, row, { name: 'row', want: [RIGHT, LEFT] });
    // The emulation has one colour for button and window text, a user's palette may have two
    await page.addStyleTag({ content: '[data-row-key] { color: LinkText; }' });
    const link = await colorOf(page, 'LinkText');
    const inRow = await expectArrows(page, row, {
      name: 'row of another colour',
      want: [RIGHT, LEFT],
    });

    expect(inRow.map((arrow) => arrow.line[0])).toEqual([link, link]);
    await row.click();
    await expect(byTestId(page, 'contract-detail')).toBeVisible();
    await page.mouse.move(0, 0);
    const inDetail = await expectArrows(page, byTestId(page, 'contract-detail'), {
      name: 'contract',
      want: [RIGHT, LEFT],
    });

    for (const arrow of inDetail) {
      expect(arrow.line[0]).not.toBe(link);
    }
  });

  test(`a chain through a queue: header and row, ${theme} palette`, async ({ page }) => {
    const row = await openChain(page, theme);

    await expectArrows(page, row, { name: 'row', want: [DASHED_RIGHT, DASHED_RIGHT] });
    await expectArrows(page, byTestId(page, 'contracts-sides'), {
      name: 'header',
      want: [DASHED_RIGHT, DASHED_RIGHT],
    });
  });

  test(`WebSocket: the header line has two arrowheads, ${theme} palette`, async ({ page }) => {
    await openSheet(page, theme);
    await clickEdge(page, 'ew');
    await enterContracts(page);
    await expectArrows(page, byTestId(page, 'contracts-sides'), {
      name: 'header',
      want: [{ ends: ['left', 'right'], isDashed: false }],
    });
  });

  test(`gallery, full view and row: the dashed line points left, ${theme} palette`, async ({
    page,
  }) => {
    await openGallery(page, theme);
    await page.emulateMedia({ forcedColors: 'active', colorScheme: theme });

    for (const name of ['full / 2 дорожки', 'compact']) {
      await expectArrows(page, item(page, `Sequence / ${name}`), {
        name,
        want: [RIGHT, LEFT, DASHED_LEFT],
      });
    }
  });
}
