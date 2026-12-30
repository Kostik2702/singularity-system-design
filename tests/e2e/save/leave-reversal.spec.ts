/// <reference lib="dom" />
// Leaving for another diagram while «Reverse» waits for the contracts to be read: the sheet and the panel are inert and
// the last of two leavings wins. Session and screen level: tests/editor/reverse-edge/leave-*.test.tsx.
import { expect, test, type Page } from '@playwright/test';
import { AUTH_WORLD, fileText, openWorld, selectEdge } from '@tests/e2e/contracts/support/world';
import { diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import { reverseButton } from '@tests/e2e/editor/support';
import {
  createSchema,
  expectState,
  nodeByName,
  schemaItem,
  selectNode,
  setAutosave,
  setDelay,
  setName,
  byTestId,
} from './support';

test.use({ locale: 'en-US' });

const ALPHA = 'Diagram 1';

function inspector(page: Page) {
  return byTestId(page, 'inspector');
}

function getEdge(page: Page) {
  return page.locator('[data-testid=canvas-edge][data-edge-id="e_web_auth"]');
}

const FORWARD = 'Edge from Web App to Auth Service';

interface Doc {
  updatedAt?: string;
  edges: { id: string; from: { node: string }; to: { node: string } }[];
}

async function docOf(page: Page, path: string) {
  return JSON.parse((await fileText(page, path))!) as Doc;
}

async function middle(page: Page, testId: string) {
  const box = (await byTestId(page, testId).first().boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Alpha has a saved edit to undo, and an edge with contracts is selected on it. */
async function start(page: Page): Promise<string> {
  const { contractsPath } = await openWorld(page, AUTH_WORLD);

  await setAutosave(page, { isOn: true });
  await createSchema(page, 'Beta');
  await createSchema(page, 'Gamma');
  await schemaItem(page, ALPHA).click();
  await expect(schemaItem(page, ALPHA)).toHaveAttribute('data-active', 'true');
  await selectNode(page, nodeByName(page, 'Billing'));
  await setName(page, 'Pay');
  await expectState(page, 'saved');
  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(getEdge(page)).toHaveAttribute('aria-label', FORWARD);

  return contractsPath.replace(/\.contracts\.json$/, '.json');
}

function placesOf(page: Page) {
  return byTestId(page, 'canvas-node').evaluateAll((all) =>
    all.map(
      (element) => `${element.textContent} ${JSON.stringify(element.getBoundingClientRect())}`,
    ),
  );
}

/** Where the node and every control of the right panel are before the wait makes them inert. */
async function spotsOf(page: Page) {
  const node = (await nodeByName(page, 'Pay').boundingBox())!;
  const from = await middle(page, 'inspector-from');
  const reverseSpot = await middle(page, 'inspector-reverse');
  const buttons = await inspector(page)
    .locator('button, input, textarea, [role=combobox]')
    .evaluateAll((all) =>
      all.map((element) => {
        const rect = element.getBoundingClientRect();

        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      }),
    );

  return { node, from, reverse: reverseSpot, buttons };
}

async function strikeSheetAndPanel(page: Page, spots: Awaited<ReturnType<typeof spotsOf>>) {
  for (const key of ['Delete', 'Backspace', 'ArrowRight', 'ArrowDown', 'Shift+ArrowRight']) {
    await page.keyboard.press(key);
  }

  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await page.mouse.move(spots.node.x + 20, spots.node.y + 20);
  await page.mouse.down();
  await page.mouse.move(spots.node.x + 140, spots.node.y + 120, { steps: 5 });
  await page.mouse.up();

  for (const spot of [spots.from, spots.reverse, ...spots.buttons]) {
    await page.mouse.click(spot.x, spot.y);
  }

  await page.keyboard.type('xyz');
}

interface Untouched {
  sheet: string[];
  before: Doc;
  schemaPath: string;
}

async function expectUntouched(page: Page, { sheet, before, schemaPath }: Untouched) {
  expect(await placesOf(page)).toEqual(sheet);
  await expect(getEdge(page)).toHaveAttribute('aria-label', FORWARD);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(alertOf(page)).toHaveCount(0);
  expect(await docOf(page, schemaPath)).toEqual(before);
  // All of the above was checked while the read was still going
  await expect(reverseButton(page)).toHaveAttribute('aria-busy', 'true');
  await expect(schemaItem(page, ALPHA)).toHaveAttribute('data-active', 'true');
}

function reversed(doc: Doc) {
  return doc.edges.map((edge) =>
    edge.id === 'e_web_auth' ? { ...edge, from: edge.to, to: edge.from } : edge,
  );
}

async function expectLeftWithReversal(
  page: Page,
  { before, schemaPath }: Omit<Untouched, 'sheet'>,
) {
  await expect(schemaItem(page, 'Gamma')).toHaveAttribute('data-active', 'true', {
    timeout: 20_000,
  });
  await expect(alertOf(page)).toHaveCount(0);
  const after = await docOf(page, schemaPath);

  expect({ ...after, updatedAt: null }).toEqual({
    ...before,
    updatedAt: null,
    edges: reversed(before),
  });
  await page.waitForLoadState('networkidle');
  await expect(schemaItem(page, 'Gamma')).toHaveAttribute('data-active', 'true');
}

test('while leaving waits for the read, keys and mouse change nothing; of two ways to leave the last one wins', async ({
  page,
}) => {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  const schemaPath = await start(page);

  await expect.poll(async () => JSON.stringify(await docOf(page, schemaPath))).toContain('"Pay"');
  await expectState(page, 'saved');
  const before = await docOf(page, schemaPath);
  const sheet = await placesOf(page);
  const spots = await spotsOf(page);

  expect(spots.buttons.length).toBeGreaterThan(4);

  await setDelay(page, 8000);
  await reverseButton(page).click();
  await expect(reverseButton(page)).toHaveAttribute('aria-busy', 'true');
  await schemaItem(page, 'Beta').click();

  await strikeSheetAndPanel(page, spots);
  await schemaItem(page, 'Gamma').click();

  await expectUntouched(page, { sheet, before, schemaPath });
  await setDelay(page, 20); // The read keeps its own delay, the writes after it take this one

  await expectLeftWithReversal(page, { before, schemaPath });
  expect(errors).toEqual([]);
});

test('control: the same clicks on an available right panel take effect', async ({ page }) => {
  await start(page);
  await reverseButton(page).click();
  await expect(getEdge(page)).not.toHaveAttribute('aria-label', FORWARD);
});

async function watchReverse(page: Page): Promise<void> {
  // Every click that reaches the button and every start of the reversal wait
  await reverseButton(page).evaluate((element) => {
    const seen = ((window as unknown as { __seen: string[] }).__seen = []) as string[];

    element.addEventListener('click', () => seen.push('click'), true);
    new MutationObserver(() => seen.push('busy')).observe(element, {
      attributeFilter: ['aria-busy'],
    });
  });
}

for (const { id, how, delay } of [
  { id: 'short press', how: 'a click while creation is still writing', delay: 3000 },
  { id: 'long press', how: 'the mouse button is held longer than creation takes', delay: 0 },
]) {
  test(`${id}: the name is typed, a press from the field onto "⇄ Reverse": ${how}`, async ({
    page,
  }) => {
    const schemaPath = await start(page);
    const before = await docOf(page, schemaPath);

    await watchReverse(page);
    await byTestId(page, 'create-schema').click();
    await expect(diagramNameField(page)).toBeFocused();
    await diagramNameField(page).fill('Delta');
    const spot = await middle(page, 'inspector-reverse');

    // The write is held while the checks after the release run, then the delay is lifted
    await setDelay(page, delay);
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    // A press without movement longer than 1 s opens the new diagram by itself: a twitch of the hand makes the sheet
    // wait for the release, however long the checks take on a slow machine
    await page.mouse.move(spot.x + 1, spot.y);
    // The same press started the creation, but the panel is open: what was begun acts in the former diagram
    expect(
      await reverseButton(page).evaluate((element) => element.closest('[inert]') !== null),
    ).toBe(false);

    if (delay === 0) {
      await expect(schemaItem(page, 'Delta')).toHaveCount(1);
    }

    await expect(schemaItem(page, ALPHA)).toHaveAttribute('data-active', 'true');
    await page.mouse.up();

    if (delay > 0) {
      await setDelay(page, 0);
    }

    await expect(getEdge(page)).not.toHaveAttribute('aria-label', FORWARD, { timeout: 20_000 });
    await expect(schemaItem(page, 'Delta')).toHaveCount(1, { timeout: 20_000 });
    await expect(diagramNameField(page)).toHaveCount(0);

    await expect
      .poll(async () => ({ ...(await docOf(page, schemaPath)), updatedAt: null }), {
        timeout: 20_000,
      })
      .toEqual({ ...before, updatedAt: null, edges: reversed(before) });
    const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen);

    expect(seen.filter((what) => what === 'click')).toEqual(['click']);
    await expect(schemaItem(page, ALPHA)).toHaveAttribute('data-active', 'true');
  });
}
