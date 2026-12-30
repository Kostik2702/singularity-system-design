/// <reference lib="dom" />
// Ручки изломов выделенной связи в собранном приложении. Решения: стрелка = 12, Shift = 48, серия
// стрелок на одной ручке — один шаг истории, двойной щелчок по линии не меняет её форму, Delete на ручке
// удаляет только излом.
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  expectState,
  reloadAndReopen,
  recordDialogs,
  startPersistent,
} from '@tests/e2e/save/support';
import { blank, connect, edges, nodes, openEmptySheet, place, byTestId } from './support';

type Point = { x: number; y: number };

function handles(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint');
}

function edgePath(page: Page): Locator {
  return edges(page).first().locator('.react-flow__edge-path').first();
}

function undoKey(page: Page) {
  return page.keyboard.press('ControlOrMeta+z');
}

/** Точка линии связи на экране, `share` — доля длины пути. */
async function onLine(page: Page, share: number): Promise<Point> {
  return edgePath(page).evaluate((element, fraction) => {
    const path = element as unknown as SVGPathElement;
    const matrix = path.getScreenCTM()!;
    const point = path.getPointAtLength(path.getTotalLength() * fraction);

    return {
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    };
  }, share);
}

/** Та же точка линии в координатах листа. */
function flowAt(page: Page, share: number): Promise<Point> {
  return edgePath(page).evaluate((element, fraction) => {
    const path = element as unknown as SVGPathElement;
    const point = path.getPointAtLength(path.getTotalLength() * fraction);

    return { x: point.x, y: point.y };
  }, share);
}

async function lineD(page: Page) {
  return (await edgePath(page).getAttribute('d')) ?? '';
}

/** Координаты излома в листе: из transform ручки. */
async function bend(handle: Locator): Promise<Point> {
  const transform = (await handle.getAttribute('transform')) ?? '';
  const match = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(transform);

  if (!match) {
    throw new Error(`no translate in "${transform}"`);
  }

  return { x: Number(match[1]), y: Number(match[2]) };
}

