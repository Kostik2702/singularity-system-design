/// <reference lib="dom" />
// What was begun is carried through: the type goes to the new Z, the link and the typed text stay in X. The other
// cases: tests/editor/stale-project/create/gesture.test.ts.
import { expect, test, type Page } from '@playwright/test';
import {
  edges,
  expectNodesApart,
  nodes,
  type NodeType,
  nameField,
} from '@tests/e2e/editor/support';
import { clickEdge, viewOf } from '@tests/e2e/contracts/support/world';
import type { Point } from '@/common/types/canvas/point';
import { anyDialog, diagramNameField } from '@tests/e2e/shared/locators';
import { centreOfBox } from '@tests/e2e/shared/geometry';
import {
  expectState,
  failNextWrite,
  nodeByName,
  reloadAndReopen,
  schemaItem,
  setDelay,
  status,
  byTestId,
  catchStorageMaps,
} from '@tests/e2e/save/support';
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
  shiftAlpha,
  placeOf,
  carry,
  drop,
  link,
  typeInName,
  selectAlpha,
  ended,
  nodesOfSheet,
  usable,
  under,
  watchPress,
  countDialogs,
  refuseX,
  answer,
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

test('a type is picked while the previous schema is still being written before creation', async ({
  page,
}) => {
  await start(page);
  const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

  await shiftAlpha(page);
  await setDelay(page, SLOW);
  await plus(page);
  await page.keyboard.press('Enter');
  const point = await centre(page, getPaletteItem(page, 'queue'));

  await page.mouse.click(point.x, point.y);
  expect(await placeOf(page, DIAGRAM_ONE, 'n_a'), 'X is not written yet').toEqual(was);
  await ended(page, DIAGRAM_THREE);
  await nodesOfSheet(page, ['queue']);
  expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
});

test('a type picked by keyboard, slow: focus stays on the item, a second Enter adds a second node', async ({
  page,
}) => {
  await start(page);
  await setDelay(page, SLOW);
  await plus(page);
  await page.keyboard.press('Tab');
  await expect(getPaletteItem(page, 'client')).toBeFocused();
  await page.keyboard.press('Enter');
  await ended(page, DIAGRAM_THREE);
  await expect.poll(() => typesOn(page)).toEqual(['client']);
  await expect(getPaletteItem(page, 'client')).toBeFocused();
  await pause(page, 1000);
  await page.keyboard.press('Enter');
  await nodesOfSheet(page, ['client', 'client']);
});

test('Tab and Enter at once with a fast storage', async ({ page }) => {
  await start(page);
  await plus(page);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await ended(page, DIAGRAM_THREE);
  await nodesOfSheet(page, ['client']);
  await expect(getPaletteItem(page, 'client')).toBeFocused();
});

test.describe('a press on a type that is not a click', () => {
  for (const how of ['right button', 'held still for 1.5 s'] as const) {
    test(how, async ({ page }) => {
      await start(page);
      await plus(page);
      const point = await centre(page, getPaletteItem(page, 'queue'));

      if (how === 'right button') {
        await page.mouse.click(point.x, point.y, { button: 'right' });
      } else {
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        await pause(page, 1500);
        await page.mouse.up();
      }

      await ended(page, DIAGRAM_THREE);
      await pause(page, 400);
      // A type held still lands in Z: the item under the hand is not rebuilt
      const held = how === 'right button' ? [] : ['queue'];

      expect(await typesOn(page)).toEqual(held);
      await usable(page);
      await getPaletteItem(page, 'queue').click();
      await nodesOfSheet(page, [...held, 'queue']);
    });
  }
});

test.describe('a drag that ends off the sheet', () => {
  const ENDS: Record<string, (page: Page) => Promise<void>> = {
    'Esc over the sheet': async (page) => {
      await page.keyboard.press('Escape');
      await page.mouse.up();
    },
    'over the schema list': async (page) => {
      const point = await centre(page, schemaItem(page, DIAGRAM_TWO));

      await page.mouse.move(point.x, point.y, { steps: 5 });
      await page.mouse.up();
    },
    'over the header': async (page) => {
      const point = await centre(page, status(page));

      await page.mouse.move(point.x, point.y, { steps: 5 });
      await page.mouse.up();
    },
    'over the right column': async (page) => {
      const point = await centre(page, byTestId(page, 'inspector'));

      await page.mouse.move(point.x, point.y, { steps: 5 });
      await page.mouse.up();
    },
  };

  for (const [name, end] of Object.entries(ENDS)) {
    test(name, async ({ page }) => {
      await start(page);
      await plus(page);
      await carry(page, 'queue', { to: await emptySpot(page) });
      await end(page);
      await ended(page, DIAGRAM_THREE);
      await pause(page, 400);
      expect(await typesOn(page)).toEqual([]);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
      expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
      await usable(page);
      await plus(page, 'Diagram 4');
      await page.keyboard.press('Enter');
      await ended(page, 'Diagram 4', [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE, 'Diagram 4']);
      await pause(page, 300);
      expect(await typesOn(page)).toEqual([]);
    });
  }
});

