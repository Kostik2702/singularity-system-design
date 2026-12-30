// Box selection and the hint, Shift+click, Cmd/Ctrl+A, zoom from the keyboard and its limits.
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { nextTwoFrames } from '@tests/fixtures/performance/measure';
import {
  blank,
  canvasOf,
  connect,
  dropNode,
  nodeByName,
  nodes,
  numberIn,
  openEmptySheet,
  replaceEmptySheet,
  selectNode,
  byTestId,
  viewportStyle,
} from './support';

test.use({ locale: 'en-US' });

function hint(page: Page) {
  return byTestId(page, 'canvas-pan-hint');
}

function zoom(page: Page) {
  return numberIn(byTestId(page, 'zoom-level'));
}

function selectedNodes(page: Page) {
  return page.locator('[data-testid=canvas-node][data-selected=true]');
}

function selectedEdges(page: Page) {
  return page.locator('.react-flow__edge.selected');
}

function pageZoom(page: Page) {
  return page.evaluate(() => ({
    scale: window.visualViewport?.scale,
    dpr: window.devicePixelRatio,
  }));
}

async function clickWhileEnabled(button: Locator, limit: number): Promise<void> {
  for (let i = 0; i < limit; i++) {
    const isEnabled = await button.isEnabled();

    if (!isEnabled) {
      return;
    }

    await button.click();
  }
}

async function zoomOutTo(page: Page, percent: number): Promise<void> {
  for (let i = 0; i < 30; i++) {
    const current = await zoom(page);

    if (current <= percent) {
      return;
    }

    await byTestId(page, 'zoom-out').click();
  }
}

// the sheet has 24 px between dots of radius 1 at 100 %; the label rounds the zoom to a whole percent
async function expectDots(page: Page): Promise<void> {
  const pattern = page.locator('.react-flow__background pattern');
  const gap = Number(await pattern.getAttribute('width'));
  const radius = Number(await pattern.locator('circle').getAttribute('r'));

  expect(Math.abs(gap - (24 * (await zoom(page))) / 100)).toBeLessThan(0.2);
  expect(gap / radius).toBeCloseTo(24, 3);
}

/** The nodes stay far from the top right corner, which is left empty. */
async function threeNodes(page: Page) {
  await openEmptySheet(page, { project: 'Keys' });
  await dropNode(page, 'service', { x: 200, y: 300 });
  await dropNode(page, 'client', { x: 500, y: 300 });
  await dropNode(page, 'database', { x: 350, y: 640 });
  const first = nodeByName(page, 'Service');
  const second = nodeByName(page, 'Client');
  const third = nodeByName(page, 'Database');

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(byTestId(page, 'canvas-edge')).toHaveCount(1);
  await blank(page);

  return { first, second, third };
}

/** In the empty top right part of the sheet. */
async function dragBlank(page: Page, isShiftHeld = false) {
  const canvasBox = (await canvasOf(page).boundingBox())!;
  const x = canvasBox.x + canvasBox.width - 300;
  const y = canvasBox.y + 120;

  await page.mouse.move(x, y);

  if (isShiftHeld) {
    await page.keyboard.down('Shift');
  }

  await page.mouse.down();
  await page.mouse.move(x - 120, y + 60, { steps: 8 });
  await page.mouse.up();

  if (isShiftHeld) {
    await page.keyboard.up('Shift');
  }
}

