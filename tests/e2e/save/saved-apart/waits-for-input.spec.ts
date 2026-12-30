/// <reference lib="dom" />
// The dialog waits for typing, a gesture and another dialog to end.
import { expect, test, type Page } from '@playwright/test';
import { blank, edges, nodes } from '@tests/e2e/editor/support';
import {
  clickEdge,
  enterContracts,
  fileText,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';
import type { Point } from '@/common/types/canvas/point';
import { buttonNamed, diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import {
  expectState,
  FIRST_SCHEMA,
  nodeByName,
  schemaItem,
  setDelay,
  byTestId,
} from '@tests/e2e/save/support';
import {
  OTHER,
  apart,
  typeName,
  center,
  entries,
  start,
  takeOut,
  nudge,
  writtenAndQuiet,
  comes,
  keep,
  drag,
} from './apart-steps';

// The notice for a schema removed from outside, with a real mouse, keys and focus; the session-level cases are in
// tests/editor/stale-project/apart/. Expected texts are typed by hand from the agreed mock-up, not read from code.

test.use({ locale: 'en-US' });

interface Row {
  what: string;
  start(page: Page): Promise<unknown>;
  end(page: Page): Promise<unknown>;
}

async function handle(page: Page, name: string, side: string) {
  await nodeByName(page, name).hover();
  const box = (await nodeByName(page, name)
    .locator(`.react-flow__handle-${side}`)
    .first()
    .boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test.describe('the dialog waits for typing, a gesture and another dialog to end', () => {
  const kept: Record<string, unknown> = {};
  const ROWS: Row[] = [
    {
      what: 'drags a node',
      start: async (page) => {
        kept.from = await center(page, 'Inventory');
        await drag(page, kept.from as Point, { x: 72, y: 48 });
      },
      end: async (page) => {
        await page.mouse.up();
        const from = kept.from as { x: number; y: number };
        const now = await center(page, 'Inventory');

        expect(now.x - from.x).toBeGreaterThan(40);
        expect(now.y - from.y).toBeGreaterThan(20);
      },
    },
    {
      what: 'drags a type from the palette',
      start: async (page) => {
        const item = page.locator('[data-testid=palette-item][data-node-type=cache]');

        await item.scrollIntoViewIfNeeded();
        const box = (await item.boundingBox())!;

        await page.mouse.move(box.x + 20, box.y + box.height / 2);
        await page.mouse.down();
        const sheet = (await byTestId(page, 'canvas').boundingBox())!;

        await page.mouse.move(box.x + 60, box.y + 10, { steps: 3 });
        await page.mouse.move(sheet.x + sheet.width / 2, sheet.y + sheet.height - 120, {
          steps: 5,
        });
      },
      end: async (page) => {
        await page.mouse.up();
        await expect(nodes(page)).toHaveCount(7);
      },
    },
    {
      what: 'drags an edge bend',
      start: async (page) => {
        const box = (await byTestId(page, 'canvas-waypoint').first().boundingBox())!;

        kept.bend = await byTestId(page, 'canvas-waypoint').first().getAttribute('transform');
        await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: 24, y: 60 });
      },
      end: async (page) => {
        await page.mouse.up();
        expect(await byTestId(page, 'canvas-waypoint').first().getAttribute('transform')).not.toBe(
          kept.bend,
        );
      },
    },
    {
      what: 'draws a new edge',
      start: async (page) => {
        const from = await handle(page, 'Order Service', 'bottom');

        kept.to = await (async () => {
          const to = await handle(page, 'Inventory', 'top');

          await page.mouse.move(from.x, from.y);

          return to;
        })();

        const to = kept.to as { x: number; y: number };

        await drag(page, from, { x: to.x - from.x, y: to.y - from.y });
      },
      end: async (page) => {
        await page.mouse.up();
        await expect(edges(page)).toHaveCount(QUEUE_WORLD.edges.length + 1);
      },
    },
    {
      what: 'types a node name',
      start: async (page) => typeName(page, ' two'),
      end: async (page) => {
        await blank(page);
        await expect(nodeByName(page, 'Order Service two')).toHaveCount(1);
      },
    },
    {
      what: 'types a node name, Ctrl+S, stays in the field',
      start: async (page) => {
        await typeName(page, ' two');
        await page.keyboard.press('ControlOrMeta+s');
        await page.keyboard.type(' three');
      },
      end: async (page) => {
        for (let i = 0; i < 12; i += 1) {
          await page.keyboard.press('Tab');

          const tag = await page.evaluate(() => document.activeElement?.tagName);

          if (tag === 'BUTTON') {
            break;
          }
        }

        await expect(nodeByName(page, 'Order Service two three')).toHaveCount(1);
      },
    },
    {
      what: 'has opened the name field of another schema',
      start: async (page) => {
        await schemaItem(page, OTHER).getByRole('button', { name: 'Rename' }).click();
        await expect(diagramNameField(page)).toBeFocused();
      },
      end: async (page) => {
        await page.keyboard.press('Escape');
        await expect(schemaItem(page, OTHER)).toHaveCount(1);
      },
    },
    {
      what: 'has opened the export',
      start: async (page) => {
        await byTestId(page, 'btn-export').click();
        await expect(page.getByRole('dialog')).toHaveCount(1);
      },
      end: async (page) => page.keyboard.press('Escape'),
    },
    {
      what: 'has opened the settings',
      start: async (page) => {
        await byTestId(page, 'btn-settings').click();
        await page.getByRole('radio', { name: 'Light', exact: true }).click();
      },
      end: async (page) => {
        await byTestId(page, 'settings-done').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      },
    },
    {
      what: 'has opened the delete question of another schema',
      start: async (page) => {
        await schemaItem(page, OTHER).getByRole('button', { name: 'Delete diagram' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(1);
      },
      end: async (page) => {
        await buttonNamed(page, 'Cancel').click();
        await expect(schemaItem(page, OTHER)).toHaveCount(1);
      },
    },
    {
      what: 'has opened the edge type list',
      start: async (page) => {
        await clickEdge(page, 'e_bau');
        await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
        await byTestId(page, 'inspector-type').click();
        await expect(page.getByRole('option').first()).toBeVisible();
      },
      end: async (page) => {
        await page.getByRole('option', { name: 'Generic' }).click();
        await expect(byTestId(page, 'inspector-type')).toContainText('Generic');
      },
    },
  ];

  for (const row of ROWS) {
    test(`the user ${row.what}`, async ({ page }) => {
      const paths = await start(page);

      if (row.what.includes('bend')) {
        const at = await page
          .locator('[data-testid=canvas-edge][data-edge-id="e_iq"] .react-flow__edge-path')
          .first()
          .evaluate((element) => {
            const filePath = element as unknown as SVGPathElement;
            const matrix = filePath.getScreenCTM()!;
            const point = filePath.getPointAtLength(filePath.getTotalLength() * 0.3);

            return {
              x: point.x * matrix.a + point.y * matrix.c + matrix.e,
              y: point.x * matrix.b + point.y * matrix.d + matrix.f,
            };
          });

        await page.mouse.dblclick(at.x, at.y);
        await expect(byTestId(page, 'canvas-waypoint').first()).toBeVisible();
        await expectState(page, 'saved');
        await takeOut(page, paths);
        // The selected link keeps its handle on the sheet: an arrow key on the handle edits the link alone.
        await byTestId(page, 'canvas-waypoint').first().focus();
        await setDelay(page, 60);
        await page.keyboard.press('ArrowDown');
      } else {
        await takeOut(page, paths);
        await nudge(page, 60);
      }

      await row.start(page);
      await writtenAndQuiet(page, paths);
      await row.end(page);
      await comes(page);
      await keep(page);
      await expectState(page, 'saved', 15_000);
      await expect(alertOf(page)).toHaveCount(0);
      expect((await entries(page, paths)).map((entry) => entry.name).sort()).toEqual(
        [OTHER, FIRST_SCHEMA].sort(),
      );
    });
  }

  test('the user types a message name in "Contracts"', async ({ page }) => {
    const paths = await start(page);

    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
    await buttonNamed(page, 'Edit').click();
    const field = page.getByRole('textbox', { name: 'Message name', exact: true }).first();

    await takeOut(page, paths);
    await field.fill('Order created v2');
    await setDelay(page, 60);
    // Leaving the field hands the edit to the document; the person is back in the field at once.
    await field.press('Tab');
    await field.click();
    await field.press('End');
    await page.keyboard.type(' next');
    await writtenAndQuiet(page, paths);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Order created v2 next');
    await buttonNamed(page, 'Back to list').click();
    await comes(page);
    await expect(apart(page)).not.toContainText('contracts were not restored');
    await keep(page);
    await expect.poll(() => fileText(page, paths.contractsPath)).toContain('Order created v2 next');
  });
});
