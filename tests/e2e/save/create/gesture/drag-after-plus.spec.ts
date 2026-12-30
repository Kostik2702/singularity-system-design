/// <reference lib="dom" />
// What was begun is carried through: the type goes to the new Z, the link and the typed text stay in X. The other
// cases: tests/editor/stale-project/create/gesture.test.ts. Here: a type taken right after "+", by mouse and touch.
import { expect, test, type Page } from '@playwright/test';
import { expectNodesApart, nodes, type NodeType } from '@tests/e2e/editor/support';
import { viewOf } from '@tests/e2e/contracts/support/world';
import type { Point } from '@/common/types/canvas/point';
import { anyDialog, diagramNameField } from '@tests/e2e/shared/locators';
import { centreOfBox } from '@tests/e2e/shared/geometry';
import { setDelay, byTestId } from '@tests/e2e/save/support';
import {
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
  STEP,
  SLOW,
  SPEEDS,
  getPaletteItem,
  column,
  pause,
  centre,
  emptySpot,
  openName,
  typesOn,
  disk,
  typesIn,
  start,
  plus,
  carry,
  drop,
  ended,
  nodesOfSheet,
  under,
  watchPress,
} from '@tests/e2e/save/gesture-support';

test.use({ locale: 'en-US' });

test.describe('a type dragged right after "+" lands in the new schema under the pointer', () => {
  const ROWS: [string, number, number, ((page: Page) => Promise<void>)?][] = [
    ['fast, at once', 0, 0],
    ['slow, at once', SLOW, 0],
    ['fast, held for 1,7 s', 0, 1700],
    [
      'fast, X zoomed in and panned',
      0,
      0,
      async (page) => {
        const was = await viewOf(page);

        await byTestId(page, 'zoom-in').click();
        await byTestId(page, 'zoom-in').click();
        const point = await emptySpot(page);

        await page.mouse.move(point.x, point.y);
        await page.mouse.wheel(90, 70);
        await expect.poll(async () => (await viewOf(page)).zoom).not.toBe(was.zoom);
      },
    ],
  ];

  for (const [name, delay, ms, before] of ROWS) {
    test(name, async ({ page }) => {
      await start(page);
      await before?.(page);
      const textX = (await disk(page)).texts[DIAGRAM_ONE];

      await setDelay(page, delay);
      await plus(page);
      const at = await drop(page, 'queue', ms);

      await ended(page, DIAGRAM_THREE);
      await nodesOfSheet(page, ['queue']);
      await under(page, 'queue', at);
      await expect(nodes(page)).toHaveAttribute('data-selected', 'true');
      expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(textX);
      await expect(anyDialog(page)).toHaveCount(0);
    });
  }

  test('fast, over the title block: next to the title block, not under it', async ({ page }) => {
    await start(page);
    await plus(page);
    const stamp = (await byTestId(page, 'title-block').boundingBox())!;

    await carry(page, 'queue', { to: centreOfBox(stamp) });
    await page.mouse.up();
    await ended(page, DIAGRAM_THREE);
    await nodesOfSheet(page, ['queue']);
    await expectNodesApart(page);
    const node = (await nodes(page).boundingBox())!;
    const gapX = Math.max(stamp.x - node.x - node.width, node.x - stamp.x - stamp.width, 0);
    const gapY = Math.max(stamp.y - node.y - node.height, node.y - stamp.y - stamp.height, 0);

    expect(Math.max(gapX, gapY)).toBeLessThanOrEqual(4 * STEP);
  });

  test('slow, Enter in the field: taken before creation ends, held 2 s more after it', async ({
    page,
  }) => {
    await start(page);
    await setDelay(page, SLOW);
    await plus(page);
    await page.keyboard.press('Enter');
    const to = await emptySpot(page);

    await carry(page, 'queue', { to, holdMs: 300 });
    expect((await disk(page)).names, 'the type is taken before creation ends').toEqual([
      DIAGRAM_ONE,
      DIAGRAM_TWO,
    ]);
    await expect
      .poll(async () => (await disk(page)).names, { timeout: 10_000 })
      .toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);

    for (let i = 0; i < 20; i++) {
      await page.mouse.move(to.x - (i % 2), to.y);
      await pause(page, 100);
      expect(await openName(page)).toBe(DIAGRAM_ONE);
    }

    await page.mouse.move(to.x, to.y);
    await page.mouse.up();
    await ended(page, DIAGRAM_THREE);
    await nodesOfSheet(page, ['queue']);
    await under(page, 'queue', to);
  });
});