test.describe('UX-04: рамка и плашка', () => {
  test('К1: панорама мышью сдвигает лист, выделение цело, плашка один раз и уходит', async ({
    page,
  }) => {
    const { first } = await threeNodes(page);

    await selectNode(page, first);
    await expect(byTestId(page, 'box-select-hint')).toBeVisible();
    await expect(hint(page)).toHaveCount(0);
    const before = await viewportStyle(page);

    await dragBlank(page);
    expect(await viewportStyle(page)).not.toBe(before);
    await expect(first).toHaveAttribute('data-selected', 'true');
    await expect(selectedNodes(page)).toHaveCount(1);
    await expect(hint(page)).toBeVisible();
    await expect(hint(page)).toHaveCount(0, { timeout: 5000 });
    await dragBlank(page);
    await nextTwoFrames(page);
    await expect(hint(page)).toHaveCount(0);
  });

  test('К1-: колесо (панорама и Ctrl+колесо) плашку не вызывает и не тратит её', async ({
    page,
  }) => {
    // Nothing moves the view before the wheel: a move made by code would use up the hint before the gesture.
    await openEmptySheet(page, { project: 'Wheel' });
    const canvasBox = (await canvasOf(page).boundingBox())!;

    await page.mouse.move(canvasBox.x + canvasBox.width - 300, canvasBox.y + 120);
    const before = await viewportStyle(page);

    await page.mouse.wheel(0, 80);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await nextTwoFrames(page);
    expect(await viewportStyle(page), 'контроль: колесо сдвинуло/масштабировало').not.toBe(before);
    await expect(hint(page)).toHaveCount(0);
    // Control of the same query: a real pan by mouse shows the hint, so the wheel has not used it up.
    await dragBlank(page);
    await expect(hint(page)).toBeVisible();
  });

  test('К2: Shift+перетаскивание выделяет рамкой, плашки нет, и после неё тоже', async ({
    page,
  }) => {
    const { first, second, third } = await threeNodes(page);
    const box = (await canvasOf(page).boundingBox())!;
    const firstBox = (await first.boundingBox())!;
    const bounds = (await second.boundingBox())!;
    const startX = firstBox.x - 40;
    const startY = firstBox.y - 40;

    await page.mouse.move(startX, startY);
    await page.keyboard.down('Shift');
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width + 40, bounds.y + bounds.height + 40, {
      steps: 8,
    });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await expect(first).toHaveAttribute('data-selected', 'true');
    await expect(second).toHaveAttribute('data-selected', 'true');
    await expect(third).not.toHaveAttribute('data-selected', 'true');
    await expect(hint(page)).toHaveCount(0);
    expect(box.width).toBeGreaterThan(0);
    await dragBlank(page);
    await nextTwoFrames(page);
    await expect(hint(page)).toHaveCount(0);
  });
});

test.describe('UX-04: Shift+клик и мультивыбор', () => {
  // On macOS Ctrl+click is the system right click (contextmenu), so the key depends on the platform of the runner.
  const MULTI_KEYS =
    process.platform === 'darwin' ? ['Shift', 'Meta'] : ['Shift', 'Control', 'Meta'];

  for (const key of MULTI_KEYS) {
    test(`К3 (${key}): клик A, ${key}+клик B — оба; ${key}+клик A — остаётся B`, async ({
      page,
    }) => {
      const { first, second, third } = await threeNodes(page);

      await selectNode(page, first);
      await second.click({ modifiers: [key as 'Shift'] });
      await expect(first).toHaveAttribute('data-selected', 'true');
      await expect(second).toHaveAttribute('data-selected', 'true');
      await expect(byTestId(page, 'inspector-count')).toContainText('2');
      await first.click({ modifiers: [key as 'Shift'] });
      await expect(first).not.toHaveAttribute('data-selected', 'true');
      await expect(second).toHaveAttribute('data-selected', 'true');
      await expect(third).not.toHaveAttribute('data-selected', 'true');
    });
  }

  test('К3-: Shift+клик по связи добавляет её к выделенному узлу', async ({ page }) => {
    const { first } = await threeNodes(page);

    await selectNode(page, first);
    const edge = page.locator('[data-testid=canvas-edge]').first();
    const edgeBox = (await edge
      .locator('.react-flow__edge-interaction, path')
      .first()
      .boundingBox())!;

    await page.keyboard.down('Shift');
    await page.mouse.click(edgeBox.x + edgeBox.width / 2, edgeBox.y + edgeBox.height / 2);
    await page.keyboard.up('Shift');
    await expect(selectedEdges(page)).toHaveCount(1);
    await expect(first).toHaveAttribute('data-selected', 'true');
  });

  test('Риск: Shift+нажатие на узел и протяжка — рамка (как на BASE), узел не сдвигается', async ({
    page,
  }) => {
    const { first, second } = await threeNodes(page);

    await selectNode(page, first);
    const bounds = (await second.boundingBox())!;
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;

    await page.keyboard.down('Shift');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 80, y + 120, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    const moved = (await second.boundingBox())!;

    // Observed to be the same as before the feature: the node stays, a box appears, the old selection is dropped.
    expect(Math.abs(moved.x - bounds.x) + Math.abs(moved.y - bounds.y)).toBeLessThan(2);
    await expect(selectedNodes(page)).toHaveCount(0);
  });
});