async function centre(locator: Locator): Promise<Point> {
  const bounds = (await locator.boundingBox())!;

  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

/**
 * Каждый прямой отрезок и обе половины скругления горизонтальны или вертикальны: разбор `pathData`
 * (M/L/Q, абсолютные координаты), допуск 0.01.
 */
function expectRightAngled(pathData: string): void {
  const tokens = pathData.match(/[MLQ]|-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? [];

  expect(tokens.length, `путь разобран: ${pathData}`).toBeGreaterThan(3);
  let command = '';
  let current: Point | null = null;
  const numbers: number[] = [];
  const segment = (left: Point, right: Point) => {
    const ok = Math.abs(left.x - right.x) < 0.01 || Math.abs(left.y - right.y) < 0.01;

    expect(
      ok,
      `отрезок ${left.x},${left.y} → ${right.x},${right.y} ортогонален (d=${pathData})`,
    ).toBe(true);
  };

  const flush = () => {
    if (command === 'M' && numbers.length >= 2) {
      current = { x: numbers[0]!, y: numbers[1]! };
    }

    if (command === 'L') {
      for (let i = 0; i + 1 < numbers.length; i += 2) {
        const next = { x: numbers[i]!, y: numbers[i + 1]! };

        segment(current!, next);
        current = next;
      }
    }

    if (command === 'Q') {
      for (let i = 0; i + 3 < numbers.length; i += 4) {
        const corner = { x: numbers[i]!, y: numbers[i + 1]! };
        const next = { x: numbers[i + 2]!, y: numbers[i + 3]! };

        segment(current!, corner);
        segment(corner, next);
        current = next;
      }
    }

    numbers.length = 0;
  };

  for (const styleToken of tokens) {
    if (/^[MLQ]$/i.test(styleToken)) {
      flush();
      command = styleToken.toUpperCase();
      expect(styleToken, 'команды пути абсолютные').toBe(styleToken.toUpperCase());
    } else {
      numbers.push(Number(styleToken));
    }
  }

  flush();
}

/** Два узла и связь между ними, у связи один излом, поставленный двойным щелчком по линии. */
async function sheetWithBend(page: Page): Promise<void> {
  const first = await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
  const second = await place(page, { type: 'database', name: 'Beta', x: 700, y: 520 });

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  await blank(page);
  const at = await onLine(page, 0.35);

  await page.mouse.dblclick(at.x, at.y);
  await expect(handles(page)).toHaveCount(1);
}

test.use({ locale: 'en-US' });

test.describe('Ручки изломов', () => {
  test('W1 (+/−): ручки только у выделенной связи; снятие выделения убирает их; без изломов ручек нет', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
    const second = await place(page, { type: 'database', name: 'Beta', x: 700, y: 520 });

    await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
    await blank(page);
    // выделенная связь без изломов: ручек 0, а связь выделена (контроль, что выделение работает)
    const mid = await onLine(page, 0.35);

    await page.mouse.click(mid.x, mid.y);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    await expect(handles(page)).toHaveCount(0);
    // двойной щелчок по линии: появилась одна ручка (контроль-образец для запроса)
    await page.mouse.dblclick(mid.x, mid.y);
    await expect(handles(page)).toHaveCount(1);
    await expect(handles(page).first()).toBeVisible();
    expectRightAngled(await lineD(page));
    // ручка сверху: точка её центра попадает в неё, а не в линию или лист
    const handleCentre = await centre(handles(page).first());
    const hit = await page.evaluate(
      ({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-testid=canvas-waypoint]'),
      handleCentre,
    );

    expect(hit, 'ручка принимает указатель в своём центре').toBe(true);
    // снять выделение: ручек 0 при том же запросе
    await blank(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'false');
    await expect(handles(page)).toHaveCount(0);
    // выделен узел, а не связь: ручек нет
    await first.click();
    await expect(first).toHaveAttribute('data-selected', 'true');
    await expect(handles(page)).toHaveCount(0);
  });

  test('W7: двойной щелчок по линии без изломов ставит излом на эту же линию — форма не меняется', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
    const second = await place(page, { type: 'database', name: 'Beta', x: 700, y: 520 });

    await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
    await blank(page);
    const mid = await onLine(page, 0.35);
    const clicked = await flowAt(page, 0.35);

    await page.mouse.dblclick(mid.x, mid.y);
    await expect(handles(page)).toHaveCount(1);
    // решение лида: излом ставится проекцией на линию — линия не меняет форму. Щелчок пришёлся на
    // вертикальный отрезок (x = clicked.x), значит излом лежит на нём же: x тот же, y — вдоль отрезка ±6
    const placed = await bend(handles(page).first());

    expect(
      Math.abs(placed.x - clicked.x),
      `излом ${JSON.stringify(placed)} на линии щелчка ${JSON.stringify(clicked)}`,
    ).toBeLessThan(0.5);
    expect(Math.abs(placed.y - clicked.y)).toBeLessThanOrEqual(6);
  });

  test('W2: перетаскивание с паузой и автосохранением — один Undo возвращает излом, линия ортогональна, после перезагрузки излом на месте', async ({
    page,
  }) => {
    recordDialogs(page);
    await startPersistent(page, { isAutosaveOn: true });
    await sheetWithBend(page);
    await expectState(page, 'saved');
    const handle = handles(page).first();
    const start = await bend(handle);
    const directionsBefore = await lineD(page);
    const point = await centre(handle);

    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + 30, point.y + 10, { steps: 4 });
    await page.mouse.move(point.x + 60, point.y + 25, { steps: 4 });
    // пауза посреди жеста: автосохранение успевает записать файл
    await expectState(page, 'saved', 10000);
    await page.mouse.move(point.x + 90, point.y + 40, { steps: 5 });
    await page.mouse.up();
    const end = await bend(handles(page).first());

    expect(end, 'излом сдвинулся').not.toEqual(start);
    expect(end.x % 12, 'x на сетке').toBe(0);
    expect(end.y % 12, 'y на сетке').toBe(0);
    expectRightAngled(await lineD(page));
    // один шаг истории
    await undoKey(page);
    await expect.poll(() => lineD(page)).toBe(directionsBefore);
    await expect.poll(async () => bend(handles(page).first())).toEqual(start);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => bend(handles(page).first())).toEqual(end);
    await expectState(page, 'saved', 10000);
    await reloadAndReopen(page);
    const at = await onLine(page, 0.1);

    await page.mouse.click(at.x, at.y);
    await expect(handles(page)).toHaveCount(1);
    expect(await bend(handles(page).first())).toEqual(end);
  });

  test('W3 (−): двойной щелчок по ручке удаляет излом и не добавляет новый; связь и узлы на месте', async ({
    page,
  }) => {
    await openEmptySheet(page);
    await sheetWithBend(page);
    // второй излом на другом отрезке
    const at = await onLine(page, 0.3);

    await page.mouse.dblclick(at.x, at.y);
    await expect(handles(page)).toHaveCount(2);
    const keep = await bend(handles(page).nth(0));
    const gone = handles(page).nth(1);
    const goneAt = await bend(gone);
    const goneCentre = await centre(gone);

    await page.mouse.dblclick(goneCentre.x, goneCentre.y);
    await expect(handles(page)).toHaveCount(1);
    const left = await bend(handles(page).first());

    expect([keep, goneAt]).toContainEqual(left);
    expect(await nodes(page).count()).toBe(2);
    await expect(edges(page)).toHaveCount(1);
    expectRightAngled(await lineD(page));
  });

  test('W4: Tab до ручки, стрелки 12 / Shift 48, серия нажатий — один шаг Undo, Delete удаляет только излом; второй Delete', async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date('2026-12-25T12:00:00Z'));
    await openEmptySheet(page);
    await sheetWithBend(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    // фокус на связи, Tab — на ручку
    await edges(page).first().focus();
    await page.keyboard.press('Tab');
    const focused = () =>
      page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? '');

    await expect.poll(focused).toBe('canvas-waypoint');
    const handle = handles(page).first();
    const p0 = await bend(handle);

    // первая стрелка вниз приводит y на сетку; дальше шаги точные
    await page.keyboard.press('ArrowDown');
    const p1 = await bend(handle);

    expect(p1.x).toBe(p0.x);
    expect(p1.y % 12).toBe(0);
    expect(p1.y - p0.y).toBeGreaterThan(0);
    expect(p1.y - p0.y).toBeLessThanOrEqual(12);
    await page.keyboard.press('ArrowRight');
    const p2 = await bend(handle);

    expect(p2.y).toBe(p1.y);
    await page.keyboard.press('ArrowRight');
    const p3 = await bend(handle);

    expect(p3).toEqual({ x: p2.x + 12, y: p1.y });
    await page.keyboard.press('Shift+ArrowDown');
    const p4 = await bend(handle);

    expect(p4).toEqual({ x: p3.x, y: p3.y + 48 });
    await page.keyboard.press('Shift+ArrowLeft');
    const p5 = await bend(handle);

    expect(p5).toEqual({ x: p4.x - 48, y: p4.y });
    expectRightAngled(await lineD(page));
    // серия нажатий на одной ручке это один шаг (SSD-195): одна Undo возвращает излом до серии, повтор в конец
    await undoKey(page);
    await expect.poll(async () => bend(handles(page).first())).toEqual(p0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => bend(handles(page).first())).toEqual(p5);
    // Delete на ручке: удалён только излом
    await handles(page).first().focus();
    await page.keyboard.press('Delete');
    await expect(handles(page)).toHaveCount(0);
    await expect(edges(page)).toHaveCount(1);
    expect(await nodes(page).count()).toBe(2);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    // второй Delete: фокус на связи, связь выделена — штатное удаление связи (delete-keys)
    await page.keyboard.press('Delete');
    await expect(edges(page)).toHaveCount(0);
    expect(await nodes(page).count()).toBe(2);
    await undoKey(page);
    await expect(edges(page)).toHaveCount(1);
  });

  test('W5: Backspace на средней ручке из трёх: удалена только она, фокус остаётся на ручке', async ({
    page,
  }) => {
    await openEmptySheet(page);
    await sheetWithBend(page);

    for (const fraction of [0.3, 0.85]) {
      const at = await onLine(page, fraction);

      await page.mouse.dblclick(at.x, at.y);
    }

    await expect(handles(page)).toHaveCount(3);
    const all = await Promise.all([0, 1, 2].map((i) => bend(handles(page).nth(i))));

    await handles(page).nth(1).focus();
    await page.keyboard.press('Backspace');
    await expect(handles(page)).toHaveCount(2);
    expect([await bend(handles(page).nth(0)), await bend(handles(page).nth(1))]).toEqual([
      all[0],
      all[2],
    ]);
    await expect(edges(page)).toHaveCount(1);
    const focused = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset.testid ?? '',
    );

    expect(focused).toBe('canvas-waypoint');
    // ещё Delete — снова только излом
    await page.keyboard.press('Delete');
    await expect(handles(page)).toHaveCount(1);
    await expect(edges(page)).toHaveCount(1);
  });

  test('W8: сквозной сценарий — добавить, перетащить, удалить (Delete и двойной щелчок), отменить, повторить, сохранить, перезагрузить: изломы на месте', async ({
    page,
  }) => {
    recordDialogs(page);
    await startPersistent(page, { isAutosaveOn: true });
    await sheetWithBend(page);
    // второй излом на другом отрезке
    const at = await onLine(page, 0.3);

    await page.mouse.dblclick(at.x, at.y);
    await expect(handles(page)).toHaveCount(2);
    // перетащить первую ручку
    const first = handles(page).nth(0);
    const from = await bend(first);
    const other = await bend(handles(page).nth(1));
    const zoom = await edgePath(page).evaluate(
      (element) => (element as unknown as SVGPathElement).getScreenCTM()!.a,
    );
    const point = await centre(first);

    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + 60, point.y + 36, { steps: 8 });
    await page.mouse.up();
    // ожидание: сетка 12, излом в ближайшей клетке к указателю (сдвиг мыши делится на масштаб листа)
    const cell = (value: number) => Math.round(value / 12) * 12;
    const dragged = { x: cell(from.x + 60 / zoom), y: cell(from.y + 36 / zoom) };

    expect(
      await bend(handles(page).nth(0)),
      'перетащенный излом встал в клетку у указателя',
    ).toEqual(dragged);
    expect(await bend(handles(page).nth(1)), 'второй излом не двигался').toEqual(other);
    const pair = [dragged, other];

    // удалить вторую ручку клавишей Delete
    await handles(page).nth(1).focus();
    await page.keyboard.press('Delete');
    await expect(handles(page)).toHaveCount(1);
    expect(await bend(handles(page).first())).toEqual(dragged);
    // удалить первую двойным щелчком по ручке
    const goneCentre = await centre(handles(page).first());

    await page.mouse.dblclick(goneCentre.x, goneCentre.y);
    await expect(handles(page)).toHaveCount(0);
    await expect(edges(page)).toHaveCount(1);
    expect(await nodes(page).count()).toBe(2);
    // отменить оба удаления
    await undoKey(page);
    await expect(handles(page)).toHaveCount(1);
    await undoKey(page);
    await expect(handles(page)).toHaveCount(2);
    // повторить оба и снова отменить: история ходит туда и обратно без потерь
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(handles(page)).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(handles(page)).toHaveCount(0);
    await undoKey(page);
    await undoKey(page);
    await expect(handles(page)).toHaveCount(2);
    const now = [await bend(handles(page).nth(0)), await bend(handles(page).nth(1))];

    expect(now, 'после отмены изломы там же, где были').toEqual(pair);
    // сохранить и перезагрузить
    await expectState(page, 'saved', 10000);
    await reloadAndReopen(page);
    const on = await onLine(page, 0.1);

    await page.mouse.click(on.x, on.y);
    await expect(handles(page)).toHaveCount(2);
    expect([await bend(handles(page).nth(0)), await bend(handles(page).nth(1))]).toEqual(pair);
    expectRightAngled(await lineD(page));
  });
});

for (const [locale, word] of [
  ['ru-RU', /Излом|излом/],
  ['uk-UA', /Злам|злам/],
] as const) {
  test.describe(`Имя ручки излома, ${locale}`, () => {
    test.use({ locale });
    test(`W6: доступное имя ручки на ${locale} — по-своему, с номером и числом`, async ({
      page,
    }) => {
      await openEmptySheet(page);
      await sheetWithBend(page);
      const at = await onLine(page, 0.3);

      await page.mouse.dblclick(at.x, at.y);
      await expect(handles(page)).toHaveCount(2);
      const names = await handles(page).evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('aria-label') ?? ''),
      );

      expect(names[0]).toMatch(word);
      expect(names[0]).toMatch(/1\D+2/);
      expect(names[1]).toMatch(/2\D+2/);

      for (const name of names) {
        expect(name).not.toMatch(/Bend|editor\./);
      }

      await expect(page.getByRole('button', { name: names[1] })).toHaveCount(1);
    });
  });
}
