/// <reference lib="dom" />
// A series of arrows on a bend handle is one history step. A repeated `keyboard.down` in Chromium gives `repeat: true`.
// The page clock is frozen so that a slow machine does not break the series (a 1 s window).
import { expect, test, type Page } from '@playwright/test';
import { expectState, failNextWrite, setAutosave, setDelay } from '@tests/e2e/save/support';
import {
  canvasOf,
  edges,
  nodeByName,
  openEmptySheet,
  replaceEmptySheet,
  selectEdgeVia,
  selectNode,
  setName,
  bendHandles,
  byTestId,
  pressUndo,
  redoButton,
  undoButton,
} from './support';
import { pressRedo } from './waypoints-support';

test.use({ locale: 'en-US' });

const SCHEMA = JSON.stringify({
  formatVersion: 1,
  id: 'sch_placeholder',
  kind: 'architecture',
  name: 'Overview',
  nodes: [
    { id: 'a', type: 'service', name: 'Alpha' },
    { id: 'b', type: 'service', name: 'Bravo' },
  ],
  edges: [{ id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
  layout: {
    nodes: { a: { x: 0, y: 0 }, b: { x: 480, y: 240 } },
    edges: {
      e: {
        waypoints: [
          { x: 192, y: 72 },
          { x: 216, y: 72 },
        ],
      },
    },
  },
});

function at(x: number) {
  return `translate(${x} 72)`;
}

function expectBend(page: Page, index: number, x: number) {
  return expect(bendHandles(page).nth(index)).toHaveAttribute('transform', at(x));
}

async function hold(page: Page, key: string, repeats: number): Promise<void> {
  for (let i = 0; i <= repeats; i++) {
    await page.keyboard.down(key);
  }

  await page.keyboard.up(key);
}

async function open(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-12-25T12:00:00Z'));
  await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
  await replaceEmptySheet(page, SCHEMA);
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'canvas-node')).toHaveCount(2);
  await setAutosave(page, { isOn: false });
}

async function tabToHandle(page: Page, from = 'Alpha', to = 'Bravo'): Promise<void> {
  await selectEdgeVia(page, nodeByName(page, from), to);
  await expect(bendHandles(page)).toHaveCount(2);
  await edges(page).first().focus();
  await page.keyboard.press('Tab');
  await expect(bendHandles(page).nth(0)).toBeFocused();
}

async function watchArrowRepeats(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: boolean[] = [];

    Object.assign(window, { seenRepeats: seen });
    window.addEventListener(
      'keydown',
      (event) => event.key === 'ArrowRight' && seen.push(event.repeat),
      true,
    );
  });
}

/** Collects everything the live regions show from now on. */
async function watchAnnouncements(page: Page): Promise<void> {
  await page.evaluate(() => {
    const said: string[] = [];

    Object.assign(window, { said });
    const live = '[aria-live], [role=status], [role=alert], [role=log]';

    new MutationObserver((records) => {
      for (const record of records) {
        const node = record.target.nodeType === 1 ? record.target : record.target.parentNode;
        const region = (node as Element | null)?.closest(live);
        const text = region?.textContent?.trim();

        if (text) {
          said.push(text);
        }
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
}

function announced(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { said: string[] }).said);
}

/** The sheet announces nothing about an undone bend; a control region proves the watcher hears. */
async function expectSilentUndo(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))),
  );
  const said = await announced(page);

  expect(said, `объявлено: ${JSON.stringify(said)}`).toEqual([]);
  await page.evaluate(() => {
    const region = document.createElement('div');

    region.setAttribute('role', 'status');
    document.body.append(region);
    region.append('control');
  });
  await expect.poll(() => announced(page)).toEqual(['control']);
  await page.evaluate(() => document.querySelector('body > [role=status]:last-child')!.remove());
}