test.describe('UX-04: Cmd/Ctrl+A', () => {
  for (const modifier of ['Control', 'Meta']) {
    test(`К4 (${modifier}+A): выделены все узлы и связи, текст интерфейса не выделен`, async ({
      page,
    }) => {
      await threeNodes(page);
      await page.keyboard.press(`${modifier}+a`);
      await expect(selectedNodes(page)).toHaveCount(3);
      await expect(selectedEdges(page)).toHaveCount(1);
      await expect(byTestId(page, 'inspector-count')).toContainText('3');
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');
    });
  }

  test('К4 (ControlOrMeta, раскладка ru: key=ф, code=KeyA)', async ({ page }) => {
    await threeNodes(page);

    await page.evaluate(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ф', code: 'KeyA', ctrlKey: true, bubbles: true }),
      );
    });

    await expect(selectedNodes(page)).toHaveCount(3);
  });

  test('К5: Ctrl+A в поле «Название» выделяет текст поля, выделение листа цело', async ({
    page,
  }) => {
    const { first } = await threeNodes(page);

    await selectNode(page, first);
    const name = byTestId(page, 'inspector-name');

    await name.click();
    await page.keyboard.press('ControlOrMeta+a');
    await expect(selectedNodes(page)).toHaveCount(1);
    await expect(selectedEdges(page)).toHaveCount(0);
    const selection = await name.evaluate((element: HTMLInputElement) => [
      element.selectionStart,
      element.selectionEnd,
      element.value.length,
    ]);

    expect(selection[0]).toBe(0);
    expect(selection[1]).toBe(selection[2]);
    expect(selection[2]).toBeGreaterThan(0);
  });

  test('К6: с открытым диалогом настроек Ctrl/Cmd+A выделения листа не меняет', async ({
    page,
  }) => {
    const { first } = await threeNodes(page);

    await selectNode(page, first);
    await byTestId(page, 'btn-settings').click();
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Meta+a');
    await expect(selectedNodes(page)).toHaveCount(1);
    await expect(selectedEdges(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(first).toHaveAttribute('data-selected', 'true');
  });
});

