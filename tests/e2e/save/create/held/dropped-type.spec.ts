/// <reference lib="dom" />
// A type dropped on the sheet while Z is being created.
import { expect, test, type Page } from '@playwright/test';
import type { Point } from '@/common/types/canvas/point';
import { anyDialog, diagramNameField } from '@tests/e2e/shared/locators';
import { centreOfBox } from '@tests/e2e/shared/geometry';
import { byTestId } from '@tests/e2e/save/support';
import {
  centre,
  disk,
  emptySpot,
  ended,
  getPaletteItem,
  openName,
  pause,
  start,
  STEP,
  typesIn,
  typesOn,
  under,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
} from '@tests/e2e/save/gesture-support';
import {
  exportWindow,
  focusInDialog,
  hold,
  onDisk,
  pencil,
  plusEnter,
  pressPlus,
  release,
  rename,
  settled,
  trash,
  waitParked,
} from '@tests/e2e/save/held-support';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import { TWO, plusOpen, enterName, DIAGRAM_FOUR } from './creation-steps';

test.use({ locale: 'en-US' });
holdDiskWithoutErrors();

function undo(page: Page) {
  return byTestId(page, 'btn-undo').click();
}

/** The type is dragged onto a closed sheet: `dragTo` would wait for the sheet to open. */
async function dragOver(page: Page): Promise<Point> {
  const to = await emptySpot(page);
  const from = await centre(page, getPaletteItem(page, 'queue'));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y + 4, { steps: 3 });
  await page.mouse.move(to.x - 6, to.y, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 2 });
  await page.mouse.up();

  return to;
}

function queue(page: Page) {
  return getPaletteItem(page, 'queue').click();
}

function queueNodeOn(page: Page) {
  return page.locator('[data-testid=canvas-node][data-node-type=queue]');
}

async function expectPutMidSheet(page: Page): Promise<void> {
  const sheet = centreOfBox((await byTestId(page, 'canvas').boundingBox())!);
  const put = await centre(page, queueNodeOn(page));

  expect(Math.abs(put.x - sheet.x)).toBeLessThanOrEqual(2 * STEP);
  expect(Math.abs(put.y - sheet.y)).toBeLessThanOrEqual(4 * STEP);
}

async function expectNodesApart(page: Page): Promise<void> {
  const [queueBox, box] = [
    (await queueNodeOn(page).boundingBox())!,
    (await page.locator('[data-testid=canvas-node][data-node-type=service]').boundingBox())!,
  ];
  const isLeftOrRight = queueBox.x + queueBox.width <= box.x || box.x + box.width <= queueBox.x;
  const isAboveOrBelow = queueBox.y + queueBox.height <= box.y || box.y + box.height <= queueBox.y;

  expect(
    isLeftOrRight || isAboveOrBelow,
    'the nodes are side by side, not on top of each other',
  ).toBe(true);
}

async function expectUndone(page: Page, added: string[]): Promise<void> {
  for (let left = added.length - 1; left >= 0; left -= 1) {
    await undo(page);
    await expect.poll(() => typesOn(page)).toEqual([...TWO, ...added.slice(0, left)].sort());
  }
}

const DROPS_DURING_CREATION: Record<
  string,
  {
    act(page: Page): Promise<Point | unknown>;
    added: string[];
    into?: 'Z';
    begun: 'field' | 'window' | 'next' | '';
    isDragged?: true;
    isRenamed?: true;
  }