for (const [speed, delay] of SPEEDS) {
  test.describe(`an edge started right after "+" stays in the previous schema, ${speed}`, () => {
    for (const [name, to, stop] of [
      ['the Beta handle', 'точка', 0],
      ['the body of the Beta node', 'тело', 0],
      ['the Beta handle, a 1,5 s pause midway', 'точка', 1500],
    ] as const) {
      test(name, async ({ page }) => {
        await start(page);
        await setDelay(page, delay);
        await plus(page);
        await link(page, to, stop);
        await ended(page, DIAGRAM_ONE);
        await expect(edges(page)).toHaveCount(1);
        await expect
          .poll(async () => (await disk(page)).sheets[DIAGRAM_ONE]!.edges)
          .toHaveLength(1);
        const { sheets } = await disk(page);

        expect(sheets[DIAGRAM_ONE]!.edges[0]).toMatchObject({
          from: { node: 'n_a' },
          to: { node: 'n_b' },
        });
        expect([sheets[DIAGRAM_THREE]!.nodes, sheets[DIAGRAM_THREE]!.edges]).toEqual([[], []]);
        await setDelay(page, 0);
        await usable(page);
      });
    }
  });
}

test.describe('an edge that fails', () => {
  test('an empty spot of the sheet', async ({ page }) => {
    await start(page);
    await plus(page);
    await link(page, 'пусто');
    await ended(page, DIAGRAM_THREE);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await typesOn(page)).toEqual([]);
    expect((await disk(page)).sheets[DIAGRAM_ONE]!.edges).toHaveLength(0);
  });

  test('the edge already exists: the duplicate message is shown', async ({ page }) => {
    await start(page);
    await link(page, 'точка');
    await expect(edges(page)).toHaveCount(1);
    await expectState(page, 'saved');
    const textX = (await disk(page)).texts[DIAGRAM_ONE];

    await plus(page);
    await link(page, 'точка');
    await ended(page, DIAGRAM_THREE);
    await expect(page.getByText(/already/i).first()).toBeVisible();
    expect(await typesOn(page)).toEqual([]);
    expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(textX);
  });
});

/** Types into the focused field letter by letter while the name field of the creation is open, then five more. */
async function typeUntilEnded(page: Page): Promise<string> {
  let text = '';
  const type = async (letter: string) => {
    text += letter;
    await page.keyboard.type(letter);
    await pause(page, 100);
  };

  for (let i = 0; i < 80; i++) {
    const openFields = await diagramNameField(page).count();

    if (openFields === 0) {
      break;
    }

    await type('abcdefgh'[i % 8]!);
  }

  expect(text.length, 'creation took longer than three letters').toBeGreaterThan(3);

  for (const letter of 'vwxyz') {
    await type(letter);
  }

  return text;
}

test.describe('text typed in the field on the right stays in the previous schema', () => {
  for (const [name, delay] of [
    ['fast, at once', 0],
    ['fast, after 700 ms', 0],
    ['slowly, a letter at a time until creation ends and 5 more', SLOW],
  ] as const) {
    test(name, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      await setDelay(page, delay);
      await plus(page);
      let text = 'abc';

      await nameField(page).click();
      await page.keyboard.press('End');

      if (name.endsWith('700 ms')) {
        await pause(page, 700);
      }

      if (delay === 0) {
        await page.keyboard.type(text);
      } else {
        text = await typeUntilEnded(page);
      }

      await ended(page, DIAGRAM_ONE);
      await expect(nameField(page)).toHaveValue(`Alpha${text}`);
      await expect(nameField(page)).toBeFocused();
      expect(
        await nameField(page).evaluate((element) => (element as HTMLInputElement).selectionStart),
      ).toBe(5 + text.length);
      await expect
        .poll(async () => (await disk(page)).sheets[DIAGRAM_ONE]!.nodes[0]!.name, {
          timeout: 15_000,
        })
        .toBe(`Alpha${text}`);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });
  }
});