test.describe('UX-04: масштаб с клавиатуры', () => {
  test('К10: Cmd/Ctrl+= / − / 0 и Shift+1, страница не масштабируется', async ({ page }) => {
    await threeNodes(page);
    const pageZoomBefore = await pageZoom(page);
    const zoomBefore = await zoom(page);

    await page.keyboard.press('ControlOrMeta+=');
    await expect.poll(() => zoom(page)).toBeGreaterThan(zoomBefore);
    const zoomedIn = await zoom(page);

    await page.keyboard.press('ControlOrMeta+-');
    await expect.poll(() => zoom(page)).toBeLessThan(zoomedIn);
    await page.keyboard.press('ControlOrMeta+-');
    await page.keyboard.press('ControlOrMeta+-');
    await expect.poll(() => zoom(page)).toBeLessThan(zoomBefore);
    await page.keyboard.press('ControlOrMeta+0');
    await expect.poll(() => zoom(page)).toBe(100);
    await page.keyboard.press('ControlOrMeta+=');
    await expect.poll(() => zoom(page)).toBeGreaterThan(100);
    await page.keyboard.press('Shift+1');
    await expect.poll(() => zoom(page)).toBeLessThanOrEqual(100);
    expect(await pageZoom(page)).toEqual(pageZoomBefore);
  });

  test('К10 (раскладка): code=Equal/Minus/Digit0 при key кириллицы или иной', async ({ page }) => {
    await threeNodes(page);
    const fire = (key: string, code: string) =>
      page.evaluate(
        ([keyName, keyCode]) =>
          window.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: keyName,
              code: keyCode,
              ctrlKey: true,
              bubbles: true,
            }),
          ),
        [key, code] as const,
      );

    await fire('=', 'Equal');
    await expect.poll(() => zoom(page)).toBeGreaterThan(100);
    await fire('-', 'Minus');
    await fire('-', 'Minus');
    await expect.poll(() => zoom(page)).toBeLessThan(100);
    await fire('0', 'Digit0');
    await expect.poll(() => zoom(page)).toBe(100);
  });

  test('К10 (решение лида): в поле и под диалогом сочетания не масштабируют ни страницу, ни лист; Shift+1 в поле — ввод', async ({
    page,
  }) => {
    const { first } = await threeNodes(page);

    await selectNode(page, first);
    const pageZoomBefore = await pageZoom(page);
    const zoomBefore = await zoom(page);
    const name = byTestId(page, 'inspector-name');

    await name.click();
    // Control that preventDefault comes from our handler: the event is cancelable.
    const isPrevented = await page.evaluate(() => {
      const event = new KeyboardEvent('keydown', {
        key: '=',
        code: 'Equal',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });

      document.activeElement!.dispatchEvent(event);

      return event.defaultPrevented;
    });

    expect(isPrevented).toBe(true);

    for (const keyName of ['ControlOrMeta+=', 'ControlOrMeta+-', 'ControlOrMeta+0']) {
      await page.keyboard.press(keyName);
    }

    expect(await zoom(page)).toBe(zoomBefore);
    expect(await pageZoom(page)).toEqual(pageZoomBefore);
    await page.keyboard.press('Shift+1');
    expect(await zoom(page)).toBe(zoomBefore);
    expect(await name.inputValue()).toMatch(/1$/); // In a field Shift+1 types a digit.
    await byTestId(page, 'btn-settings').click();
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();

    for (const keyName of ['ControlOrMeta+=', 'ControlOrMeta+-', 'ControlOrMeta+0', 'Shift+1']) {
      await page.keyboard.press(keyName);
    }

    expect(await zoom(page)).toBe(zoomBefore);
    expect(await pageZoom(page)).toEqual(pageZoomBefore);
  });

  test('К11: границы 25 % и 200 %: «−»/«+» отключаются', async ({ page }) => {
    await threeNodes(page);
    const zoomOut = byTestId(page, 'zoom-out');
    const zoomIn = byTestId(page, 'zoom-in');

    await clickWhileEnabled(zoomOut, 30);

    await expect(zoomOut).toBeDisabled();
    await expect(zoomIn).toBeEnabled();
    expect(await zoom(page)).toBe(25);
    await page.keyboard.press('ControlOrMeta+-'); // Past the limit nothing breaks.
    expect(await zoom(page)).toBe(25);

    await clickWhileEnabled(zoomIn, 40);

    await expect(zoomIn).toBeDisabled();
    await expect(zoomOut).toBeEnabled();
    expect(await zoom(page)).toBe(200);
  });

  test('К11: колесо за границу — тоже отключает кнопку', async ({ page }) => {
    await threeNodes(page);
    const canvasBox = (await canvasOf(page).boundingBox())!;

    await page.mouse.move(canvasBox.x + canvasBox.width - 300, canvasBox.y + 120);
    await page.keyboard.down('Control');

    for (let i = 0; i < 60; i++) {
      await page.mouse.wheel(0, 200);
    }

    await page.keyboard.up('Control');
    await expect.poll(() => zoom(page)).toBe(25);
    await expect(byTestId(page, 'zoom-out')).toBeDisabled();
  });

  test('К12: 30 узлов на 3000×2000, «Показать всё» — все узлы в холсте', async ({ page }) => {
    await openEmptySheet(page, { project: 'Fit', url: '/?storage=session' });
    const found = [] as unknown[];
    const layout: Record<string, { x: number; y: number }> = {};
    const types = ['service', 'client', 'database', 'cache', 'queue', 'gateway'];

    for (let i = 0; i < 30; i++) {
      const id = `n_${String(i).padStart(2, '0')}`;

      found.push({ id, type: types[i % 6], name: `N${i}` });
      layout[id] = { x: (i % 6) * 576, y: Math.floor(i / 6) * 456 };
    }

    // The far corners of 3000 by 2000.
    layout['n_05'] = { x: 2976, y: 0 };
    layout['n_29'] = { x: 2976, y: 1992 };
    const sheet = {
      formatVersion: 1,
      id: 'x',
      kind: 'architecture',
      nodes: found,
      edges: [],
      layout: { nodes: layout, edges: {} },
    };

    await replaceEmptySheet(page, JSON.stringify(sheet));
    await page.reload();
    await byTestId(page, 'project-row').filter({ hasText: 'Fit' }).click();
    await expect(nodes(page)).toHaveCount(30, { timeout: 20_000 });
    await page.keyboard.press('Shift+1');
    await expect.poll(async () => (await nodes(page).last().boundingBox())!.y).toBeGreaterThan(0);
    await nextTwoFrames(page);
    const box = (await canvasOf(page).boundingBox())!;

    for (const locator of await nodes(page).all()) {
      const nodeBox = (await locator.boundingBox())!;

      expect(nodeBox.x).toBeGreaterThanOrEqual(box.x - 0.5);
      expect(nodeBox.y).toBeGreaterThanOrEqual(box.y - 0.5);
      expect(nodeBox.x + nodeBox.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
      expect(nodeBox.y + nodeBox.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
    }

    console.log('FIT zoom-level', await zoom(page));
    expect(await zoom(page)).toBeLessThan(50);
    await page.screenshot({ path: 'test-results-fit-25.png' });
  });

  test('Точки фона: 25 % и 50 % (скриншоты), 100 % — есть', async ({ page }) => {
    await threeNodes(page);
    const dots = page.locator('.react-flow__background');

    await expect(dots).toHaveCount(1);
    await expectDots(page);

    await zoomOutTo(page, 50);
    // under half size the sheet has no dots at all
    await expect(dots).toHaveCount(0);

    console.log('zoom now', await zoom(page), 'bg count', await dots.count());
    await page.screenshot({ path: `test-results-dots-at-${await zoom(page)}.png` });

    await zoomOutTo(page, 25);
    await expect(dots).toHaveCount(0);

    console.log('zoom now', await zoom(page), 'bg count', await dots.count());
    await page.screenshot({ path: 'test-results-dots-at-25.png' });
  });
});

