// SSD-344 (UX-04): рамка и плашка, Shift+клик, Cmd/Ctrl+A, масштаб с клавиатуры, границы масштаба.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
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
  tid,
} from './support';

test.use({ locale: 'en-US' });

/** Два кадра подряд: события и React-обновления после жеста успели отработать. */
function settle(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

function hint(page: Page) {
  return tid(page, 'canvas-pan-hint');
}

function zoom(page: Page) {
  return numberIn(tid(page, 'zoom-level'));
}

async function viewportStyle(page: Page) {
  return (await page.locator('.react-flow__viewport').getAttribute('style')) ?? '';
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

/** Три узла и связь A→B; узлы далеко от правого верхнего угла, где пусто. */
async function threeNodes(page: Page) {
  await openEmptySheet(page, 'Keys');
  await dropNode(page, 'service', 200, 300);
  await dropNode(page, 'client', 500, 300);
  await dropNode(page, 'database', 350, 640);
  const first = nodeByName(page, 'Service');
  const second = nodeByName(page, 'Client');
  const third = nodeByName(page, 'Database');

  await connect(page, first, 'right', second, 'left');
  await expect(tid(page, 'canvas-edge')).toHaveCount(1);
  await blank(page);

  return { a: first, b: second, c: third };
}

/** Перетаскивание по пустому месту (правая верхняя часть листа). */
async function dragBlank(page: Page, shift = false) {
  const canvasBox = (await canvasOf(page).boundingBox())!;
  const x = canvasBox.x + canvasBox.width - 300;
  const y = canvasBox.y + 120;

  await page.mouse.move(x, y);

  if (shift) {
    await page.keyboard.down('Shift');
  }

  await page.mouse.down();
  await page.mouse.move(x - 120, y + 60, { steps: 8 });
  await page.mouse.up();

  if (shift) {
    await page.keyboard.up('Shift');
  }
}

test.describe('UX-04: рамка и плашка', () => {
  test('К1: панорама мышью сдвигает лист, выделение цело, плашка один раз и уходит', async ({
    page,
  }) => {
    const { a } = await threeNodes(page);

    await selectNode(page, a);
    await expect(tid(page, 'box-select-hint')).toBeVisible();
    await expect(hint(page)).toHaveCount(0);
    const before = await viewportStyle(page);

    await dragBlank(page);
    expect(await viewportStyle(page)).not.toBe(before);
    await expect(a).toHaveAttribute('data-selected', 'true');
    await expect(selectedNodes(page)).toHaveCount(1);
    await expect(hint(page)).toBeVisible();
    await expect(hint(page)).toHaveCount(0, { timeout: 5000 });
    await dragBlank(page);
    await settle(page);
    await expect(hint(page)).toHaveCount(0);
  });

  test('К1-: колесо (панорама и Ctrl+колесо) плашку не вызывает и не тратит её', async ({
    page,
  }) => {
    // пустой лист: ничего до колеса не двигает вид программно (при мутанте это тратило бы плашку раньше жеста)
    await openEmptySheet(page, 'Wheel');
    const canvasBox = (await canvasOf(page).boundingBox())!;

    await page.mouse.move(canvasBox.x + canvasBox.width - 300, canvasBox.y + 120);
    const before = await viewportStyle(page);

    await page.mouse.wheel(0, 80);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await settle(page);
    expect(await viewportStyle(page), 'контроль: колесо сдвинуло/масштабировало').not.toBe(before);
    await expect(hint(page)).toHaveCount(0);
    // контроль того же запроса: настоящая панорама мышью плашку показывает — колесо её не потратило
    await dragBlank(page);
    await expect(hint(page)).toBeVisible();
  });

  test('К2: Shift+перетаскивание выделяет рамкой, плашки нет, и после неё тоже', async ({
    page,
  }) => {
    const { a, b, c } = await threeNodes(page);
    const box = (await canvasOf(page).boundingBox())!;
    const ab = (await a.boundingBox())!;
    const bb = (await b.boundingBox())!;
    const x0 = ab.x - 40;
    const y0 = ab.y - 40;

    await page.mouse.move(x0, y0);
    await page.keyboard.down('Shift');
    await page.mouse.down();
    await page.mouse.move(bb.x + bb.width + 40, bb.y + bb.height + 40, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await expect(a).toHaveAttribute('data-selected', 'true');
    await expect(b).toHaveAttribute('data-selected', 'true');
    await expect(c).not.toHaveAttribute('data-selected', 'true');
    await expect(hint(page)).toHaveCount(0);
    expect(box.width).toBeGreaterThan(0);
    // после рамки обычная панорама плашки не показывает
    await dragBlank(page);
    await settle(page);
    await expect(hint(page)).toHaveCount(0);
  });
});

test.describe('UX-04: Shift+клик и мультивыбор', () => {
  // Ctrl+клик на macOS — правый клик системы (contextmenu), поэтому по платформе раннера
  const MULTI_KEYS =
    process.platform === 'darwin' ? ['Shift', 'Meta'] : ['Shift', 'Control', 'Meta'];

  for (const key of MULTI_KEYS) {
    test(`К3 (${key}): клик A, ${key}+клик B — оба; ${key}+клик A — остаётся B`, async ({
      page,
    }) => {
      const { a, b, c } = await threeNodes(page);

      await selectNode(page, a);
      await b.click({ modifiers: [key as 'Shift'] });
      await expect(a).toHaveAttribute('data-selected', 'true');
      await expect(b).toHaveAttribute('data-selected', 'true');
      await expect(tid(page, 'inspector-count')).toContainText('2');
      await a.click({ modifiers: [key as 'Shift'] });
      await expect(a).not.toHaveAttribute('data-selected', 'true');
      await expect(b).toHaveAttribute('data-selected', 'true');
      await expect(c).not.toHaveAttribute('data-selected', 'true');
    });
  }

  test('К3-: Shift+клик по связи добавляет её к выделенному узлу', async ({ page }) => {
    const { a } = await threeNodes(page);

    await selectNode(page, a);
    const edge = page.locator('[data-testid=canvas-edge]').first();
    const eb = (await edge.locator('.react-flow__edge-interaction, path').first().boundingBox())!;

    await page.keyboard.down('Shift');
    await page.mouse.click(eb.x + eb.width / 2, eb.y + eb.height / 2);
    await page.keyboard.up('Shift');
    await expect(selectedEdges(page)).toHaveCount(1);
    await expect(a).toHaveAttribute('data-selected', 'true');
  });

  test('Риск: Shift+нажатие на узел и протяжка — рамка (как на BASE), узел не сдвигается', async ({
    page,
  }) => {
    const { a, b } = await threeNodes(page);

    await selectNode(page, a);
    const bb = (await b.boundingBox())!;
    const x = bb.x + bb.width / 2;
    const y = bb.y + bb.height / 2;

    await page.keyboard.down('Shift');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 80, y + 120, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    const moved = (await b.boundingBox())!;

    // наблюдение, равное BASE: узел не сдвинут, рамка, старое выделение сброшено
    expect(Math.abs(moved.x - bb.x) + Math.abs(moved.y - bb.y)).toBeLessThan(2);
    await expect(selectedNodes(page)).toHaveCount(0);
  });
});

test.describe('UX-04: Cmd/Ctrl+A', () => {
  for (const mod of ['Control', 'Meta']) {
    test(`К4 (${mod}+A): выделены все узлы и связи, текст интерфейса не выделен`, async ({
      page,
    }) => {
      await threeNodes(page);
      await page.keyboard.press(`${mod}+a`);
      await expect(selectedNodes(page)).toHaveCount(3);
      await expect(selectedEdges(page)).toHaveCount(1);
      await expect(tid(page, 'inspector-count')).toContainText('3');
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
    const { a } = await threeNodes(page);

    await selectNode(page, a);
    const name = tid(page, 'inspector-name');

    await name.click();
    await page.keyboard.press('ControlOrMeta+a');
    await expect(selectedNodes(page)).toHaveCount(1);
    await expect(selectedEdges(page)).toHaveCount(0);
    const sel = await name.evaluate((el: HTMLInputElement) => [
      el.selectionStart,
      el.selectionEnd,
      el.value.length,
    ]);

    expect(sel[0]).toBe(0);
    expect(sel[1]).toBe(sel[2]);
    expect(sel[2]).toBeGreaterThan(0);
  });

  test('К6: с открытым диалогом настроек Ctrl/Cmd+A выделения листа не меняет', async ({
    page,
  }) => {
    const { a } = await threeNodes(page);

    await selectNode(page, a);
    await tid(page, 'btn-settings').click();
    await expect(tid(page, 'settings-dialog')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Meta+a');
    await expect(selectedNodes(page)).toHaveCount(1);
    await expect(selectedEdges(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(a).toHaveAttribute('data-selected', 'true');
  });
});

test.describe('UX-04: масштаб с клавиатуры', () => {
  test('К10: Cmd/Ctrl+= / − / 0 и Shift+1, страница не масштабируется', async ({ page }) => {
    await threeNodes(page);
    const p0 = await pageZoom(page);
    const z0 = await zoom(page);

    await page.keyboard.press('ControlOrMeta+=');
    await expect.poll(() => zoom(page)).toBeGreaterThan(z0);
    const zUp = await zoom(page);

    await page.keyboard.press('ControlOrMeta+-');
    await expect.poll(() => zoom(page)).toBeLessThan(zUp);
    await page.keyboard.press('ControlOrMeta+-');
    await page.keyboard.press('ControlOrMeta+-');
    await expect.poll(() => zoom(page)).toBeLessThan(z0);
    await page.keyboard.press('ControlOrMeta+0');
    await expect.poll(() => zoom(page)).toBe(100);
    await page.keyboard.press('ControlOrMeta+=');
    await expect.poll(() => zoom(page)).toBeGreaterThan(100);
    await page.keyboard.press('Shift+1');
    await expect.poll(() => zoom(page)).toBeLessThanOrEqual(100);
    expect(await pageZoom(page)).toEqual(p0);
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
    const { a } = await threeNodes(page);

    await selectNode(page, a);
    const p0 = await pageZoom(page);
    const z0 = await zoom(page);
    const name = tid(page, 'inspector-name');

    await name.click();
    // контроль, что preventDefault именно из-за нашего обработчика: событие отменяемо
    const prevented = await page.evaluate(() => {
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

    expect(prevented).toBe(true);

    for (const keyName of ['ControlOrMeta+=', 'ControlOrMeta+-', 'ControlOrMeta+0']) {
      await page.keyboard.press(keyName);
    }

    expect(await zoom(page)).toBe(z0);
    expect(await pageZoom(page)).toEqual(p0);
    await page.keyboard.press('Shift+1');
    expect(await zoom(page)).toBe(z0);
    expect(await name.inputValue()).toMatch(/1$/); // Shift+1 в поле — обычный ввод цифры
    await tid(page, 'btn-settings').click();
    await expect(tid(page, 'settings-dialog')).toBeVisible();

    for (const keyName of ['ControlOrMeta+=', 'ControlOrMeta+-', 'ControlOrMeta+0', 'Shift+1']) {
      await page.keyboard.press(keyName);
    }

    expect(await zoom(page)).toBe(z0);
    expect(await pageZoom(page)).toEqual(p0);
  });

  test('К11: границы 25 % и 200 %: «−»/«+» отключаются', async ({ page }) => {
    await threeNodes(page);
    const out = tid(page, 'zoom-out');
    const inn = tid(page, 'zoom-in');

    for (let i = 0; i < 30 && (await out.isEnabled()); i++) {
      await out.click();
    }

    await expect(out).toBeDisabled();
    await expect(inn).toBeEnabled();
    expect(await zoom(page)).toBe(25);
    await page.keyboard.press('ControlOrMeta+-'); // за границу ничего не ломает
    expect(await zoom(page)).toBe(25);

    for (let i = 0; i < 40 && (await inn.isEnabled()); i++) {
      await inn.click();
    }

    await expect(inn).toBeDisabled();
    await expect(out).toBeEnabled();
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
    await expect(tid(page, 'zoom-out')).toBeDisabled();
  });

  test('К12: 30 узлов на 3000×2000, «Показать всё» — все узлы в холсте', async ({ page }) => {
    await openEmptySheet(page, 'Fit', '/?storage=session');
    const ns = [] as unknown[];
    const layout: Record<string, { x: number; y: number }> = {};
    const types = ['service', 'client', 'database', 'cache', 'queue', 'gateway'];

    for (let i = 0; i < 30; i++) {
      const id = `n_${String(i).padStart(2, '0')}`;

      ns.push({ id, type: types[i % 6], name: `N${i}` });
      layout[id] = { x: (i % 6) * 576, y: Math.floor(i / 6) * 456 };
    }

    // крайние точки 3000×2000
    layout['n_05'] = { x: 2976, y: 0 };
    layout['n_29'] = { x: 2976, y: 1992 };
    const sheet = {
      formatVersion: 1,
      id: 'x',
      kind: 'architecture',
      nodes: ns,
      edges: [],
      layout: { nodes: layout, edges: {} },
    };

    await replaceEmptySheet(page, JSON.stringify(sheet));
    await page.reload();
    await tid(page, 'project-row').filter({ hasText: 'Fit' }).click();
    await expect(nodes(page)).toHaveCount(30, { timeout: 20_000 });
    await page.keyboard.press('Shift+1');
    await expect.poll(async () => (await nodes(page).last().boundingBox())!.y).toBeGreaterThan(0);
    await settle(page);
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

    for (let i = 0; i < 30 && (await zoom(page)) > 50; i++) {
      await tid(page, 'zoom-out').click();
    }

    console.log('zoom now', await zoom(page), 'bg count', await dots.count());
    await page.screenshot({ path: 'test-results-dots-at-' + (await zoom(page)) + '.png' });

    for (let i = 0; i < 30 && (await zoom(page)) > 25; i++) {
      await tid(page, 'zoom-out').click();
    }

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

    await openEmptySheet(page, 'Big', '/?storage=session');
    await replaceEmptySheet(page, readFileSync(file, 'utf8'));
    await page.reload();
    await tid(page, 'project-row').filter({ hasText: 'Big' }).click();
    await expect(tid(page, 'title-block')).toBeVisible();
    await expect(tid(page, 'node-count')).toContainText('500', { timeout: 30_000 });
    await canvasOf(page).click({ position: { x: 5, y: 5 } });
    const t0 = Date.now();

    await page.keyboard.press('ControlOrMeta+a');
    await expect(tid(page, 'inspector-count')).toContainText('500');
    await expect(tid(page, 'inspector-count')).toContainText('700');
    console.log('SELECT-ALL 500/700 ms', Date.now() - t0);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');
  });
});

test.describe('UX-04: повтор', () => {
  test('Ctrl+Y повторяет отменённое действие на любой платформе; Cmd+Y не повторяет', async ({
    page,
  }) => {
    await openEmptySheet(page, 'Redo');
    await dropNode(page, 'service', 300, 300);
    await tid(page, 'btn-undo').click();
    await expect(nodes(page)).toHaveCount(0);
    await page.keyboard.press('Meta+y');
    await settle(page);
    await expect(nodes(page)).toHaveCount(0);
    await page.keyboard.press('Control+y');
    await expect(nodes(page)).toHaveCount(1);
  });
});