for (const [speed, delay] of SPEEDS) {
  test.describe(`buttons and lists on the right act on the previous schema, ${speed}`, () => {
    const begin = async (page: Page, what: 'node' | 'edge') => {
      await start(page, { hasContract: true });

      if (what === 'node') {
        await selectAlpha(page);
      } else {
        await clickEdge(page, 'e_1');
        await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
      }

      await setDelay(page, delay);
      await plus(page);
    };

    test('"Delete" a node', async ({ page }) => {
      await begin(page, 'node');
      await byTestId(page, 'inspector-delete').click();
      await ended(page, DIAGRAM_ONE);
      await expect.poll(() => typesOn(page)).toEqual(['database']);
      await expect
        .poll(() => typesIn(page, DIAGRAM_ONE), { timeout: 10_000 })
        .toEqual(['database']);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });

    test('"Contracts" of an edge', async ({ page }) => {
      await begin(page, 'edge');
      await byTestId(page, 'contracts-entry').click();
      await expect(byTestId(page, 'contracts-view')).toBeVisible();
      await expect(byTestId(page, 'contract-row')).toHaveCount(1);
      await expect
        .poll(async () => (await disk(page)).names, { timeout: 10_000 })
        .toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
      await pause(page, 600);
      await expect(byTestId(page, 'contract-row')).toHaveCount(1);
      await setDelay(page, 0);
      await page.getByRole('button', { name: 'Back to schema' }).click();
      await ended(page, DIAGRAM_ONE);
      await expect(nodes(page)).toHaveCount(2);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });

    test('the type list, picked after 900 ms', async ({ page }) => {
      await begin(page, 'node');
      await byTestId(page, 'inspector-type').click();
      await pause(page, 900);
      await page.getByRole('option', { name: 'Service', exact: true }).click();
      await ended(page, DIAGRAM_ONE);
      await expect.poll(() => typesOn(page)).toEqual(['database', 'service']);
      await expect
        .poll(() => typesIn(page, DIAGRAM_ONE), { timeout: 10_000 })
        .toEqual(['database', 'service']);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });

    test('"Reverse" an edge', async ({ page }) => {
      await begin(page, 'edge');
      await byTestId(page, 'inspector-reverse').click();
      await ended(page, DIAGRAM_ONE);
      await expect
        .poll(async () => (await disk(page)).sheets[DIAGRAM_ONE]!.edges[0], { timeout: 15_000 })
        .toMatchObject({ from: { node: 'n_b' }, to: { node: 'n_a' } });
      await expect(edges(page)).toHaveCount(1);
      await setDelay(page, 0);
      await expect(byTestId(page, 'contracts-entry')).toContainText('1');
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });
  });
}

test.describe('the unsaved changes question does not break a drag', () => {
  for (const reply of ['save', 'discard'] as const) {
    test(reply === 'save' ? '«Сохранить»' : '«Не сохранять»', async ({ page }) => {
      await start(page, { autosave: false });
      const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

      await shiftAlpha(page);
      await expectState(page, 'dirty');
      await plus(page);
      const asked = await countDialogs(page);
      const seen = await watchPress(page, 'queue');
      const at = await drop(page, 'queue', 1200);

      expect(await seen()).toMatchObject({ open: [DIAGRAM_ONE], questions: 0 });
      await answer(page, reply);
      await ended(page, DIAGRAM_THREE);
      await expect.poll(() => typesOn(page)).toEqual(['queue']);
      await under(page, 'queue', at);
      expect(await asked()).toBe(1);
      expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
      const now = await placeOf(page, DIAGRAM_ONE, 'n_a');

      if (reply === 'save') {
        expect(now).not.toEqual(was);
      } else {
        expect(now).toEqual(was);
      }
    });
  }
});

test.describe('a question for other reasons also waits for the release', () => {
  // The answer after the fault is gone is in tests/editor/stale-project/create/gesture.test.ts: once refused, the page
  // storage stops writing to the snapshot
  test('autosave on, every write fails', async ({ page }) => {
    await start(page);
    const textX = (await disk(page)).texts[DIAGRAM_ONE];

    await page.evaluate(() => {
      const testWindow = window as unknown as { __SET__: typeof Storage.prototype.setItem };

      testWindow.__SET__ = Storage.prototype.setItem;

      Storage.prototype.setItem = () => {
        throw new DOMException('full', 'QuotaExceededError');
      };
    });

    await shiftAlpha(page);
    await expectState(page, 'error', 10_000);
    await plus(page);
    const seen = await watchPress(page, 'queue');
    const at = await drop(page, 'queue', 1200);

    expect(await seen()).toMatchObject({ open: [DIAGRAM_ONE], questions: 0 });
    await expect(byTestId(page, 'leave-dialog')).toBeVisible();
    expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(textX);

    await page.evaluate(() => {
      const testWindow = window as unknown as { __SET__: typeof Storage.prototype.setItem };

      Storage.prototype.setItem = testWindow.__SET__;
    });

    await answer(page, 'discard');
    await expect.poll(() => openName(page)).toBe(DIAGRAM_THREE);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await under(page, 'queue', at);
  });

  test('no autosave, a slow Ctrl+S write is running and will fail', async ({ page }) => {
    await start(page, { autosave: false });
    await shiftAlpha(page);
    await expectState(page, 'dirty');
    const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

    await setDelay(page, SLOW);
    await refuseX(page);
    await page.keyboard.press('ControlOrMeta+s');
    await plus(page);
    await expectState(page, 'saving');
    const seen = await watchPress(page, 'queue');
    const at = await drop(page, 'queue', 1500);

    expect(await seen()).toMatchObject({ open: [DIAGRAM_ONE], questions: 0 });
    await expect(byTestId(page, 'leave-dialog')).toBeVisible({ timeout: 10_000 });
    await setDelay(page, 0);
    await answer(page, 'save');
    await ended(page, DIAGRAM_THREE);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await under(page, 'queue', at);
    expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
  });
});

