/// <reference lib="dom" />
// SSD-195: серия стрелок на ручке излома это один шаг истории. Настоящие повторы клавиши в Chromium:
// повторный `keyboard.down` даёт событие с `repeat: true`. `Date.now` страницы закреплён, чтобы медленная
// машина не разорвала серию (окно 1 с). Связь `e` с изломами A (192, 72) на ручке 1 и B (216, 72) на ручке 2.
import { expect, test, type Locator, type Page } from '@playwright/test';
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
  byTestId,
} from './support';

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

function handles(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint');
}

function at(x: number, y = 72) {
  return `translate(${x} ${y})`;
}

function expectBend(page: Page, index: number, x: number, y = 72) {
  return expect(handles(page).nth(index)).toHaveAttribute('transform', at(x, y));
}

function undo(page: Page) {
  return page.keyboard.press('ControlOrMeta+z');
}

function redo(page: Page) {
  return page.keyboard.press('ControlOrMeta+Shift+z');
}

/** Одно нажатие и `repeats` повторов той же клавиши, потом отпускание. */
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

/** Связь выделена через панель, клавишей Tab фокус поставлен на ручку 1. */
async function tabToHandle(page: Page, from = 'Alpha', to = 'Bravo'): Promise<void> {
  await selectEdgeVia(page, nodeByName(page, from), to);
  await expect(handles(page)).toHaveCount(2);
  await edges(page).first().focus();
  await page.keyboard.press('Tab');
  await expect(handles(page).nth(0)).toBeFocused();
}

test('SSD-195 S-1: удержанная стрелка отменяется одним нажатием', async ({ page }) => {
  await open(page);
  await selectNode(page, nodeByName(page, 'Alpha'));
  await setName(page, 'Renamed');
  await expect(nodeByName(page, 'Renamed')).toHaveCount(1);
  await tabToHandle(page, 'Renamed');
  await page.evaluate(() => {
    const seen: boolean[] = [];

    Object.assign(window, { seenRepeats: seen });
    window.addEventListener(
      'keydown',
      (event) => event.key === 'ArrowRight' && seen.push(event.repeat),
      true,
    );
  });

  await hold(page, 'ArrowRight', 9);
  await expectBend(page, 0, 312);
  expect(
    await page.evaluate(() => (window as unknown as { seenRepeats: boolean[] }).seenRepeats),
  ).toEqual([false, ...Array<boolean>(9).fill(true)]);

  // всё, что появляется в живых областях от отмены серии (SSD-808: сообщение не больше одного раза)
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
  await undo(page);
  await expectBend(page, 0, 192);
  await expect(nodeByName(page, 'Renamed')).toHaveCount(1);
  await expect(byTestId(page, 'btn-redo')).toBeEnabled();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))),
  );
  const said = await page.evaluate(() => (window as unknown as { said: string[] }).said);

  // вид схемы об отмене изломов не объявляет: ни одного сообщения, значит и не дважды
  expect(said, `объявлено: ${JSON.stringify(said)}`).toEqual([]);
  // контроль: тот же наблюдатель видит сообщение живой области, если оно есть
  await page.evaluate(() => {
    const region = document.createElement('div');

    region.setAttribute('role', 'status');
    document.body.append(region);
    region.append('control');
  });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said))
    .toEqual(['control']);
  await page.evaluate(() => document.querySelector('body > [role=status]:last-child')!.remove());

  await redo(page);
  await expectBend(page, 0, 312);
  await expect(byTestId(page, 'btn-redo')).toBeDisabled();
  await undo(page);
  await undo(page);
  await expectBend(page, 0, 192);
  await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
  await expect(nodeByName(page, 'Renamed')).toHaveCount(0);
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();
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
  await expect(handles(page).nth(0)).toBeFocused();
  await hold(page, 'ArrowRight', 2);
  await expectBend(page, 0, 264);
  await undo(page);
  await expectBend(page, 0, 228);
  await expectState(page, 'saved');
  await undo(page);
  await expectBend(page, 0, 192);
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();

  // Tab туда и обратно: три серии на двух ручках это три шага
  await hold(page, 'ArrowRight', 1);
  await page.keyboard.press('Tab');
  await expect(handles(page).nth(1)).toBeFocused();
  await hold(page, 'ArrowRight', 1);
  await page.keyboard.press('Shift+Tab');
  await expect(handles(page).nth(0)).toBeFocused();
  await hold(page, 'ArrowRight', 1);
  await expectBend(page, 0, 240);
  await expectBend(page, 1, 240);
  await undo(page);
  await expectBend(page, 0, 216);
  await expectBend(page, 1, 240);
  await undo(page);
  await expectBend(page, 0, 216);
  await expectBend(page, 1, 216);
  await undo(page);
  await expectBend(page, 0, 192);
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();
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

  if ((await field.count()) > 0) {
    await field.press('Escape');
  }

  await expectBend(page, 0, 252);
  await undo(page);
  await expectBend(page, 0, 228);
  await undo(page);
  await expectBend(page, 0, 192);
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();
});
