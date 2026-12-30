// While the sheet is shown as unavailable no key may change the document or add a history step. The area is checked to
// be `inert` before and after each key, so a press that misses the busy time fails the test instead of passing
// silently.
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  enterContracts,
  openWorld,
  selectEdge,
  type World,
} from '@tests/e2e/contracts/support/world';
import {
  createSchema,
  expectState,
  failNextWrite,
  schemaItem,
  setAutosave,
  setDelay,
} from '@tests/e2e/save/support';
import { alertOf } from '@tests/e2e/shared/locators';
import { canvasOf, edges, nodeByName, nodes, byTestId } from './support';

test.use({ locale: 'en-US' });

/** Delay of one storage operation: a write takes several of them, so the sheet stays busy for over a second. */
const DELAY = 700;
const LONG = 40_000;
const FIRST = 'Diagram 1';

const WORLD: World = {
  nodes: [
    { id: 'a', type: 'service', name: 'Alpha', x: 60, y: 80 },
    { id: 'b', type: 'service', name: 'Bravo', x: 400, y: 80 },
    { id: 'c', type: 'service', name: 'Charlie', x: 60, y: 320 },
  ],
  edges: [{ id: 'e', type: 'http', from: 'a', to: 'b' }],
  contracts: { e: [{ id: 'c1', form: 'http', method: 'GET', path: '/x' }] },
};

type What = 'node' | 'edge' | 'box';

function inertSheet(page: Page) {
  return page.locator('[inert] [data-testid=canvas]');
}

function expectBusy(page: Page) {
  return expect(inertSheet(page)).toHaveCount(1);
}

async function expectIdle(page: Page): Promise<void> {
  await expect(inertSheet(page)).toHaveCount(0, { timeout: LONG });
  await expect(canvasOf(page)).toBeVisible();
}

/** A press that falls wholly on the busy sheet. */
async function pressBusy(page: Page, key: string): Promise<void> {
  await expectBusy(page);
  await page.keyboard.press(key);
  await expectBusy(page);
}

function selectedItems(page: Page) {
  return page.locator(
    '[data-testid=canvas-node][data-selected=true], [data-testid=canvas-edge][data-selected=true]',
  );
}

/** What the sheet and the top bar show: places of the nodes, number of links, whether undo and redo are possible. */
async function sheetState(page: Page) {
  return {
    places: await page
      .locator('.react-flow__node')
      .evaluateAll((all) =>
        all
          .map(
            (element) =>
              `${element.getAttribute('data-id')} ${(element as HTMLElement).style.transform}`,
          )
          .sort(),
      ),
    edges: await edges(page).count(),
    undo: await byTestId(page, 'btn-undo').isEnabled(),
    redo: await byTestId(page, 'btn-redo').isEnabled(),
    selected: await selectedItems(page).count(),
  };
}