test('SSD-195 S-1: удержанная стрелка отменяется одним нажатием', async ({ page }) => {
  await open(page);
  await selectNode(page, nodeByName(page, 'Alpha'));
  await setName(page, 'Renamed');
  await expect(nodeByName(page, 'Renamed')).toHaveCount(1);
  await tabToHandle(page, 'Renamed');
  await watchArrowRepeats(page);

  await hold(page, 'ArrowRight', 9);
  await expectBend(page, 0, 312);
  expect(
    await page.evaluate(() => (window as unknown as { seenRepeats: boolean[] }).seenRepeats),
  ).toEqual([false, ...Array<boolean>(9).fill(true)]);

  await watchAnnouncements(page);
  await pressUndo(page);
  await expectBend(page, 0, 192);
  await expect(nodeByName(page, 'Renamed')).toHaveCount(1);
  await expect(redoButton(page)).toBeEnabled();
  await expectSilentUndo(page);

  await pressRedo(page);
  await expectBend(page, 0, 312);
  await expect(redoButton(page)).toBeDisabled();
  await pressUndo(page);
  await pressUndo(page);
  await expectBend(page, 0, 192);
  await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
  await expect(nodeByName(page, 'Renamed')).toHaveCount(0);
  await expect(undoButton(page)).toBeDisabled();
});

test('SSD-195 S-4: сохранение между двумя удержаниями и Tab на другую ручку начинают новый шаг', async ({
  page,
}) => {
  await open(page);
  await tabToHandle(page);
  await hold(page, 'ArrowRight', 2);
  await expectBend(page, 0, 228);
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saved');
  await expect(bendHandles(page).nth(0)).toBeFocused();
  await hold(page, 'ArrowRight', 2);
  await expectBend(page, 0, 264);
  await pressUndo(page);
  await expectBend(page, 0, 228);
  await expectState(page, 'saved');
  await pressUndo(page);
  await expectBend(page, 0, 192);
  await expect(undoButton(page)).toBeDisabled();

  await hold(page, 'ArrowRight', 1);
  await page.keyboard.press('Tab');
  await expect(bendHandles(page).nth(1)).toBeFocused();
  await hold(page, 'ArrowRight', 1);
  await page.keyboard.press('Shift+Tab');
  await expect(bendHandles(page).nth(0)).toBeFocused();
  await hold(page, 'ArrowRight', 1);
  await expectBend(page, 0, 240);
  await expectBend(page, 1, 240);
  await pressUndo(page);
  await expectBend(page, 0, 216);
  await expectBend(page, 1, 240);
  await pressUndo(page);
  await expectBend(page, 0, 216);
  await expectBend(page, 1, 216);
  await pressUndo(page);
  await expectBend(page, 0, 192);
  await expect(undoButton(page)).toBeDisabled();
});

test('SSD-195 с SSD-837: лист стал занят посреди удержания, нажатия занятости шагов не добавляют', async ({
  page,
}) => {
  await open(page);
  await tabToHandle(page);
  await hold(page, 'ArrowRight', 2);
  await expectBend(page, 0, 228);
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saved');
  await hold(page, 'ArrowRight', 1);
  await expectBend(page, 0, 252);
  await setDelay(page, 700);
  await failNextWrite(page);
  const row = byTestId(page, 'schema-item').first();

  await row.hover();
  await row.getByRole('button', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill('Other');
  await page.keyboard.press('Enter');
  const busy = page.locator('[inert] [data-testid=canvas]');

  await expect(busy).toHaveCount(1);
  await hold(page, 'ArrowRight', 4);
  await expect(busy).toHaveCount(1);
  await expect(busy).toHaveCount(0, { timeout: 40_000 });
  await setDelay(page, 0);
  await expect(canvasOf(page)).toBeVisible();
  const field = page.getByRole('textbox', { name: 'Diagram name' });

  const isFieldOpen = (await field.count()) > 0;

  if (isFieldOpen) {
    await field.press('Escape');
  }

  await expectBend(page, 0, 252);
  await pressUndo(page);
  await expectBend(page, 0, 228);
  await pressUndo(page);
  await expectBend(page, 0, 192);
  await expect(undoButton(page)).toBeDisabled();
});