test.describe('the previous schema is not left, and there is no question', () => {
  const WORK: Record<string, [(page: Page) => Promise<void>, (page: Page) => Promise<void>]> = {
    'an edge was drawn': [
      (page) => link(page, 'точка'),
      (page) => expect(edges(page)).toHaveCount(1),
    ],
    'a name was typed': [
      (page) => typeInName(page),
      (page) => expect(nodeByName(page, 'Alphaabc')).toHaveCount(1),
    ],
    'Alpha was moved': [shiftAlpha, async () => {}],
  };

  for (const [name, [work, kept]] of Object.entries(WORK)) {
    test(name, async ({ page }) => {
      await start(page, { autosave: false });
      const textX = (await disk(page)).texts[DIAGRAM_ONE];
      const beta = await centre(page, nodeByName(page, 'Beta'));

      await nodeByName(page, 'Beta').click();
      await page.keyboard.press('Shift+ArrowDown');
      await expectState(page, 'dirty');
      const moved = await centre(page, nodeByName(page, 'Beta'));

      expect(moved.y).toBeGreaterThan(beta.y);
      await selectAlpha(page);
      const alpha = await centre(page, nodeByName(page, 'Alpha'));

      await plus(page);
      const asked = await countDialogs(page);

      await work(page);
      await ended(page, DIAGRAM_ONE);
      await pause(page, 500);
      expect(await asked()).toBe(0);
      await kept(page);

      if (name === 'Alpha was moved') {
        expect((await centre(page, nodeByName(page, 'Alpha'))).x).toBeGreaterThan(alpha.x + 50);
      }

      expect((await centre(page, nodeByName(page, 'Beta'))).y).toBeCloseTo(moved.y, 0);
      await expectState(page, 'dirty');
      expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(textX);
      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
      await byTestId(page, 'btn-back').click();
      await expect(byTestId(page, 'leave-dialog-text')).toContainText(DIAGRAM_ONE);
      expect(await asked()).toBe(1);
      await answer(page, 'cancel');
    });
  }
});

test('X is saved by the same press on "Save": nothing to lose, no question', async ({ page }) => {
  await start(page, { autosave: false });
  const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

  await shiftAlpha(page);
  await expectState(page, 'dirty');
  await plus(page);
  const asked = await countDialogs(page);

  await byTestId(page, 'btn-save').click();
  await expect.poll(() => placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
  await pause(page, 500);
  expect(await asked()).toBe(0);
  await expect
    .poll(async () => (await disk(page)).names)
    .toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
});

test.describe('the new schema does not open, the node is nowhere', () => {
  const nowhere = async (page: Page) => {
    await pause(page, 500);
    expect(await openName(page)).toBe(DIAGRAM_ONE);
    expect(await typesOn(page)).toEqual(['client', 'database']);
    expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
    expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
    await expect(diagramNameField(page)).toHaveValue(DIAGRAM_THREE);
  };

  test('the write fails', async ({ page }) => {
    await start(page);
    await failNextWrite(page);
    await plus(page);
    await getPaletteItem(page, 'queue').click();
    await expect(page.getByRole('alert')).toHaveCount(1);
    await nowhere(page);
    await diagramNameField(page).press('Enter');
    await ended(page, DIAGRAM_THREE);
    await pause(page, 400);
    expect(await typesOn(page)).toEqual([]);
  });

  for (const reply of ['cancel', 'save'] as const) {
    test(reply === 'cancel' ? '«Отмена»' : '"Save", the write failed', async ({ page }) => {
      await start(page, { autosave: false });
      await shiftAlpha(page);
      await plus(page);
      await getPaletteItem(page, 'queue').click();
      await expect(byTestId(page, 'leave-dialog')).toBeVisible();

      if (reply === 'save') {
        await failNextWrite(page);
      }

      await answer(page, reply);
      await expect(anyDialog(page)).toHaveCount(0);

      if (reply === 'save') {
        await expect(page.getByRole('alert')).not.toHaveCount(0);
      } else {
        await expect(page.getByRole('alert')).toHaveCount(0);
      }

      await nowhere(page);
      await expect(status(page)).not.toHaveAttribute('data-state', 'saved');
      await diagramNameField(page).press('Enter');
      await answer(page, 'discard');
      await ended(page, DIAGRAM_THREE);
      await pause(page, 400);
      expect(await typesOn(page)).toEqual([]);
    });
  }
});

test.describe('a creation failure leaves work in the previous schema alone', () => {
  for (const work of ['edge', 'name', 'move'] as const) {
    test(work, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      const alpha = await centre(page, nodeByName(page, 'Alpha'));

      await failNextWrite(page);
      await plus(page);

      if (work === 'edge') {
        await link(page, 'точка');
      }

      if (work === 'name') {
        await typeInName(page);
      }

      if (work === 'move') {
        await shiftAlpha(page);
      }

      await expect(page.getByRole('alert')).toHaveCount(1);
      await pause(page, 500);
      expect(await openName(page)).toBe(DIAGRAM_ONE);

      if (work === 'edge') {
        await expect(edges(page)).toHaveCount(1);
      }

      if (work === 'name') {
        await expect(nameField(page)).toHaveValue('Alphaabc');
        await expect(nameField(page)).toBeFocused();
      }

      if (work === 'move') {
        expect((await centre(page, nodeByName(page, 'Alpha'))).x).toBeGreaterThan(alpha.x + 50);
      }

      await expect(diagramNameField(page)).toHaveValue(DIAGRAM_THREE);
      await expect(diagramNameField(page)).not.toBeFocused();
      expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
    });
  }
});

