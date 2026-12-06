import { expect, test, type Page } from '@playwright/test';
import { dropNode, nodes, numberIn, openEmptySheet, tid } from './support';

test.use({ locale: 'en-US' });

type Stats = { frames: number; mean: number; p95: number; max: number; wall: number };

/** Запускает в странице запись интервалов между кадрами (requestAnimationFrame). */
async function startFrames(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __run: boolean };
    w.__frames = [];
    w.__run = true;
    let last = performance.now();
    const tick = (now: number) => {
      w.__frames.push(now - last);
      last = now;
      if (w.__run) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopFrames(page: Page, wall: number): Promise<Stats> {
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __run: boolean };
    w.__run = false;
    return w.__frames.slice(1);
  });
  const sorted = [...frames].sort((a, b) => a - b);
  const sum = frames.reduce((a, b) => a + b, 0);
  return {
    frames: frames.length,
    mean: sum / Math.max(frames.length, 1),
    p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
    max: sorted[sorted.length - 1] ?? 0,
    wall,
  };
}

test.describe('Редактор: 100 узлов', () => {
  test('E22, П10: перетаскивание узла и масштаб на 100 узлах без заметных задержек', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openEmptySheet(page, 'Big');
    // первый узел на пустом листе перенастраивает вид (дефект D1), поэтому масштаб уменьшаем после него
    await dropNode(page, 'service', 60, 50);
    const level = tid(page, 'zoom-level');
    const zoomOut = page.getByRole('button', { name: 'Zoom out', exact: true });
    for (let i = 0; i < 12 && (await numberIn(level)) > 50; i++) await zoomOut.click();
    await expect.poll(() => numberIn(level)).toBeLessThanOrEqual(50);
    await page.waitForTimeout(300);
    // сетка 10x10 из пяти типов узлов: 99 бросков из палитры на листе при масштабе 50%
    const types = ['service', 'client', 'database', 'cache', 'queue'] as const;
    for (let i = 1; i < 100; i++) {
      const col = i % 10;
      const row = Math.floor(i / 10);
      await dropNode(page, types[i % types.length]!, 60 + col * 82, 50 + row * 72);
    }
    await expect(nodes(page)).toHaveCount(100);
    expect(await numberIn(tid(page, 'node-count'))).toBe(100);
    await page.waitForTimeout(300);
    // перетаскивание: самый верхний по порядку узел, 120 движений мыши
    const target = nodes(page).nth(55);
    const box = (await target.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await startFrames(page);
    const t0 = Date.now();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 150, y - 100, { steps: 120 });
    await page.mouse.up();
    const drag = await stopFrames(page, Date.now() - t0);
    const moved = (await target.boundingBox())!;
    expect(Math.abs(moved.x - box.x) + Math.abs(moved.y - box.y)).toBeGreaterThan(20);

    // масштаб: 40 шагов колеса с Ctrl вперёд (масштаб растёт) и столько же назад
    const z0 = await numberIn(level);
    const c = (await tid(page, 'canvas').boundingBox())!;
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    await page.keyboard.down('Control');
    await startFrames(page);
    const t1 = Date.now();
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, -60);
      await page.waitForTimeout(16);
    }
    const zTop = await numberIn(level);
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, 60);
      await page.waitForTimeout(16);
    }
    const zoom = await stopFrames(page, Date.now() - t1);
    await page.keyboard.up('Control');
    // контроль, что замеряли именно масштаб: он менялся, и на листе всё ещё 100 узлов
    expect(zTop).toBeGreaterThan(z0);
    await expect(nodes(page)).toHaveCount(100);

    console.log('PERF drag', JSON.stringify(drag), 'zoom', JSON.stringify(zoom), z0, zTop);

    // Пороги. Замер на машине автора: кадр 16.7 мс (60 кадров/с, предел headless), наибольший кадр
    // за три прогона 100 мс (масштаб). Пороги с запасом не меньше x3 (средний и 95-й процентиль: 50 мс,
    // наибольший: 300 мс), чтобы медленная машина CI не мигала, а настоящая просадка
    // (кадр дольше 0,3 с или стабильно ниже 20 кадров/с) ловилась.
    for (const [name, s] of [
      ['перетаскивание', drag],
      ['масштаб', zoom],
    ] as const) {
      expect(s.frames, `${name}: кадры шли`).toBeGreaterThan(20);
      expect(s.mean, `${name}: средний кадр, мс`).toBeLessThan(50);
      expect(s.p95, `${name}: 95-й процентиль, мс`).toBeLessThan(50);
      expect(s.max, `${name}: наибольший кадр, мс`).toBeLessThan(300);
    }
  });
});
