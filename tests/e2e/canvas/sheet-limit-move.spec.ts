/// <reference lib="dom" />
// A node and a bend go no farther than the sheet limit (±8000, last place ±7992), by mouse and by keys.
import { expect, test, type Locator } from '@playwright/test';
import { canvasOf, byTestId, pressUndo, bendHandles } from '@tests/e2e/editor/support';
import type { Point } from '@/common/types/canvas/point';
import { pressRedoShortcut } from '@tests/e2e/shared/locators';
import { centreOfLocator } from '@tests/e2e/shared/geometry';
import {
  expectBends,
  expectNode,
  expectUntouched,
  grab,
  moveAndSettle,
  nodeAt,
  nodeElement,
  openSheet,
  panTo,
  pickEdge,
  save,
  selectAll,
  undoOnly,
  type Sheet,
} from './sheet-limit-support';

test.use({ locale: 'en-US' });

const MIDDLE = { x: 400, y: 330 };

async function expectUnder(element: Locator, pointer: Point): Promise<void> {
  await expect
    .poll(async () => {
      const current = await centreOfLocator(element);

      return Math.max(Math.abs(current.x - pointer.x), Math.abs(current.y - pointer.y));
    })
    .toBeLessThanOrEqual(8);
}

function one(x: number, y = 0): Sheet {
  return { nodes: [{ id: 'A', x, y }] };
}

/**
 * A bend at `point`; the second node is farther than the first, so the label in the middle does not cover the handle.
 */
function bent(point: Point): Sheet {
  return {
    nodes: [
      { id: 'A', x: point.x - 480, y: point.y + 180 },
      { id: 'B', x: point.x - 480, y: point.y - 900 },
    ],
    edges: [{ id: 'e1', from: 'A', to: 'B', bends: [point] }],
  };
}

test.describe('the mouse cannot take anything past the limit', () => {
  for (const kind of ['node', 'bend'] as const) {
    for (const [dx, dy, at] of [
      [3000, 0, { x: 7992, y: 0 }],
      [3000, 9000, { x: 7992, y: 7992 }],
      [-17000, -9000, { x: -7992, y: -7992 }],
    ] as [number, number, Point][]) {
      test(`${kind}: by ${dx}, ${dy}`, async ({ page }) => {
        const start = { x: 7800, y: 0 };

        await openSheet(page, kind === 'node' ? one(7800) : bent(start));
        await panTo(page, start, MIDDLE);

        if (kind === 'bend') {
          await pickEdge(page, 'e1');
        }

        const element = kind === 'node' ? nodeElement(page, 'A') : bendHandles(page).first();
        const stands = (spot: Point, label: string) =>
          kind === 'node'
            ? expectNode(page, 'A', { at: spot, label })
            : expectBends(page, [spot], label);

        await stands(start, 'at the start');

        if (kind === 'node') {
          await element.click();
        }

        const point = await grab(page, element);

        await page.mouse.move(point.x + 60, point.y, { steps: 3 });
        await stands({ x: 7860, y: 0 }, 'control: the object follows the pointer');
        // The pointer jumps away so that the sheet does not scroll by itself; the way back is checked there too
        await page.mouse.move(point.x + dx, point.y + dy);
        await stands(at, 'at the limit, the pointer further on');
        await page.mouse.move(point.x + dx * 1.1, point.y + dy * 1.1);
        await stands(at, 'holds while the pointer moves away');

        if (kind === 'bend') {
          await page.mouse.move(point.x - 120, point.y);
          await stands({ x: 7680, y: 0 }, 'came back under the pointer');
        } else {
          // The sheet under a pointer at the edge scrolls: the place under the pointer is counted from the view
          await page.mouse.move(point.x - 120, point.y);
          await expectUnder(element, { x: point.x - 120, y: point.y });
        }

        await page.mouse.move(point.x + dx, point.y + dy);
        await stands(at, 'at the limit again');
        await page.mouse.up();
        await stands(at, 'did not jump after release');
        const saved = await save(page);

        expect(kind === 'node' ? saved.nodes.A : saved.edges.e1!.waypoints[0]).toEqual(at);
        await undoOnly(page);
        await stands(start, 'one undo brought it back');
      });
    }
  }

  test('a node held at the right side of the sheet: the sheet scrolls, the node stays at the limit', async ({
    page,
  }) => {
    await openSheet(page, one(7800));
    const box = (await canvasOf(page).boundingBox())!;

    await panTo(page, { x: 7800, y: 0 }, { x: box.width - 420, y: 330 });
    await nodeElement(page, 'A').click();
    const point = await grab(page, nodeElement(page, 'A'));

    await page.mouse.move(box.x + box.width - 8, point.y, { steps: 6 });
    await expectNode(page, 'A', { at: { x: 7992, y: 0 } });
    // The sheet keeps scrolling although the node already stands: on the screen the node moves left
    const seen = (await centreOfLocator(nodeElement(page, 'A'))).x;

    await expect
      .poll(async () => (await centreOfLocator(nodeElement(page, 'A'))).x, { timeout: 10_000 })
      .toBeLessThan(seen - 100);
    expect(await nodeAt(page, 'A')).toEqual({ x: 7992, y: 0 });
    await page.mouse.up();
    await expectNode(page, 'A', { at: { x: 7992, y: 0 }, label: 'did not jump' });
    await undoOnly(page);
    await expectNode(page, 'A', { at: { x: 7800, y: 0 } });
  });
});