test.describe('after work in the previous schema a type lands in that same schema', () => {
  for (const work of ['edge', 'name'] as const) {
    test(work, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      await setDelay(page, SLOW);
      await plus(page);

      if (work === 'edge') {
        await link(page, 'точка');
      } else {
        await typeInName(page);
      }

      await expect(diagramNameField(page), 'creation is still running').toHaveCount(1);
      const point = await centre(page, getPaletteItem(page, 'queue'));

      await page.mouse.click(point.x, point.y);
      await ended(page, DIAGRAM_ONE);
      await expect.poll(() => typesOn(page)).toEqual(['client', 'database', 'queue']);
      await expect
        .poll(() => typesIn(page, DIAGRAM_ONE), { timeout: 15_000 })
        .toEqual(['client', 'database', 'queue']);

      if (work === 'edge') {
        await expect(edges(page)).toHaveCount(1);
      } else {
        await expect(nodeByName(page, 'Alphaabc')).toHaveCount(1);
      }

      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });
  }
});

test.describe('one undo step in its own schema', () => {
  test('a type was dragged', async ({ page }) => {
    await start(page);
    await plus(page);
    await drop(page, 'queue');
    await ended(page, DIAGRAM_THREE);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => typesOn(page)).toEqual([]);
    expect(await openName(page)).toBe(DIAGRAM_THREE);
    await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
  });

  test('an edge was drawn', async ({ page }) => {
    await start(page);
    await plus(page);
    await link(page, 'точка');
    await ended(page, DIAGRAM_ONE);
    await expect(edges(page)).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(edges(page)).toHaveCount(0);
    expect(await typesOn(page)).toEqual(['client', 'database']);
    await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(edges(page)).toHaveCount(1);
  });
});

test.describe('leaving right after a drop, autosave on, slow', () => {
  for (const [name, where] of [
    ['«К проектам»', null],
    ['schema Y', DIAGRAM_TWO],
    ['schema X', DIAGRAM_ONE],
  ] as const) {
    test(name, async ({ page }) => {
      await start(page);
      const asked = await countDialogs(page);

      await setDelay(page, SLOW);
      await plus(page);
      const way = await centre(
        page,
        where === null ? byTestId(page, 'btn-back') : schemaItem(page, where),
      );

      await drop(page, 'queue');
      await page.mouse.click(way.x, way.y);

      if (where === null) {
        await expect(byTestId(page, 'project-row')).toHaveCount(1, { timeout: 15_000 });
      } else {
        await expect
          .poll(async () => (await disk(page)).names, { timeout: 15_000 })
          .toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
        await expect
          .poll(() => typesIn(page, DIAGRAM_THREE), { timeout: 15_000 })
          .toEqual(['queue']);
        await ended(page, where);
        await setDelay(page, 0);
        await expect
          .poll(() => typesOn(page))
          .toEqual(where === DIAGRAM_ONE ? ['client', 'database'] : []);
      }

      expect(await typesIn(page, DIAGRAM_THREE)).toEqual(['queue']);
      expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
      expect(await asked()).toBe(0);
    });
  }
});

async function actWhileCreating(page: Page, act: string): Promise<Point | null> {
  let at: Point | null = null;

  if (act === 'click' || act === 'refused') {
    await getPaletteItem(page, 'queue').click();
  }

  if (act === 'drag') {
    at = await drop(page, 'queue', 400);
  }

  if (act === 'link') {
    await link(page, 'точка');
  }

  if (act === 'name') {
    await typeInName(page);
  }

  return at;
}

test.describe('leaving right after a drop, no autosave, slow', () => {
  for (const reply of ['cancel', 'save', 'discard'] as const) {
    test(reply, async ({ page }) => {
      await start(page, { autosave: false });
      const asked = await countDialogs(page);

      await setDelay(page, SLOW);
      await plus(page);
      const back = await centre(page, byTestId(page, 'btn-back'));

      await drop(page, 'queue');
      await page.mouse.click(back.x, back.y);
      await expect(byTestId(page, 'leave-dialog-text')).toContainText(DIAGRAM_THREE, {
        timeout: 15_000,
      });
      await setDelay(page, 0);
      await answer(page, reply);

      if (reply === 'cancel') {
        await ended(page, DIAGRAM_THREE);
        expect(await typesOn(page)).toEqual(['queue']);
        await expectState(page, 'dirty');
      } else {
        await expect(byTestId(page, 'project-row')).toHaveCount(1);
      }

      expect(await typesIn(page, DIAGRAM_THREE)).toEqual(reply === 'save' ? ['queue'] : []);
      expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
      expect(await asked()).toBe(1);
    });
  }
});