> = {
  'Queue, the name field of A': {
    act: async (page) => {
      await queue(page);
      await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
    },
    added: ['queue'],
    begun: 'field',
  },
  'Queue, Service, the name field of A': {
    act: async (page) => {
      await queue(page);
      await getPaletteItem(page, 'service').click();
      await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
    },
    added: ['queue', 'service'],
    begun: 'field',
  },
  'Queue, the question about deleting A': {
    act: async (page) => {
      await queue(page);
      await trash(page, DIAGRAM_TWO);
    },
    added: ['queue'],
    begun: 'window',
  },
  'Queue dragged, the question about deleting A': {
    act: async (page) => {
      const at = await dragOver(page);

      await trash(page, DIAGRAM_TWO);

      return at;
    },
    added: ['queue'],
    begun: 'window',
    isDragged: true,
  },
  'Queue, the export dialog': {
    act: async (page) => {
      await queue(page);
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
    },
    added: ['queue'],
    begun: 'window',
  },
  'Queue, A is renamed, Enter': {
    act: async (page) => {
      await queue(page);
      await enterName(page, DIAGRAM_TWO);
    },
    added: ['queue'],
    begun: '',
    isRenamed: true,
  },
  'the name field of A, "Нов" typed, Queue': {
    act: async (page) => {
      await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
      await queue(page);
    },
    added: ['queue'],
    begun: '',
    isRenamed: true,
  },
  'a second "+", Queue': {
    act: async (page) => {
      await pressPlus(page);
      await queue(page);
    },
    added: ['queue'],
    begun: 'next',
  },
  'the name field of A with no edit, Queue': {
    act: async (page) => {
      await pencil(page, DIAGRAM_TWO);
      await queue(page);
    },
    added: ['queue'],
    into: 'Z',
    begun: '',
  },
  'Queue, the name field of A, Esc': {
    act: async (page) => {
      await queue(page);
      await pencil(page, DIAGRAM_TWO);
      await page.keyboard.press('Escape');
    },
    added: ['queue'],
    into: 'Z',
    begun: '',
  },
};

async function expectAddedToNew(page: Page, added: string[]): Promise<void> {
  await ended(page, DIAGRAM_THREE);
  await expect.poll(() => typesOn(page)).toEqual(added);
  await expect.poll(() => typesIn(page, DIAGRAM_THREE)).toEqual(added);
  expect(await typesIn(page, DIAGRAM_ONE)).toEqual(TWO);
}

async function expectAddedToOpen(page: Page, mine: string[]): Promise<void> {
  await expect.poll(() => typesOn(page)).toEqual(mine);
  await expect.poll(() => typesIn(page, DIAGRAM_ONE), { timeout: 10_000 }).toEqual(mine);
  expect([await openName(page), await typesIn(page, DIAGRAM_THREE)]).toEqual([DIAGRAM_ONE, []]);
}

async function expectBegun(page: Page, begun: string): Promise<void> {
  if (begun === 'window') {
    expect(await focusInDialog(page)).toBe(true);
  } else if (begun === '') {
    await expect(diagramNameField(page)).toHaveCount(0);
  } else {
    await expect(diagramNameField(page)).toBeFocused();
    await expect(diagramNameField(page)).toHaveValue(begun === 'next' ? DIAGRAM_FOUR : 'Нов');
  }
}

for (const [name, row] of Object.entries(DROPS_DURING_CREATION)) {
  test(`${name}: the node is ${row.into === undefined ? 'in X' : 'in Z'}`, async ({ page }) => {
    await start(page);
    await hold(page);

    if (row.isDragged) {
      await plusOpen(page);
    } else {
      await plusEnter(page);
    }

    const at = await row.act(page);

    await waitParked(page);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
    await release(page);
    const list = [DIAGRAM_ONE, row.isRenamed ? 'Нов' : DIAGRAM_TWO, DIAGRAM_THREE];

    await settled(page, list);
    const mine = [...TWO, ...row.added].sort();

    if (row.into === 'Z') {
      await expectAddedToNew(page, row.added);

      return;
    }

    await expectAddedToOpen(page, mine);
    await pause(page, 300);

    await expectBegun(page, row.begun);

    await page.keyboard.press('Escape');
    await expect(anyDialog(page)).toHaveCount(0);
    await expect(diagramNameField(page)).toHaveCount(0);

    if (row.isDragged) {
      await under(page, 'queue', at as Point);
    } else {
      await expectPutMidSheet(page);
    }

    if (row.added.length === 2) {
      await expectNodesApart(page);
    }

    await expectUndone(page, row.added);
    await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    expect((await disk(page)).names).toEqual(list);
  });
}