test.describe('keys at the limit', () => {
  for (const [kind, from, key, to, hasStep] of [
    ['node', 7980, 'ArrowRight', 7992, true],
    ['node', 7992, 'ArrowRight', 7992, false],
    ['node', 7968, 'Shift+ArrowRight', 7992, true],
    ['node', -7992, 'ArrowLeft', -7992, false],
    ['node', 8000, 'ArrowRight', 7992, true],
    ['bend', 7980, 'ArrowRight', 7992, true],
    ['bend', 7992, 'Shift+ArrowRight', 7992, false],
    ['bend', -7968, 'Shift+ArrowLeft', -7992, true],
  ] as ['node' | 'bend', number, string, number, boolean][]) {
    test(`${kind} at ${from}, ${key}: ${to}, ${hasStep ? 'one step' : 'no step'}`, async ({
      page,
    }) => {
      const start = { x: from, y: 0 };

      await openSheet(page, kind === 'node' ? one(from) : bent(start));
      await panTo(page, start, MIDDLE);
      const stands = (x: number) =>
        kind === 'node'
          ? expectNode(page, 'A', { at: { x, y: 0 } })
          : expectBends(page, [{ x, y: 0 }]);

      if (kind === 'node') {
        await nodeElement(page, 'A').click();
      } else {
        await pickEdge(page, 'e1');
        await bendHandles(page).first().focus();
      }

      await expectUntouched(page);
      await page.keyboard.press(key);
      await stands(to);

      if (hasStep) {
        await undoOnly(page);
        await stands(from);

        return;
      }

      await expectUntouched(page);
      // Control: the key reaches the object, and the opposite press moves it at once
      const back = Math.sign(from) * -12;

      await page.keyboard.press(back < 0 ? 'ArrowLeft' : 'ArrowRight');
      await stands(from + back);
      await expect(byTestId(page, 'btn-undo')).toBeEnabled();
    });
  }
});