test.describe('the palette does not move away under a pressed button', () => {
  const ROWS: [string, number, string, string?, { width: number; height: number }?][] = [
    ['two schemas', 2, DIAGRAM_THREE],
    ['two schemas, a duplicate name with a warning', 2, DIAGRAM_ONE, 'already exists'],
    ['28 schemas, the column scrolled to the palette', 28, 'Diagram 29'],
    [
      '28 schemas, a 960x600 window, a duplicate name',
      28,
      DIAGRAM_ONE,
      'already exists',
      { width: 960, height: 600 },
    ],
  ];

  for (const [name, total, typed, warning, viewport] of ROWS) {
    test(name, async ({ page }) => {
      const options: NonNullable<Parameters<typeof start>[1]> = { total };

      if (viewport) {
        options.viewport = viewport;
      }

      await start(page, options);
      await plus(page, `Diagram ${total + 1}`);

      if (warning) {
        await diagramNameField(page).fill(typed);
        await expect(column(page).getByText(warning)).toBeVisible();
      }

      await getPaletteItem(page, 'queue').scrollIntoViewIfNeeded();

      if (total > 2) {
        expect(await column(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
      }

      const seen = await watchPress(page, 'queue');
      const at = await drop(page, 'queue', 700);
      const { tops, open } = await seen();

      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
      expect(open).toEqual([DIAGRAM_ONE]);
      await expect(diagramNameField(page)).toHaveCount(0);
      await expect(byTestId(page, 'schema-item')).toHaveCount(total + 1);
      await expect.poll(() => typesOn(page)).toEqual(['queue']);
      await under(page, 'queue', at);
      // A sheet with the same name: the last entry on disk is the new diagram
      await expect.poll(async () => (await disk(page)).names.at(-1)).toBe(typed);
    });
  }
});

test.describe('the name is erased and a type is taken', () => {
  for (const [hasPressedEnter, how] of [
    [false, 'clicked'],
    [true, 'clicked'],
    [true, 'dragged'],
  ] as const) {
    test(`${hasPressedEnter ? 'Enter was pressed, an error under the field' : 'Enter was not pressed'}, ${how}`, async ({
      page,
    }) => {
      await start(page);
      await plus(page);
      await diagramNameField(page).fill('');

      if (hasPressedEnter) {
        await page.keyboard.press('Enter');
        await expect(diagramNameField(page)).toHaveAttribute('aria-invalid', 'true');
      }

      const seen = await watchPress(page, 'queue');
      let at: Point | null = null;

      if (how === 'dragged') {
        at = await drop(page, 'queue', 300);
      } else {
        const point = await centre(page, getPaletteItem(page, 'queue'));

        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        await pause(page, 120);
        await page.mouse.up();
      }

      const { tops } = await seen();

      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
      await expect.poll(() => typesOn(page)).toEqual(['client', 'database', 'queue']);
      await ended(page, DIAGRAM_ONE, [DIAGRAM_ONE, DIAGRAM_TWO]);
      await expect.poll(() => typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database', 'queue']);

      if (at) {
        await under(page, 'queue', at);
      }
    });
  }
});

for (const [speed, delay] of SPEEDS) {
  test.describe(`clicks on the palette during creation, ${speed}`, () => {
    const click = async (page: Page, type: NodeType) => {
      const point = await centre(page, getPaletteItem(page, type));

      await page.mouse.click(point.x, point.y);
    };

    const ROWS: Record<string, [string[], (page: Page) => Promise<Point | void>]> = {
      'one click': [['queue'], (page) => click(page, 'queue')],
      'a double click, 80 ms pause': [
        ['queue', 'queue'],
        async (page) => {
          const point = await centre(page, getPaletteItem(page, 'queue'));

          await page.mouse.click(point.x, point.y);
          await pause(page, 80);
          await page.mouse.click(point.x, point.y);
        },
      ],
      'Queue, then Service at once': [
        ['queue', 'service'],
        async (page) => {
          const [point, spot] = [
            await centre(page, getPaletteItem(page, 'queue')),
            await centre(page, getPaletteItem(page, 'service')),
          ];

          await page.mouse.click(point.x, point.y);
          await page.mouse.click(spot.x, spot.y);
        },
      ],
      'Queue, then Service dragged at once': [
        ['queue', 'service'],
        async (page) => {
          await click(page, 'queue');

          return drop(page, 'service');
        },
      ],
    };

    for (const [name, [types, act]] of Object.entries(ROWS)) {
      test(name, async ({ page }) => {
        await start(page);
        await setDelay(page, delay);
        await plus(page);
        const at = await act(page);

        await ended(page, DIAGRAM_THREE);
        await nodesOfSheet(page, types);
        await expectNodesApart(page);

        if (at) {
          await under(page, 'service', at);
        } else {
          // The first one is in the middle of the sheet, up to the step aside from its neighbours
          const sheet = centreOfBox((await byTestId(page, 'canvas').boundingBox())!);
          const first = await centre(page, nodes(page).first());

          expect(Math.abs(first.x - sheet.x)).toBeLessThanOrEqual(2 * STEP);
          expect(Math.abs(first.y - sheet.y)).toBeLessThanOrEqual(4 * STEP);
        }
      });
    }
  });
}

test.describe('touch', () => {
  test.use({ hasTouch: true });

  for (const [speed, delay] of SPEEDS) {
    test(`Queue is tapped with a finger, ${speed}`, async ({ page }) => {
      await start(page);
      await setDelay(page, delay);
      await plus(page);
      const point = await centre(page, getPaletteItem(page, 'queue'));

      await page.touchscreen.tap(point.x, point.y);
      await ended(page, DIAGRAM_THREE);
      await nodesOfSheet(page, ['queue']);
    });
  }
});