for (const [speed, delay] of SPEEDS) {
  test.describe(`a rename by a click outside does not swallow the gesture, ${speed}`, () => {
    const rename = async (page: Page, name: string) => {
      await schemaItem(page, DIAGRAM_ONE).hover();
      await schemaItem(page, DIAGRAM_ONE).getByRole('button', { name: 'Rename' }).click();
      await diagramNameField(page).fill(name);
    };

    const three = ['client', 'database', 'queue'];

    for (const [name, title, act] of [
      ['a click on a type', 'Bills', 'click'],
      ['a duplicate name, a type dragged', DIAGRAM_TWO, 'drag'],
      ['edge', 'Bills', 'link'],
      ['a node name', 'Bills', 'name'],
      ['the write fails, a click on a type', 'Bills', 'refused'],
    ] as const) {
      test(name, async ({ page }) => {
        await start(page);
        await selectAlpha(page);
        await rename(page, title);
        await setDelay(page, delay);

        if (act === 'refused') {
          await failNextWrite(page);
        }

        const at = await actWhileCreating(page, act);

        if (act === 'refused') {
          await expect(page.getByRole('alert')).toHaveCount(1, { timeout: 10_000 });
          await expect(diagramNameField(page)).toHaveValue('Bills');
          expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
        } else {
          await ended(page, title, [title, DIAGRAM_TWO]);
        }

        if (act === 'link') {
          await expect(edges(page)).toHaveCount(1);
        } else if (act === 'name') {
          await expect(nameField(page)).toHaveValue('Alphaabc');
          await expect(nameField(page)).toBeFocused();
        } else {
          await expect.poll(() => typesOn(page)).toEqual(three);
        }

        if (at) {
          await under(page, 'queue', at);
        }
      });
    }
  });
}

test.describe('the previous schema does not change on a closed screen, slow', () => {
  const press = async (page: Page) => {
    for (const key of ['Delete', 'ArrowRight', 'ControlOrMeta+z']) {
      await page.keyboard.press(key);
    }
  };

  const clickSheet = async (page: Page) => {
    const point = await emptySpot(page);

    await page.mouse.click(point.x, point.y);
  };

  const clickType = async (page: Page) => {
    const point = await centre(page, getPaletteItem(page, 'queue'));

    await page.mouse.click(point.x, point.y);
  };

  const ROWS: Record<
    string,
    [(page: Page) => Promise<void>, (page: Page) => Promise<void>, string, string[], string[]]
  > = {
    '"+" and a click on a type': [
      async (page) => {
        await plus(page);
        await clickType(page);
      },
      clickSheet,
      DIAGRAM_THREE,
      [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
      ['queue'],
    ],
    '"+" and a click on the empty sheet': [
      async (page) => {
        await plus(page);
        await clickSheet(page);
      },
      clickSheet,
      DIAGRAM_THREE,
      [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
      [],
    ],
    'a rename by Enter': [
      async (page) => {
        await schemaItem(page, DIAGRAM_ONE).getByRole('button', { name: 'Rename' }).click();
        await diagramNameField(page).fill('Bills');
        await page.keyboard.press('Enter');
      },
      clickType,
      'Bills',
      ['Bills', DIAGRAM_TWO],
      ['client', 'database'],
    ],
    'deleting Y': [
      async (page) => {
        await schemaItem(page, DIAGRAM_TWO).getByRole('button', { name: 'Delete' }).click();
        await anyDialog(page).getByRole('button', { name: 'Delete' }).click();
        await expect(anyDialog(page)).toHaveCount(0);
      },
      clickType,
      DIAGRAM_ONE,
      [DIAGRAM_ONE],
      ['client', 'database'],
    ],
    'opening Y': [
      async (page) => {
        const point = await centre(page, schemaItem(page, DIAGRAM_TWO));

        await page.mouse.click(point.x, point.y);
      },
      clickType,
      DIAGRAM_TWO,
      [DIAGRAM_ONE, DIAGRAM_TWO],
      [],
    ],
  };

  for (const [name, [occupy, more, shown, list, types]] of Object.entries(ROWS)) {
    test(name, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      const place = await placeOf(page, DIAGRAM_ONE, 'n_a');

      await setDelay(page, SLOW);
      await occupy(page);
      await press(page);
      await more(page);
      expect((await disk(page)).names, 'the action was still running').not.toEqual(
        shown === DIAGRAM_TWO ? [] : list,
      );
      await ended(page, shown, list);
      await pause(page, 1500);
      await expect.poll(() => typesOn(page)).toEqual(types);
      const { sheets } = await disk(page);
      const sheet = sheets[shown === 'Bills' ? 'Bills' : DIAGRAM_ONE]!;

      expect(sheet.nodes.map((node) => node.type).sort()).toEqual(['client', 'database']);
      expect(sheet.layout.nodes.n_a).toEqual(place);

      if (types.length === 2) {
        await expect(byTestId(page, 'btn-undo')).toBeDisabled();
      }
    });
  }
});

test.describe('a node is written once and to one file', () => {
  for (const isEdited of [false, true]) {
    test(isEdited ? 'Alpha moved right before "+"' : 'X is saved', async ({ page }) => {
      await start(page);
      const textX = (await disk(page)).texts[DIAGRAM_ONE];
      const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

      if (isEdited) {
        await shiftAlpha(page);
        await pause(page, 500);
        expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).toEqual(was);
      }

      await plus(page);
      await drop(page, 'queue');
      await ended(page, DIAGRAM_THREE);
      await nodesOfSheet(page, ['queue']);
      await expectState(page, 'saved');

      if (isEdited) {
        expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
      } else {
        expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(textX);
      }

      await reloadAndReopen(page, DIAGRAM_THREE);
      await expect.poll(() => typesOn(page)).toEqual(['queue']);
      await ended(page, DIAGRAM_THREE);
      await schemaItem(page, DIAGRAM_ONE).click();
      await expect.poll(() => typesOn(page)).toEqual(['client', 'database']);
    });
  }
});