test.describe('a group stops as a whole', () => {
  const group: Sheet = {
    nodes: [
      { id: 'A', x: 7800, y: 0 },
      { id: 'B', x: 7500, y: 120 },
      { id: 'C', x: 7200, y: 240 },
    ],
  };

  for (const how of ['mouse', 'keys'] as const) {
    test(how, async ({ page }) => {
      await openSheet(page, group);
      // By mouse: node A is left of and above the middle, so the pointer target stays clear of the edge scroll bands
      await panTo(page, { x: 7500, y: 120 }, how === 'mouse' ? { x: 200, y: 200 } : MIDDLE);
      await selectAll(page, 'A', 3);
      const y = how === 'mouse' ? 600 : 0;

      if (how === 'mouse') {
        const point = await grab(page, nodeElement(page, 'A'));

        await page.mouse.move(point.x + 24, point.y, { steps: 2 });
        const spot = await centreOfLocator(nodeElement(page, 'A'));

        expect(spot.x - point.x, 'control: the group moved').toBeGreaterThan(10);
        // Far beyond the right limit and 600 down: the sheet scrolls rightwards by itself and stands in height
        await page.mouse.move(point.x + 3000, point.y + 600);
        await expectNode(page, 'A', {
          at: { x: 7992, y },
          label: 'at the limit, the pointer far away',
        });
        // Back onto the sheet, still beyond the limit (240 with 192 to spare): the place is compared once the sheet
        // stands
        await moveAndSettle(page, { x: point.x + 240, y: point.y + y });
        const held = await centreOfLocator(nodeElement(page, 'A'));

        expect(
          Math.abs(held.y - (point.y + y)),
          'the node is level with the pointer',
        ).toBeLessThanOrEqual(8);
      } else {
        for (let i = 0; i < 16 + 10; i++) {
          await page.keyboard.press('ArrowRight');
        }
      }

      await expectNode(page, 'A', { at: { x: 7992, y } });

      if (how === 'mouse') {
        await page.mouse.up();
      }

      await expectNode(page, 'A', { at: { x: 7992, y } });
      await expectNode(page, 'B', { at: { x: 7692, y: y + 120 } });
      await expectNode(page, 'C', { at: { x: 7392, y: y + 240 } });
      await undoOnly(page);

      for (const node of group.nodes) {
        await expectNode(page, node.id, { at: { x: node.x, y: node.y } });
      }
    });
  }
});

test.describe('the group has a node from past the limit', () => {
  const group: Sheet = {
    nodes: [
      { id: 'A', x: 20004, y: 0 },
      { id: 'B', x: 600, y: 0 },
      { id: 'C', x: 900, y: 120 },
    ],
  };

  for (const [how, xOfNodeB, xOfNodeC] of [
    ['ArrowRight', 612, 912],
    ['ArrowLeft', 588, 888],
    ['mouse', 720, 1020],
  ] as [string, number, number][]) {
    test(how, async ({ page }) => {
      await openSheet(page, group);
      await panTo(page, { x: 600, y: 0 }, MIDDLE);
      await selectAll(page, 'B', 3);

      if (how === 'mouse') {
        const point = await grab(page, nodeElement(page, 'B'));

        await page.mouse.move(point.x + 120, point.y, { steps: 5 });
        await expectNode(page, 'B', { at: { x: xOfNodeB, y: 0 }, label: 'B in motion' });
        await expectNode(page, 'A', { at: { x: 7992, y: 0 }, label: 'A in motion' });
        await page.mouse.up();
      } else {
        await page.keyboard.press(how);
      }

      await expectNode(page, 'A', { at: { x: 7992, y: 0 } });
      await expectNode(page, 'B', { at: { x: xOfNodeB, y: 0 } });
      await expectNode(page, 'C', { at: { x: xOfNodeC, y: 120 } });
      await undoOnly(page);
      await expectNode(page, 'A', { at: { x: 20004, y: 0 } });
    });
  }
});