async function select(page: Page, what: What): Promise<void> {
  if (what === 'edge') {
    return selectEdge(page, 'Alpha', 'Bravo');
  }

  if (what === 'node') {
    await nodeByName(page, 'Alpha').click();
    await expect(selectedItems(page)).toHaveCount(1);

    return;
  }

  const sheet = (await canvasOf(page).boundingBox())!;

  await page.keyboard.down('Shift');
  await page.mouse.move(sheet.x + 5, sheet.y + 5);
  await page.mouse.down();
  await page.mouse.move(sheet.x + sheet.width - 5, sheet.y + sheet.height - 5, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(byTestId(page, 'canvas-node').and(page.locator('[data-selected=true]'))).toHaveCount(
    3,
  );
}

async function typeNewName(page: Page): Promise<void> {
  const row = byTestId(page, 'schema-item').first();

  await row.hover();
  await row.getByRole('button', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill('Renamed');
}

async function rename(page: Page): Promise<void> {
  await typeNewName(page);
  await page.keyboard.press('Enter');
}

async function removeSchema(page: Page, name: string): Promise<void> {
  await schemaItem(page, name).hover();
  await schemaItem(page, name).getByRole('button', { name: 'Delete diagram' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
}

async function startRename(page: Page): Promise<void> {
  await setDelay(page, DELAY);
  await rename(page);
  await expectBusy(page);
}

async function endBusy(page: Page): Promise<void> {
  await expectIdle(page);
  await setDelay(page, 0);
}

async function openSchema(page: Page, name: string): Promise<void> {
  await schemaItem(page, name).click();
  await expect(schemaItem(page, name)).toHaveAttribute('data-active', 'true');
  await expect(byTestId(page, 'title-block')).toBeVisible();
}

/** Node names and link ids of the diagram file that holds Charlie, a node no scenario selects. */
async function schemaFile(page: Page): Promise<{ nodes: string[]; edges: string[] }[]> {
  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };

    return snap.nodes
      .filter((node) => node.data !== undefined && node.path.endsWith('.json'))
      .map((node) => JSON.parse(atob(node.data!)) as Record<string, unknown>)
      .filter((parsed) => Array.isArray(parsed.nodes) && Array.isArray(parsed.edges))
      .map((parsed) => ({
        nodes: (parsed.nodes as { name: string }[]).map((node) => node.name),
        edges: (parsed.edges as { id: string }[]).map((edge) => edge.id),
      }))
      .filter((parsed) => parsed.nodes.includes('Charlie'));
  });
}

interface Row {
  title: string;
  what: What;
  key: string;
  hasSecond?: boolean;
  isDirty?: boolean;
  act(page: Page): Promise<void>;
  /** Waits for the operation to end and comes back to the sheet of the first diagram. */
  back(page: Page): Promise<void>;
}

const stays = expectIdle;

function returnsTo(name: string) {
  return async (page: Page) => {
    await endBusy(page);
    await openSchema(page, name);
  };
}

const ROWS: Row[] = [
  { title: 'a new schema name, Enter', what: 'node', key: 'Backspace', act: rename, back: stays },
  { title: 'a new schema name, Enter', what: 'edge', key: 'Delete', act: rename, back: stays },
  {
    title: 'a new schema name, click on node A',
    what: 'node',
    key: 'Delete',
    act: async (page) => {
      await typeNewName(page);
      await nodeByName(page, 'Alpha').click();
    },
    back: stays,
  },
  {
    title: 'another schema deleted',
    what: 'edge',
    key: 'Backspace',
    hasSecond: true,
    act: (page) => removeSchema(page, 'Second'),
    back: stays,
  },
  {
    title: 'a schema created, back to the first',
    what: 'node',
    key: 'Delete',
    act: async (page) => {
      await byTestId(page, 'create-schema').click();
      await page.getByRole('textbox', { name: 'Diagram name' }).fill('Third');
      await page.keyboard.press('Enter');
    },
    back: returnsTo(FIRST),
  },
  {
    title: 'another schema opened, back to the first',
    what: 'node',
    key: 'Delete',
    hasSecond: true,
    act: (page) => schemaItem(page, 'Second').click(),
    back: returnsTo(FIRST),
  },
  {
    title: 'left for the projects with autosave, the project reopened',
    what: 'edge',
    key: 'Delete',
    isDirty: true,
    act: (page) => page.getByRole('button', { name: /Back to projects/ }).click(),
    back: async (page) => {
      await expect(byTestId(page, 'project-row')).toHaveCount(1, { timeout: LONG });
      await setDelay(page, 0);
      await byTestId(page, 'project-row').click();
      await expect(byTestId(page, 'title-block')).toBeVisible();
    },
  },
  {
    title: 'a new schema name, a click on another schema before the write ends, back',
    what: 'node',
    key: 'Delete',
    hasSecond: true,
    act: async (page) => {
      await rename(page);
      await expectBusy(page);
      await schemaItem(page, 'Second').click();
    },
    back: async (page) => {
      await expect(schemaItem(page, 'Second')).toHaveAttribute('data-active', 'true', {
        timeout: LONG,
      });
      await returnsTo('Renamed')(page);
    },
  },
];

test.describe('Delete and Backspace delete nothing on a busy sheet', () => {
  for (const [i, row] of ROWS.entries()) {
    test(`row ${i + 1}: ${row.title}; ${row.what}, ${row.key}`, async ({ page }) => {
      await openWorld(page, WORLD);
      await setAutosave(page, { isOn: true });

      if (row.hasSecond) {
        await createSchema(page, 'Second');
        await openSchema(page, FIRST);
        await expect(nodes(page)).toHaveCount(3);
      }

      if (row.isDirty) {
        await nodeByName(page, 'Charlie').click();
        await setDelay(page, DELAY);
        await page.keyboard.press('ArrowRight');
      }

      await select(page, row.what);
      await setDelay(page, DELAY);
      await row.act(page);
      await pressBusy(page, row.key);
      await row.back(page);
      await setDelay(page, 0);
      await expect(nodes(page)).toHaveCount(3);
      await expect(edges(page)).toHaveCount(1);
      // An explicit save: a deletion that reached the document would reach the file too
      await page.keyboard.press('ControlOrMeta+s');
      await expectState(page, 'saved');
      expect(await schemaFile(page)).toEqual([
        { nodes: ['Alpha', 'Bravo', 'Charlie'], edges: ['e'] },
      ]);
    });
  }
});

test.describe('the operation failed, the sheet came back', () => {
  for (const op of ['deletion', 'rename'] as const) {
    test(`${op} of the open schema with a refused write`, async ({ page }) => {
      await openWorld(page, WORLD);
      await select(page, 'node');
      const before = await sheetState(page);

      await setDelay(page, DELAY);
      await failNextWrite(page);
      await (op === 'deletion' ? removeSchema(page, FIRST) : rename(page));
      await pressBusy(page, 'Delete');
      await endBusy(page);
      await expect(alertOf(page).first()).toBeVisible();
      expect(await sheetState(page)).toEqual(before);
      // After a refusal the name field stays open and focused: Esc closes it and leaves the sheet selection alone
      const field = page.getByRole('textbox', { name: 'Diagram name' });

      await expect(field).toHaveCount(op === 'rename' ? 1 : 0);

      if (op === 'rename') {
        await field.press('Escape');
      }

      await page.keyboard.press('Delete');
      await expect(nodes(page)).toHaveCount(2);
      await byTestId(page, 'btn-undo').click();
      await expect(nodes(page)).toHaveCount(3);
      await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    });
  }
});

test.describe('after the busy time one press deletes the selection in one step', () => {
  for (const [what, key, left] of [
    ['node', 'Delete', 2],
    ['edge', 'Backspace', 3],
    ['box', 'Delete', 0],
  ] as const) {
    test(`${what}, ${key}`, async ({ page }) => {
      await openWorld(page, WORLD);
      await select(page, what);
      const before = await sheetState(page);

      await startRename(page);
      await pressBusy(page, 'Delete');
      await endBusy(page);
      expect(await sheetState(page)).toEqual(before);
      await page.keyboard.press(key);
      await expect(nodes(page)).toHaveCount(left);
      await expect(edges(page)).toHaveCount(0);
      await byTestId(page, 'btn-undo').click();
      await expect(nodes(page)).toHaveCount(3);
      await expect(edges(page)).toHaveCount(1);
      await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    });
  }
});

test('the key is held longer than the sheet is busy', async ({ page }) => {
  await openWorld(page, WORLD);
  await select(page, 'node');
  const before = await sheetState(page);

  await startRename(page);
  await page.keyboard.down('Delete');
  await expectBusy(page);
  await page.keyboard.down('Delete');
  await endBusy(page);

  for (let i = 0; i < 5; i++) {
    await page.keyboard.down('Delete');
  }

  expect(await sheetState(page)).toEqual(before);
  await page.keyboard.up('Delete');
  expect(await sheetState(page)).toEqual(before);
  await page.keyboard.press('Delete');
  await expect(nodes(page)).toHaveCount(2);
  await byTestId(page, 'btn-undo').click();
  await expect(nodes(page)).toHaveCount(3);
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();
});

test('the key is pressed before the busy time and released during it', async ({ page }) => {
  await openWorld(page, WORLD);
  await select(page, 'node');
  await page.keyboard.down('Delete');
  await expect(nodes(page)).toHaveCount(2);
  await startRename(page);
  await page.keyboard.up('Delete');
  await expectBusy(page);
  await endBusy(page);
  await nodeByName(page, 'Bravo').click();
  await page.keyboard.press('Delete');
  await expect(nodes(page)).toHaveCount(1);
  await expect(nodeByName(page, 'Charlie')).toHaveCount(1);
});

test.describe('shortcuts and the history button on a busy sheet', () => {
  for (const what of [
    'Control+z',
    'Control+Shift+z',
    'Control+y',
    'Control+a',
    'Enter on "Undo"',
  ]) {
    test(what, async ({ page }) => {
      await openWorld(page, WORLD);

      for (const name of ['Charlie', 'Bravo']) {
        await nodeByName(page, name).click();
        await page.keyboard.press('ArrowRight');
      }

      await byTestId(page, 'btn-undo').click();
      await nodeByName(page, 'Alpha').click();
      const before = await sheetState(page);

      expect(before).toMatchObject({ undo: true, redo: true, selected: 1 });
      const isOnButton = what.startsWith('Enter');
      const go = async () => {
        if (isOnButton) {
          await byTestId(page, 'btn-undo').focus();
        }

        await page.keyboard.press(isOnButton ? 'Enter' : what);
      };

      await startRename(page);
      await go();
      await expectBusy(page);
      expect(await sheetState(page)).toEqual(before);
      await endBusy(page);
      expect(await sheetState(page)).toEqual(before);
      // Control: the same action on an available sheet is visible
      await go();
      await expect.poll(() => sheetState(page)).not.toEqual(before);
    });
  }
});

test.describe('keys that React Flow listens to on the node itself', () => {
  for (const what of ['node', 'box'] as const) {
    test(`a click on the ${what === 'node' ? 'node' : 'frame'} started a write`, async ({
      page,
    }) => {
      await openWorld(page, WORLD);
      await select(page, what);
      const before = await sheetState(page);
      const target: Locator =
        what === 'box'
          ? page.locator('.react-flow__nodesselection-rect')
          : nodeByName(page, 'Alpha');
      const box = (await target.boundingBox())!;
      const click = () => page.mouse.click(box.x + 10, box.y + 10);

      await setDelay(page, DELAY);
      await typeNewName(page);
      await click();

      for (const key of ['ArrowRight', 'Shift+ArrowDown', 'Escape']) {
        await pressBusy(page, key);
      }

      expect(await sheetState(page)).toEqual(before);
      await endBusy(page);
      expect(await sheetState(page)).toEqual(before);
      // Control: after a click the arrow moves the node again
      await click();
      await page.keyboard.press('ArrowRight');
      await expect.poll(async () => (await sheetState(page)).places).not.toEqual(before.places);
    });
  }
});

test.describe('the palette adds no node on a busy screen', () => {
  for (const how of ['Enter', 'Space', 'click', 'drag'] as const) {
    test(how, async ({ page }) => {
      await openWorld(page, WORLD);
      const before = await sheetState(page);
      const item = page.locator('[data-testid=palette-item][data-node-type=queue]');
      const go = async () => {
        if (how === 'click') {
          return item.click();
        }

        if (how === 'drag') {
          const from = (await item.boundingBox())!;
          const sheet = (await canvasOf(page).boundingBox())!;

          await page.mouse.move(from.x + 10, from.y + 10);
          await page.mouse.down();
          await page.mouse.move(sheet.x + 500, sheet.y + 300, { steps: 5 });
          await page.mouse.up();

          return;
        }

        await expect(item).toBeFocused();

        return page.keyboard.press(how);
      };

      await startRename(page);
      await item.focus();
      await go();
      await expectBusy(page);
      expect(await sheetState(page)).toEqual(before);
      await endBusy(page);
      expect(await sheetState(page)).toEqual(before);
      // The same action after the busy time adds exactly one node; focus never left the palette item
      await go();
      await expect(nodes(page)).toHaveCount(4);
      await byTestId(page, 'btn-undo').click();
      await expect(nodes(page)).toHaveCount(3);
      await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    });
  }
});

test('entering the contracts does not give Delete to the hidden sheet', async ({ page }) => {
  await openWorld(page, WORLD);
  await select(page, 'edge');

  // Delete goes out in the same task that hides the sheet: the observer is called right after the markup changes
  await page.evaluate(() => {
    const sheet = document.querySelector('[data-testid=canvas]')!;

    new MutationObserver((_, observer) => {
      if (sheet.closest('[hidden]') === null) {
        return;
      }

      observer.disconnect();
      document.documentElement.dataset.sent = String(sheet.isConnected);
      // The press only: a release in the same task is taken by React Flow as "not pressed", which makes the check empty
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', bubbles: true }),
      );
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  });

  await enterContracts(page);
  await expect(page.locator('html')).toHaveAttribute('data-sent', 'true');
  await expect(canvasOf(page)).toHaveCount(0);
  await expect(byTestId(page, 'contract-row')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
  await expect(edges(page)).toHaveCount(1);
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();
  // The sheet is available again: the same key removes the selected link
  await page.keyboard.press('Delete');
  await expect(edges(page)).toHaveCount(0);
  await expect(nodes(page)).toHaveCount(3);
});

test('the delete button in the inspector on a busy screen', async ({ page }) => {
  await openWorld(page, WORLD);
  await select(page, 'node');
  const before = await sheetState(page);
  const remove = byTestId(page, 'inspector').getByRole('button', { name: /^Delete/ });

  await startRename(page);
  await remove.focus();
  await expect(remove).not.toBeFocused();
  await pressBusy(page, 'Enter');
  await pressBusy(page, 'Space');
  await endBusy(page);
  expect(await sheetState(page)).toEqual(before);
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(nodes(page)).toHaveCount(2);
});