test.describe('UX-04: выделение всего на большом листе', () => {
  test('Риск: Ctrl/Cmd+A на 500 узлах и 700 связях — инспектор «Выбрано N», время в лог', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const file = new URL('../../fixtures/performance/big-500-700.schema.json', import.meta.url);

    await openEmptySheet(page, { project: 'Big', url: '/?storage=session' });
    await replaceEmptySheet(page, readFileSync(file, 'utf8'));
    await page.reload();
    await byTestId(page, 'project-row').filter({ hasText: 'Big' }).click();
    await expect(byTestId(page, 'title-block')).toBeVisible();
    await expect(byTestId(page, 'node-count')).toContainText('500', { timeout: 30_000 });
    await canvasOf(page).click({ position: { x: 5, y: 5 } });
    const startedAt = Date.now();

    await page.keyboard.press('ControlOrMeta+a');
    await expect(byTestId(page, 'inspector-count')).toContainText('500');
    await expect(byTestId(page, 'inspector-count')).toContainText('700');
    console.log('SELECT-ALL 500/700 ms', Date.now() - startedAt);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');
  });
});

test.describe('UX-04: повтор', () => {
  test('Ctrl+Y повторяет отменённое действие на любой платформе; Cmd+Y не повторяет', async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'Redo' });
    await dropNode(page, 'service', { x: 300, y: 300 });
    await byTestId(page, 'btn-undo').click();
    await expect(nodes(page)).toHaveCount(0);
    await page.keyboard.press('Meta+y');
    await nextTwoFrames(page);
    await expect(nodes(page)).toHaveCount(0);
    await page.keyboard.press('Control+y');
    await expect(nodes(page)).toHaveCount(1);
  });
});