test.describe('other edits do not change the position', () => {
  const pointP = { x: 15000, y: 300 };
  const pointQ = { x: 12000, y: 600 };
  const old: Sheet = {
    nodes: [
      { id: 'A', x: 20000, y: 0 },
      { id: 'B', x: 11400, y: 900 },
      { id: 'C', x: 20000, y: 240 },
    ],
    edges: [{ id: 'e1', from: 'A', to: 'B', bends: [pointP, pointQ] }],
  };
  const pickBent = async (page: Parameters<typeof panTo>[0]) => {
    await panTo(page, pointP, MIDDLE);
    await pickEdge(page, 'e1');
    await expect(bendHandles(page)).toHaveCount(2);
  };

  test('node name, description and type', async ({ page }) => {
    await openSheet(page, old);
    await panTo(page, { x: 20000, y: 0 }, MIDDLE);
    await nodeElement(page, 'A').click();
    await byTestId(page, 'inspector-name').fill('Renamed');
    await byTestId(page, 'inspector-description').fill('New text');
    await byTestId(page, 'inspector-type').click();
    await page.getByRole('option', { name: 'Database', exact: true }).click();
    await expect(page.locator('[data-testid=canvas-node][data-node-id=A]')).toHaveAttribute(
      'data-node-type',
      'database',
    );
    await expect(nodeElement(page, 'A')).toContainText('Renamed');
    const saved = await save(page);

    expect(saved.nodes.A).toEqual({ x: 20000, y: 0 });
    expect(saved.edges.e1!.waypoints).toEqual([pointP, pointQ]);
  });

  test('edge reversal', async ({ page }) => {
    await openSheet(page, old);
    await pickBent(page);
    await byTestId(page, 'inspector-reverse').click();
    // Turning waits for the contracts code to load: until then there is no edit and save() would read the former file
    await expectBends(page, [pointQ, pointP], 'reversed on the sheet');
    const saved = await save(page);

    expect(saved.nodes.A).toEqual({ x: 20000, y: 0 });
    expect(saved.edges.e1!.waypoints, 'the order is reversed, the positions are unchanged').toEqual(
      [pointQ, pointP],
    );
  });

  test('deleting a neighbour node', async ({ page }) => {
    await openSheet(page, old);
    await panTo(page, { x: 20000, y: 0 }, MIDDLE);
    await nodeElement(page, 'C').click();
    await page.keyboard.press('Delete');
    await expect(nodeElement(page, 'C')).toHaveCount(0);
    const saved = await save(page);

    expect(saved.nodes.A).toEqual({ x: 20000, y: 0 });
    expect(saved.edges.e1!.waypoints).toEqual([pointP, pointQ]);
  });

  test('deleting one bend', async ({ page }) => {
    await openSheet(page, old);
    await pickBent(page);
    await bendHandles(page).first().focus();
    await page.keyboard.press('Delete');
    await expectBends(page, [pointQ]);
    const saved = await save(page);

    expect(saved.nodes.A).toEqual({ x: 20000, y: 0 });
    expect(saved.edges.e1!.waypoints).toEqual([pointQ]);
  });

  test('moving another node, "Undo" and "Redo"; after writing and opening everything is in place', async ({
    page,
  }) => {
    await openSheet(page, { ...old, nodes: [...old.nodes, { id: 'D', x: 19700, y: 0 }] });
    await panTo(page, { x: 19900, y: 0 }, MIDDLE);
    await nodeElement(page, 'D').click();
    await page.keyboard.press('ArrowDown');
    await expectNode(page, 'D', {
      at: { x: 7992, y: 12 },
      label: 'control: the moved node stopped at the limit',
    });
    await expectNode(page, 'A', { at: { x: 20000, y: 0 } });
    await pressUndo(page);
    await expectNode(page, 'D', { at: { x: 19700, y: 0 } });
    await pressRedoShortcut(page);
    await expectNode(page, 'D', { at: { x: 7992, y: 12 } });
    const saved = await save(page);

    expect(saved.nodes.A).toEqual({ x: 20000, y: 0 });
    expect(saved.edges.e1!.waypoints).toEqual([pointP, pointQ]);
    await page.reload();
    await byTestId(page, 'project-row').click();
    await byTestId(page, 'schema-item').click();
    await expectNode(page, 'A', { at: { x: 20000, y: 0 }, label: 'after opening' });
    await expectNode(page, 'C', { at: { x: 20000, y: 240 }, label: 'after opening' });
    await expectUntouched(page);
  });
});

test.describe('the first move of a node from past the limit', () => {
  for (const [how, y] of [
    ['ArrowLeft', 120],
    ['ArrowDown', 132],
    ['mouse by 120', 120],
    ['mouse by 120 and back', 120],
  ] as [string, number][]) {
    test(how, async ({ page }) => {
      await openSheet(page, one(20004, 120));
      await panTo(page, { x: 20004, y: 120 }, MIDDLE);
      await nodeElement(page, 'A').click();
      await expectUntouched(page);

      if (how.startsWith('Arrow')) {
        await page.keyboard.press(how);
      } else {
        const point = await grab(page, nodeElement(page, 'A'));

        await page.mouse.move(point.x + 120, point.y, { steps: 5 });
        await expectNode(page, 'A', { at: { x: 7992, y }, label: 'in motion' });

        if (how.endsWith('back')) {
          await page.mouse.move(point.x, point.y, { steps: 5 });
        }

        await page.mouse.up();
      }

      await expectNode(page, 'A', { at: { x: 7992, y } });
      await undoOnly(page);
      await expectNode(page, 'A', { at: { x: 20004, y: 120 } });
    });
  }
});

