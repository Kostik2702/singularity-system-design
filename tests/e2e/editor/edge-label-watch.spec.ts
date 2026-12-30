/// <reference lib="dom" />
// SSD-427: размер подписи не устаревает у связи, ставшей выделенной, и после смены текста или шрифта.
// Ожидание — геометрия: заготовки излома у выделенной связи не пересекаются с подписью по её ТЕКУЩЕМУ размеру.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { blank, connect, edges, openEmptySheet, place, byTestId } from './support';

function ghosts(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint-ghost');
}

function labelOf(page: Page): Locator {
  return byTestId(page, 'canvas-edge-label').first();
}

const LONG =
  'Очень длинное имя связи, которое обязано перенестись на несколько строк внутри подписи, чтобы она выросла в высоту';

type Box = { x: number; y: number; width: number; height: number };

function overlap(left: Box, right: Box) {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  );
}

test.use({ locale: 'en-US' });

async function twoNodes(page: Page): Promise<void> {
  await openEmptySheet(page);
  const first = await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
  const second = await place(page, { type: 'database', name: 'Beta', x: 700, y: 520 });

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  await blank(page);
}

async function selectEdge(page: Page): Promise<void> {
  const measured = await edges(page)
    .first()
    .locator('.react-flow__edge-path')
    .first()
    .evaluate((element) => {
      const path = element as unknown as SVGPathElement;
      const matrix = path.getScreenCTM()!;
      const point = path.getPointAtLength(path.getTotalLength() * 0.2);

      return {
        x: point.x * matrix.a + point.y * matrix.c + matrix.e,
        y: point.x * matrix.b + point.y * matrix.d + matrix.f,
      };
    });

  await page.mouse.click(measured.x, measured.y);
  await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
}

async function expectGhostsClear(page: Page, what: string): Promise<Box> {
  await expect(ghosts(page)).toHaveCount(3);
  const labelBox = (await labelOf(page).boundingBox())!;

  for (let i = 0; i < 3; i++) {
    const ghostBox = (await ghosts(page).nth(i).boundingBox())!;

    expect(
      overlap(ghostBox, labelBox),
      `${what}: заготовка ${i} не под подписью ${JSON.stringify(labelBox)}`,
    ).toBe(false);
  }

  return labelBox;
}

test.describe('SSD-427 размер подписи и заготовки изломов', () => {
  test('W1: имя заменено, связь снята, выделена снова — заготовки обходят подпись нового размера', async ({
    page,
  }) => {
    await twoNodes(page);
    const small = await (async () => {
      await selectEdge(page);

      return expectGhostsClear(page, 'до переименования');
    })();

    await byTestId(page, 'inspector-name').fill(LONG);
    await expect(labelOf(page)).toHaveText(LONG);
    await blank(page);
    await expect(ghosts(page)).toHaveCount(0);
    await selectEdge(page);
    const big = await expectGhostsClear(page, 'после переименования и выделения');

    expect(big.height, 'контроль: подпись выросла в высоту').toBeGreaterThan(small.height * 2);
  });

  test('W2: имя меняется ВНЕ выделения (отмена и повтор при снятой связи) — заготовки по новому размеру', async ({
    page,
  }) => {
    await twoNodes(page);
    await selectEdge(page);
    await byTestId(page, 'inspector-name').fill(LONG);
    await expect(labelOf(page)).toHaveText(LONG);
    await blank(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'false');
    await expect(labelOf(page)).not.toHaveText(LONG);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(labelOf(page)).toHaveText(LONG);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'false');
    await selectEdge(page);
    const big = await expectGhostsClear(page, 'имя сменено без выделения');

    expect(big.height, 'контроль: подпись многострочная').toBeGreaterThan(40);
  });

  for (const when of ['пока связь выделена', 'пока связь снята, затем выделена'] as const) {
    test(`W3: размер подписи меняется без смены текста (стиль) — ${when}`, async ({ page }) => {
      await twoNodes(page);
      await selectEdge(page);
      await byTestId(page, 'inspector-name').fill(LONG);
      await expect(labelOf(page)).toHaveText(LONG);

      if (when === 'пока связь снята, затем выделена') {
        await blank(page);
      }

      const before = (await labelOf(page).boundingBox())!;

      await page.addStyleTag({
        content: '[data-testid=canvas-edge-label]{font-size:22px !important}',
      });
      await expect
        .poll(async () => (await labelOf(page).boundingBox())!.height, 'контроль: подпись выросла')
        .toBeGreaterThan(before.height * 1.3);

      if (when === 'пока связь снята, затем выделена') {
        await selectEdge(page);
      }

      // ждём, пока наблюдатель размера успеет сработать (кадры), затем меряем заготовки
      await page.evaluate(
        () =>
          new Promise<void>((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
      );
      await expectGhostsClear(page, `стиль, ${when}`);
    });
  }

  test('W5: подпись без наблюдателя (связь не выделена) меняет размер стилем, затем связь выделена — размер свежий', async ({
    page,
  }) => {
    await twoNodes(page);
    await selectEdge(page);
    await byTestId(page, 'inspector-name').fill(LONG);
    await blank(page);
    // имя переустанавливается при снятой связи: эффект подписи идёт заново уже без наблюдателя
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(labelOf(page)).toHaveText(LONG);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'false');
    const before = (await labelOf(page).boundingBox())!;

    await page.addStyleTag({
      content: '[data-testid=canvas-edge-label]{font-size:22px !important}',
    });
    await expect
      .poll(async () => (await labelOf(page).boundingBox())!.height, 'контроль: подпись выросла')
      .toBeGreaterThan(before.height * 1.3);
    await selectEdge(page);
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    await expectGhostsClear(page, 'стиль при снятой связи, затем выделение');
  });
});