test.describe('the schema disappears from disk during a gesture', () => {
  const BAR = 'will be gone if you leave without saving';
  /** Another program removes the diagram: its entry in project.json and its file. */
  const takeOut = (page: Page, name: string) =>
    page.evaluate(async (gone) => {
      const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
        nodes: { path: string; data?: string }[];
      };
      const at = snap.nodes.find((node) => node.path.endsWith('/project.json'))!;
      const manifest = JSON.parse(atob(at.data!)) as { schemas: { name: string; file: string }[] };
      const { file } = manifest.schemas.find((schema) => schema.name === gone)!;

      manifest.schemas = manifest.schemas.filter((schema) => schema.name !== gone);
      await window.__SSD_TEST__!.putFile(at.path, JSON.stringify(manifest));
      const path = at.path.replace(/project\.json$/, file);
      let deleted = 0;

      const maps = window.__MAPS__;

      if (maps === undefined) {
        throw new Error('catchStorageMaps was not called before the page loaded');
      }

      for (const map of maps) {
        if (map.delete(path)) {
          deleted += 1;
        }
      }

      if (deleted === 0) {
        throw new Error('there was no file');
      }
    }, name);

  test('X is removed outside, a bar over the sheet: the node is under the pointer though the bar is gone', async ({
    page,
  }) => {
    await catchStorageMaps(page);
    await start(page);
    await takeOut(page, DIAGRAM_ONE);
    // A write is what tells the window about the loss
    await schemaItem(page, DIAGRAM_TWO).getByRole('button', { name: 'Rename' }).click();
    await diagramNameField(page).fill('Payments');
    await page.keyboard.press('Enter');
    await expect(page.getByText(BAR)).toBeVisible();
    const top = (await byTestId(page, 'canvas').boundingBox())!.y;

    await byTestId(page, 'create-schema').click();
    await expect(diagramNameField(page)).toBeFocused();
    const named = await diagramNameField(page).inputValue();
    const at = await drop(page, 'queue');

    await expect.poll(() => openName(page)).toBe(named);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await expect(page.getByText(BAR)).toHaveCount(0);
    expect((await byTestId(page, 'canvas').boundingBox())!.y, 'the sheet moved up').toBeLessThan(
      top,
    );
    await under(page, 'queue', at);
    await expect(anyDialog(page)).toHaveCount(0);
    await expect.poll(() => typesIn(page, named)).toEqual(['queue']);
  });

  test('X with edits is removed outside: the dialog about it comes after creation', async ({
    page,
  }) => {
    await catchStorageMaps(page);
    await start(page);
    await takeOut(page, DIAGRAM_ONE);
    await shiftAlpha(page);
    await plus(page);
    const seen = await watchPress(page, 'queue');
    const at = await drop(page, 'queue', 1500);

    expect(await seen()).toMatchObject({ open: [DIAGRAM_ONE], questions: 0 });
    await expect(page.getByRole('dialog', { name: 'Diagram saved separately' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await expect.poll(() => openName(page)).toBe(DIAGRAM_THREE);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await under(page, 'queue', at);
    await expect
      .poll(async () => [...(await disk(page)).names].sort())
      .toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
    expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
  });

  test('the file and write of Z are erased before the first node write', async ({ page }) => {
    await catchStorageMaps(page);
    await start(page);
    await plus(page);
    const at = await drop(page, 'queue');

    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await takeOut(page, DIAGRAM_THREE);
    await under(page, 'queue', at);
    await expect.poll(() => typesIn(page, DIAGRAM_THREE), { timeout: 10_000 }).toEqual(['queue']);
    expect(await typesOn(page)).toEqual(['queue']);
  });
});

test.describe('"Undo" in the header right after "+"', () => {
  test('Alpha was moved: the step is undone, X is open', async ({ page }) => {
    await start(page);
    const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

    await shiftAlpha(page);
    await expect.poll(() => placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
    await expectState(page, 'saved');
    await plus(page);
    await byTestId(page, 'btn-undo').click();
    await ended(page, DIAGRAM_ONE);
    await expect.poll(() => placeOf(page, DIAGRAM_ONE, 'n_a')).toEqual(was);
    expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
  });

  test('nothing to undo: Z is open', async ({ page }) => {
    await start(page);
    await plus(page);
    const point = await centre(page, byTestId(page, 'btn-undo'));

    await page.mouse.click(point.x, point.y);
    await ended(page, DIAGRAM_THREE);
    expect(await typesOn(page)).toEqual([]);
  });
});

test('a double click on a type below a long list', async ({ page }) => {
  await start(page, { total: 28 });
  await plus(page, 'Diagram 29');
  await getPaletteItem(page, 'queue').scrollIntoViewIfNeeded();
  const scroll = () => column(page).evaluate((element) => element.scrollTop);
  const was = await scroll();

  expect(was).toBeGreaterThan(100);
  const point = await centre(page, getPaletteItem(page, 'queue'));

  await page.mouse.click(point.x, point.y);
  await pause(page, 80);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => openName(page)).toBe('Diagram 29');
  await expect.poll(() => typesOn(page)).toEqual(['queue', 'queue']);
  expect(Math.abs((await scroll()) - was)).toBeLessThanOrEqual(1);
  expect(
    await page.evaluate(
      (at) =>
        document
          .elementFromPoint(at.x, at.y)
          ?.closest('[data-node-type]')
          ?.getAttribute('data-node-type'),
      point,
    ),
  ).toBe('queue');
});

test('a long name scrolled the field itself: the column scroll is unchanged, no other schema opens', async ({
  page,
}) => {
  await start(page, { total: 28 });
  await plus(page, 'Diagram 29');
  await diagramNameField(page).pressSequentially(
    'A very long name of a diagram that does not fit into the field',
  );
  const name = await diagramNameField(page).inputValue();

  await getPaletteItem(page, 'queue').scrollIntoViewIfNeeded();
  const scroll = () => column(page).evaluate((element) => element.scrollTop);
  const was = await scroll();

  expect(was).toBeGreaterThan(100);
  const point = await centre(page, getPaletteItem(page, 'queue'));

  await page.mouse.click(point.x, point.y);
  await pause(page, 80);
  await page.mouse.click(point.x, point.y);
  await expect.poll(async () => (await disk(page)).names.at(-1)).toBe(name);
  await pause(page, 500);
  expect(await openName(page)).toBe(name);
  expect(await typesOn(page)).toEqual(['queue', 'queue']);
  expect(Math.abs((await scroll()) - was)).toBeLessThanOrEqual(1);
});

test.describe('without a gesture the column does not move', () => {
  for (const what of ['rename', 'creation'] as const) {
    test(`a schema picked from the scrolled list, then ${what} by Enter`, async ({ page }) => {
      await start(page, { total: 28 });
      const scroll = () => column(page).evaluate((element) => element.scrollTop);

      await column(page).evaluate((element) => {
        element.scrollTop = 300;
      });

      await expect.poll(scroll).toBe(300);
      await schemaItem(page, 'Flow 12').click();
      await expect.poll(() => openName(page)).toBe('Flow 12');

      await column(page).evaluate((element) => {
        element.scrollTop = 0;
      });

      if (what === 'creation') {
        await plus(page, 'Diagram 29');
      } else {
        await schemaItem(page, 'Flow 5').getByRole('button', { name: 'Rename' }).click();
        await diagramNameField(page).fill('Bills');
      }

      const was = what === 'creation' ? null : await scroll();

      await page.keyboard.press('Enter');
      await expect(diagramNameField(page)).toHaveCount(0);
      await pause(page, 300);

      if (was === null) {
        expect(await openName(page)).toBe('Diagram 29');
      } else {
        expect(await scroll()).toBe(was);
      }
    });
  }
});

test.describe('without a started gesture everything is as before', () => {
  test('"+" and Esc, then a click on a type: the node is in X', async ({ page }) => {
    await start(page);
    await plus(page);
    await page.keyboard.press('Escape');
    await getPaletteItem(page, 'queue').click();
    await ended(page, DIAGRAM_ONE, [DIAGRAM_ONE, DIAGRAM_TWO]);
    await expect.poll(() => typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database', 'queue']);
  });

  test('a type dragged onto the sheet without "+": one node exactly under the pointer', async ({
    page,
  }) => {
    await start(page);
    const at = await drop(page, 'queue');

    await ended(page, DIAGRAM_ONE, [DIAGRAM_ONE, DIAGRAM_TWO]);
    await expect.poll(() => typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database', 'queue']);
    expect(await typesOn(page)).toEqual(['client', 'database', 'queue']);
    await under(page, 'queue', at);
  });

  test('an edge drawn without "+": one edge in X', async ({ page }) => {
    await start(page);
    await link(page, 'точка');
    await expect(edges(page)).toHaveCount(1);
    await expect.poll(async () => (await disk(page)).sheets[DIAGRAM_ONE]!.edges).toHaveLength(1);
    expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
  });
});