test.describe("one of an edge's two bends is moved", () => {
  const pointQ = { x: 12000, y: 600 };

  for (const [how, at] of [
    ['ArrowDown', { x: 7992, y: 312 }],
    ['mouse by 120', { x: 7992, y: 420 }],
  ] as [string, Point][]) {
    test(how, async ({ page }) => {
      await openSheet(page, {
        nodes: [
          { id: 'A', x: 15600, y: 0 },
          { id: 'B', x: 11400, y: 900 },
        ],
        edges: [{ id: 'e1', from: 'A', to: 'B', bends: [{ x: 15000, y: 300 }, pointQ] }],
      });
      await panTo(page, { x: 15000, y: 300 }, MIDDLE);
      await pickEdge(page, 'e1');
      await expectBends(page, [{ x: 15000, y: 300 }, pointQ]);
      const handle = bendHandles(page).first();

      if (how === 'ArrowDown') {
        await handle.focus();
        await page.keyboard.press('ArrowDown');
      } else {
        const point = await grab(page, handle);

        await page.mouse.move(point.x, point.y + 120, { steps: 5 });
        await expectBends(page, [at, pointQ], 'in motion');
        await page.mouse.up();
      }

      await expectBends(page, [at, pointQ]);
      expect((await save(page)).edges.e1!.waypoints).toEqual([at, pointQ]);
      await undoOnly(page);
      await expectBends(page, [{ x: 15000, y: 300 }, pointQ]);
    });
  }
});

test('an old schema is brought back inside the limit in one move: distances are unchanged', async ({
  page,
}) => {
  await openSheet(page, {
    nodes: [
      { id: 'A', x: 9000, y: 0 },
      { id: 'B', x: 8400, y: 0 },
      { id: 'C', x: 600, y: 120 },
    ],
  });

  // 1200 sheet points fit on the screen with no scrolling at the edge: the zoom is below a half
  for (let i = 0; i < 4; i++) {
    await byTestId(page, 'zoom-out').click();
  }

  await expect(byTestId(page, 'zoom-level')).toHaveText('48%');
  const box = (await canvasOf(page).boundingBox())!;

  await panTo(page, { x: 9000, y: 0 }, { x: box.width - 200, y: 330 });
  await selectAll(page, 'A', 3);
  const point = await grab(page, nodeElement(page, 'A'));
  let x = point.x - 24;

  await page.mouse.move(x, point.y);
  await expectNode(page, 'A', {
    at: { x: 7992, y: 0 },
    label: 'still past the limit: at the limit',
  });
  await expectNode(page, 'B', {
    at: { x: 7992, y: 0 },
    label: 'still past the limit: at the limit',
  });

  // Dragged until `C` stands at -600: `C` is inside the limit and follows the pointer exactly
  await expect(async () => {
    x += (-600 - (await nodeAt(page, 'C')).x) * 0.48;
    await page.mouse.move(x, point.y);
    expect(await nodeAt(page, 'C')).toEqual({ x: -600, y: 120 });
  }).toPass();

  await page.mouse.up();
  await expectNode(page, 'A', { at: { x: 7800, y: 0 } });
  await expectNode(page, 'B', { at: { x: 7200, y: 0 } });
  await expectNode(page, 'C', { at: { x: -600, y: 120 } });
  await undoOnly(page);
  await expectNode(page, 'A', { at: { x: 9000, y: 0 } });
  await expectNode(page, 'B', { at: { x: 8400, y: 0 } });
  await expectNode(page, 'C', { at: { x: 600, y: 120 } });
});
