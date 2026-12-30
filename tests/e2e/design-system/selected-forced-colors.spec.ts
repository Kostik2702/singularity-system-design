/// <reference lib="dom" />
// SSD-927: выбранное и цель связи в режиме высокой контрастности (`forced-colors: active`), варианты 32А и 1А из 33А.
// Сценарии S-1…S-7 тикета, строка Examples - свой тест. Системный цвет берётся у образца в том же контейнере, что и
// элемент (`Highlight` полупрозрачный и внутри листа иной). Что под буквами заливка, а не подложка цвета окна, видно
// только по точкам снимка: вычисленный стиль подложку не показывает.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openEmptySheet, place, selectNode, byTestId } from '@tests/e2e/editor/support';
import { THEMES, item, openGallery, tabTo, type Theme } from './support';

const SCALE = 2;

test.use({ locale: 'en-US', deviceScaleFactor: SCALE });

type System = 'Highlight' | 'HighlightText' | 'Canvas' | 'CanvasText' | 'GrayText';

async function forceColors(page: Page, theme: Theme): Promise<void> {
  await page.emulateMedia({ forcedColors: 'active', colorScheme: theme });
  expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
}

/** Вычисленный системный цвет у образца в контейнере элемента. */
function sys(near: Locator, name: System): Promise<string> {
  return near.evaluate((node, color) => {
    const one = document.createElement('i');

    one.style.cssText = 'position:absolute;forced-color-adjust:none';
    one.style.backgroundColor = color;
    node.parentElement!.append(one);
    const got = getComputedStyle(one).backgroundColor;

    one.remove();

    return got;
  }, name);
}

function styleOf(element: Locator, pseudo?: string) {
  return element.evaluate((node, pseudoElement) => {
    const style = getComputedStyle(node, pseudoElement);

    return {
      color: style.color,
      background: style.backgroundColor,
      border: style.borderTopColor,
      borderWidth: style.borderTopWidth,
      outline:
        style.outlineStyle === 'none' ? 'none' : `${style.outlineStyle} ${style.outlineWidth}`,
      outlineColor: style.outlineColor,
      outlineOffset: style.outlineOffset,
      shadow: style.boxShadow,
      opacity: style.opacity,
    };
  }, pseudo);
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function boxOf(element: Locator): Promise<Rect> {
  return (await element.boundingBox())!;
}

/** Прямоугольник самих букв (не коробки элемента). */
function textBox(element: Locator): Promise<Rect> {
  return element.evaluate((node) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode();

    while (text && !text.textContent!.trim()) {
      text = walker.nextNode();
    }

    const range = document.createRange();

    range.selectNodeContents(text!);
    const rect = range.getBoundingClientRect();

    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
}

type Rgb = [number, number, number];
interface Shot {
  /** Самый частый цвет прямоугольника. */
  main(rect: Rect): Promise<Rgb>;
  /** Цвет точки, координаты страницы в px. */
  at(x: number, y: number): Promise<Rgb>;
}

/** Снимок страницы, разобранный в самой странице. */
async function shoot(page: Page): Promise<Shot> {
  const png = (await page.screenshot({ animations: 'disabled', caret: 'hide' })).toString('base64');
  const read = (rect: Rect) =>
    page.evaluate(
      async ([data, box, scale]) => {
        const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const canvas = document.createElement('canvas');

        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d', { willReadFrequently: true })!;

        context.drawImage(image, 0, 0);
        const width = Math.max(1, Math.floor(box.width * scale));
        const height = Math.max(1, Math.floor(box.height * scale));
        const px = context.getImageData(
          Math.floor(box.x * scale),
          Math.floor(box.y * scale),
          width,
          height,
        ).data;
        const count = new Map<string, number>();

        for (let i = 0; i < px.length; i += 4) {
          const key = `${px[i]},${px[i + 1]},${px[i + 2]}`;

          count.set(key, (count.get(key) ?? 0) + 1);
        }

        const [top] = [...count].sort((left, right) => right[1] - left[1])[0]!;

        return top.split(',').map(Number) as [number, number, number];
      },
      [png, rect, SCALE] as const,
    );

  return {
    main: read,
    at: (x, y) => read({ x, y, width: 1 / SCALE, height: 1 / SCALE }),
  };
}

function near(left: Rgb, right: Rgb) {
  return left.every((channel, i) => Math.abs(channel - right[i]!) <= 8);
}

function rgbOf(css: string) {
  return css
    .match(/\d+(\.\d+)?/g)!
    .slice(0, 3)
    .map(Number) as Rgb;
}

/**
 * Залит `Highlight`, буквы каждого из `texts` цвета `HighlightText`, а за буквами та же заливка, что и по всему
 * элементу, не цвет окна.
 */
async function expectFilled(page: Page, box: Locator, texts: Locator[]) {
  const [fill, ink, window] = await Promise.all([
    sys(box, 'Highlight'),
    sys(box, 'HighlightText'),
    sys(box, 'Canvas'),
  ]);

  await expect.poll(async () => (await styleOf(box)).background).toBe(fill);

  for (const text of texts) {
    await expect.poll(async () => (await styleOf(text)).color).toBe(ink);
  }

  const shot = await shoot(page);
  const whole = await shot.main(await boxOf(box));

  expect(near(whole, rgbOf(window)), `элемент залит, а не цвета окна: ${whole}`).toBe(false);

  for (const text of texts) {
    const under = await shot.main(await textBox(text));

    expect(near(under, whole), `за буквами заливка: ${under} против ${whole}`).toBe(true);
  }
}

async function expectRing(box: Locator, color: System) {
  const want = await sys(box, color);

  await expect
    .poll(async () => {
      const style = await styleOf(box);

      return [style.outline, style.outlineColor];
    })
    .toEqual(['solid 2px', want]);
}

async function away(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

// ---------------- места в приложении ----------------

function wrapperOf(page: Page, node: Locator) {
  return page.locator('.react-flow__node').filter({ has: node });
}

async function openExport(page: Page, theme: Theme) {
  await openEmptySheet(page);
  await forceColors(page, theme);
  await byTestId(page, 'btn-export').click();
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
}

function chosenSegment(page: Page) {
  return byTestId(page, 'export-scope').locator('[aria-checked=true]');
}

function otherSegment(page: Page) {
  return byTestId(page, 'export-scope').locator('[aria-checked=false]');
}

function circleOf(control: Locator) {
  return control.locator(':scope > span').first();
}

function dotOf(control: Locator) {
  return circleOf(control).locator('span');
}

async function openRow(page: Page, theme: Theme) {
  await openEmptySheet(page);
  await forceColors(page, theme);
  const wrap = byTestId(page, 'schema-item').and(page.locator('[data-active=true]'));
  const row = wrap.locator('button[aria-current=true]');

  return {
    row,
    name: row.locator('span[title]'),
    icon: row.locator('svg'),
    rename: wrap.getByRole('button', { name: 'Rename' }),
    remove: wrap.getByRole('button', { name: /delete/i }),
  };
}

type Row = Awaited<ReturnType<typeof openRow>>;

async function expectRow(page: Page, row: Row, buttons: Locator[] = [row.rename, row.remove]) {
  await expectFilled(page, row.row, [row.name]);
  const ink = await sys(row.row, 'HighlightText');

  expect((await styleOf(row.icon)).color, 'значок листа').toBe(ink);
  const shot = await shoot(page);
  const fill = await shot.main(await boxOf(row.row));

  for (const button of buttons) {
    await expect.poll(async () => (await styleOf(button)).color).toBe(ink);
    const style = await styleOf(button);

    expect(style.border, 'рамка кнопки').toBe(ink);
    expect(style.opacity).toBe('1');
    const under = await shot.main(await boxOf(button));

    expect(near(under, fill), `под значком кнопки заливка: ${under} против ${fill}`).toBe(true);
  }
}

/** Тени нет: `none` или только прозрачные слои нулевого размера (так Tailwind пишет `shadow-none`). */
function noShadow(css: string) {
  return css.replaceAll('rgba(0, 0, 0, 0) 0px 0px 0px 0px', '').replace(/[,\s]|none/g, '') === '';
}

async function expectNode(page: Page, node: Locator, note: boolean) {
  const texts = note
    ? [node.locator(':scope > span').first()]
    : [
        node.getByTestId('canvas-node-name'),
        node.locator(':scope > span').nth(1).locator('span').nth(1),
      ];

  await expectFilled(page, node, texts);
  const [fill, ink] = [await sys(node, 'Highlight'), await sys(node, 'HighlightText')];
  const style = await styleOf(node);

  expect(style.border, 'рамка узла').toBe(fill);
  expect(noShadow(style.shadow), `каймы цвета темы нет: ${style.shadow}`).toBe(true);

  if (note) {
    return;
  }

  const tile = node.locator(':scope > span').first();

  expect((await styleOf(tile)).color, 'значок типа').toBe(ink);
  expect((await styleOf(tile)).background, 'плитка типа без своего фона').toBe('rgba(0, 0, 0, 0)');
  expect((await styleOf(tile.locator('svg'))).color).toBe(ink);
}

async function openNode(page: Page, theme: Theme, type: 'service' | 'external' | 'note') {
  await openEmptySheet(page);
  const node = await place(page, { type, name: 'Alpha', x: 400, y: 250 });

  await forceColors(page, theme);
  await selectNode(page, node);
  await away(page);

  return node;
}

for (const theme of THEMES) {
  test.describe(`высокая контрастность, палитра ${theme}`, () => {
    for (const state of ['без мыши и фокуса', 'под мышью', 'в фокусе'] as const) {
      test(`S-1 отрезок переключателя, ${state}: залит, название читается`, async ({ page }) => {
        await openExport(page, theme);
        const segment = chosenSegment(page);

        await away(page);

        if (state === 'под мышью') {
          await segment.hover();
        }

        if (state === 'в фокусе') {
          await tabTo(page, segment);
        }

        await expectFilled(page, segment, [segment]);

        if (state === 'в фокусе') {
          await expectRing(segment, 'Highlight');
        }
      });

      test(`S-1 строка открытой схемы, ${state}: название, значок и обе кнопки на заливке`, async ({
        page,
      }) => {
        const row = await openRow(page, theme);

        await away(page);

        if (state === 'под мышью') {
          await row.name.hover();
        }

        if (state === 'в фокусе') {
          await tabTo(page, row.row);
        }

        await expectRow(page, row);

        if (state === 'в фокусе') {
          await expectRing(row.row, 'Highlight');
        }
      });

      test(`S-1 обычный узел, ${state}: название, ключ и значок типа на заливке`, async ({
        page,
      }) => {
        const node = await openNode(page, theme, 'service');

        if (state === 'под мышью') {
          await node.hover();
        }

        if (state === 'в фокусе') {
          await tabTo(page, wrapperOf(page, node));
        }

        await expectNode(page, node, false);

        if (state === 'в фокусе') {
          await expectRing(node, 'Highlight');
        }
      });
    }

    test('S-1 строка открытой схемы, мышь на кнопке удаления: значок и рамка кнопки', async ({
      page,
    }) => {
      const row = await openRow(page, theme);

      await row.remove.hover();
      expect(await row.remove.evaluate((element) => element.matches(':hover'))).toBe(true);
      await expectRow(page, row);
    });

    test('S-1 строка открытой схемы, кнопка переименования в фокусе: рамка фокуса 2 px', async ({
      page,
    }) => {
      const row = await openRow(page, theme);

      await away(page);
      await tabTo(page, row.rename);
      await expectRow(page, row);
      await expectRing(row.rename, 'HighlightText');
    });

    test('S-1 внешний узел: залит, в просветах пунктирной рамки лист', async ({ page }) => {
      const node = await openNode(page, theme, 'external');

      await expectNode(page, node, false);
      expect(await node.evaluate((element) => getComputedStyle(element).borderTopStyle)).toBe(
        'dashed',
      );
      const box = await boxOf(node);
      const shot = await shoot(page);
      const fill = await shot.main(box);
      const window = rgbOf(await sys(node, 'Canvas'));
      const seen: Rgb[] = [];

      for (let x = box.x + 16; x < box.x + box.width - 16; x += 1) {
        seen.push(await shot.at(x, box.y + 0.25));
      }

      expect(
        seen.some((color) => near(color, fill)),
        'штрихи цвета заливки',
      ).toBe(true);
      expect(
        seen.some((color) => near(color, window)),
        'просветы с листом',
      ).toBe(true);
    });

    test('S-1 заметка: залита, текст читается', async ({ page }) => {
      const node = await openNode(page, theme, 'note');

      await expectNode(page, node, true);
    });

    for (const state of ['без мыши и фокуса', 'под мышью', 'в фокусе', 'не выбрана'] as const) {
      const chosen = state !== 'не выбрана';

      test(`S-2 карточка формата, ${state}: ${chosen ? 'рамка 2 px и точка Highlight' : 'рамка 1 px, точки нет'}`, async ({
        page,
      }) => {
        await openExport(page, theme);
        const selected = byTestId(page, 'export-dialog').locator(
          '[role=radio][aria-checked=true][data-testid^=export-format]',
        );
        const others = byTestId(page, 'export-dialog').locator(
          '[role=radio][aria-checked=false][data-testid^=export-format]',
        );
        const target = chosen ? selected : others.first();

        await away(page);

        if (state === 'под мышью') {
          await target.hover();
        }

        if (state === 'в фокусе') {
          await tabTo(page, target);
        }

        if (chosen) {
          const fill = await sys(target, 'Highlight');

          await expect.poll(async () => (await styleOf(target)).border).toBe(fill);
          expect((await styleOf(target)).borderWidth).toBe('2px');
          expect((await styleOf(circleOf(target))).border, 'кружок').toBe(fill);
          expect((await styleOf(dotOf(target))).background, 'точка').toBe(fill);
          const dotBox = await boxOf(dotOf(target));
          const shot = await shoot(page);

          expect(
            near(await shot.main(dotBox), rgbOf(await sys(target, 'Canvas'))),
            'точка нарисована',
          ).toBe(false);
          const plain = await styleOf(others.first());
          const own = await styleOf(target);

          expect([own.background, own.color]).toEqual([plain.background, plain.color]);
        } else {
          expect((await styleOf(target)).borderWidth).toBe('1px');
          expect((await styleOf(target)).border).not.toBe(await sys(target, 'Highlight'));
          await expect(dotOf(target)).toHaveCount(0);
        }

        if (state === 'в фокусе') {
          await expectRing(target, 'Highlight');
          expect((await styleOf(target)).outlineOffset).toBe('1px');
        }
      });
    }

    for (const what of [
      'выбранная карточка',
      'невыбранная карточка',
      'выбранный отрезок',
      'невыбранный отрезок',
    ]) {
      test(`S-3 запись задержана, ${what}: по G-6`, async ({ page }) => {
        await openExport(page, theme);
        const checked = what.startsWith('выбранн');
        const isCard = what.endsWith('карточка');

        const pickTarget = () => {
          if (isCard) {
            return byTestId(page, 'export-dialog')
              .locator(`[role=radio][aria-checked=${checked}][data-testid^=export-format]`)
              .first();
          }

          if (checked) {
            return chosenSegment(page);
          }

          return otherSegment(page);
        };

        const target = pickTarget();

        await away(page);
        const before = await styleOf(target);

        await page.evaluate(() => window.__SSD_TEST__!.setDelay(60_000));
        await byTestId(page, 'export-run').click();
        await page.mouse.move(0, 0);
        await expect(target).toBeDisabled();
        const gray = await sys(target, 'GrayText');
        const fill = await sys(target, 'Highlight');

        if (isCard && checked) {
          await expect.poll(async () => (await styleOf(target)).opacity).toBe('1');
          const style = await styleOf(target);

          expect([style.border, style.borderWidth]).toEqual([gray, '2px']);
          expect((await styleOf(circleOf(target))).border).toBe(gray);
          expect((await styleOf(dotOf(target))).background).toBe(gray);
        } else if (isCard) {
          await expect(dotOf(target)).toHaveCount(0);
          await expect.poll(async () => (await styleOf(target)).opacity).toBe('0.5');
          const style = await styleOf(target);

          expect([style.borderWidth, style.outline]).toEqual([before.borderWidth, 'none']);
          expect(style.border).not.toBe(fill);
        } else if (checked) {
          await expect.poll(async () => (await styleOf(target)).opacity).toBe('1');
          const style = await styleOf(target);

          expect([style.outline, style.outlineColor]).toEqual(['solid 1px', gray]);
          expect(style.outlineOffset).toBe('-1px');
          expect(style.background).not.toBe(fill);
          const box = await boxOf(target);
          const shot = await shoot(page);

          expect(
            near(await shot.main(box), rgbOf(await sys(target, 'Canvas'))),
            'заливки нет',
          ).toBe(true);
          const edge: Rgb[] = [];

          for (const offset of [0, 0.5, 1]) {
            edge.push(await shot.at(box.x + box.width / 2, box.y + offset));
          }

          expect(
            edge.some((color) => near(color, rgbOf(gray))),
            `рамка по краю: ${edge.join(' / ')} против ${gray}`,
          ).toBe(true);
        } else {
          await expect.poll(async () => (await styleOf(target)).opacity).toBe('0.5');
          expect((await styleOf(target)).outline).toBe('none');
        }
      });
    }

    for (const action of [
      'список только что открыли',
      'нажали стрелку вниз',
      'навели мышь на последний пункт',
    ]) {
      test(`S-4 открытый список, ${action}: залит один пункт, галочка у текущего`, async ({
        page,
      }) => {
        const node = await openNode(page, theme, 'service');

        await selectNode(page, node);
        await byTestId(page, 'inspector-type').focus();
        await page.keyboard.press('Enter');
        const options = page.getByRole('option');
        const current = options.filter({ hasText: /^Service$/ });

        await expect(current).toHaveAttribute('data-highlighted', '');
        let lit = current;

        if (action === 'нажали стрелку вниз') {
          await page.keyboard.press('ArrowDown');
          const names = await options.allTextContents();

          lit = options.nth(names.indexOf('Service') + 1);
        }

        if (action === 'навели мышь на последний пункт') {
          lit = options.last();
          await lit.hover();
        }

        await expect(lit).toHaveAttribute('data-highlighted', '');
        await expectFilled(page, lit, [lit.locator('span').first()]);
        const fill = await sys(lit, 'Highlight');
        const backgrounds = await options.evaluateAll((elements) =>
          elements.map((element) => getComputedStyle(element).backgroundColor),
        );

        expect(backgrounds.filter((background) => background === fill)).toHaveLength(1);
        await expect(page.locator('[role=option] svg')).toHaveCount(1);
        const mark = (await styleOf(current.locator('svg'))).color;

        if (action === 'список только что открыли') {
          expect(mark).toBe(await sys(lit, 'HighlightText'));
        } else {
          expect(mark, 'цвет текста списка').toBe((await styleOf(current)).color);
        }
      });
    }

    test('S-5 цель связи: рамка 4 px внутри границ, точки поверх; отпустили - рамки нет', async ({
      page,
    }) => {
      await openEmptySheet(page);
      const picked = await place(page, { type: 'client', name: 'Picked', x: 150, y: 100 });
      const focused = await place(page, { type: 'cache', name: 'Focused', x: 550, y: 100 });
      const goal = await place(page, { type: 'service', name: 'Goal', x: 350, y: 280 });
      const source = await place(page, { type: 'database', name: 'Source', x: 150, y: 450 });

      await forceColors(page, theme);
      await selectNode(page, picked);
      await tabTo(page, wrapperOf(page, focused));
      await expectRing(focused, 'Highlight');
      expect((await styleOf(focused)).outlineOffset).toBe('2px');
      // нажатие мышью на точку соединения уносит фокус с узла, поэтому рамку фокуса смотрят до того
      await source.hover();
      const sourceBox = await boxOf(source.locator('.react-flow__handle-right'));
      const goalBox = await boxOf(goal);

      expect(goalBox.width, 'масштаб 100 %').toBe(
        await goal.evaluate((element) => (element as HTMLElement).offsetWidth),
      );
      await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
      await page.mouse.down();
      // указатель над узлом, в стороне от названия
      await page.mouse.move(goalBox.x + goalBox.width - 24, goalBox.y + goalBox.height - 10, {
        steps: 10,
      });
      await expect(goal).toHaveAttribute('data-connect-target', 'true');
      const fill = await sys(goal, 'Highlight');

      await expect.poll(async () => (await styleOf(goal, '::before')).borderWidth).toBe('4px');
      expect((await styleOf(goal, '::before')).border).toBe(fill);

      for (const locator of await goal.locator('.react-flow__handle').all()) {
        await expect.poll(async () => (await styleOf(locator)).opacity).toBe('1');
      }

      const window = rgbOf(await sys(goal, 'Canvas'));
      const line = rgbOf(await sys(goal, 'CanvasText'));
      const shot = await shoot(page);
      // краска рамки: `Highlight` узла поверх цвета окна
      const alpha = Number(fill.match(/\d+(\.\d+)?/g)![3] ?? 1);
      const lit = rgbOf(fill).map((channel, i) =>
        Math.round(channel * alpha + window[i]! * (1 - alpha)),
      ) as Rgb;
      // в четверти стороны, в стороне от точки соединения
      const x = goalBox.x + goalBox.width / 4;
      const y = goalBox.y + goalBox.height / 4;

      for (const [side, fromX, fromY, dx, dy] of [
        ['сверху', x, goalBox.y, 0, 1],
        ['снизу', x, goalBox.y + goalBox.height - 0.5, 0, -1],
        ['слева', goalBox.x, y, 1, 0],
        ['справа', goalBox.x + goalBox.width - 0.5, y, -1, 0],
      ] as const) {
        for (const offset of [1, 2.5]) {
          expect(
            near(await shot.at(fromX + dx * offset, fromY + dy * offset), lit),
            `${side}: рамка на ${offset} px внутрь: ${await shot.at(fromX + dx * offset, fromY + dy * offset)} против ${lit}; узел ${JSON.stringify(goalBox)}`,
          ).toBe(true);
        }

        expect(
          near(await shot.at(fromX + dx * 6, fromY + dy * 6), window),
          `${side}: дальше 4 px окно`,
        ).toBe(true);
        expect(
          near(await shot.at(fromX - dx * 2, fromY - dy * 2), lit),
          `${side}: снаружи рамки нет`,
        ).toBe(false);
      }

      const name = await shot.main(await textBox(goal.getByTestId('canvas-node-name')));

      expect(near(name, window), 'под текстом цвет окна').toBe(true);

      for (const side of ['top', 'right', 'bottom', 'left']) {
        const box = await boxOf(goal.locator(`.react-flow__handle-${side}`));
        const [centerX, centerY] = [box.x + box.width / 2, box.y + box.height / 2];

        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          expect(
            near(await shot.at(centerX + dx * 5, centerY + dy * 5), line),
            `${side}: обводка ${dx},${dy}`,
          ).toBe(true);
          expect(
            near(await shot.at(centerX + dx * 2, centerY + dy * 2), window),
            `${side}: внутри ${dx},${dy}`,
          ).toBe(true);
        }
      }

      await expectFilled(page, picked, [picked.getByTestId('canvas-node-name')]);
      const empty = { x: goalBox.x + 400, y: goalBox.y + 200 };

      await page.mouse.move(empty.x, empty.y, { steps: 8 });
      await page.mouse.up();
      await expect(page.locator('[data-connect-target=true]')).toHaveCount(0);
      const frames = await page
        .getByTestId('canvas-node')
        .evaluateAll((elements) =>
          elements.map((element) => getComputedStyle(element, '::before').content),
        );

      expect(frames).toEqual(['none', 'none', 'none', 'none']);
    });

    for (const app of THEMES) {
      test(`S-6 тема приложения ${app}: фокус Highlight, точки цвета окна с обводкой текста`, async ({
        page,
      }) => {
        await openEmptySheet(page);
        await byTestId(page, 'btn-settings').click();
        await byTestId(page, 'settings-theme')
          .getByRole('radio', { name: app === 'dark' ? 'Dark' : 'Light' })
          .click();
        await byTestId(page, 'settings-done').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', app);
        const picked = await place(page, { type: 'service', name: 'Picked', x: 200, y: 200 });
        const hovered = await place(page, { type: 'cache', name: 'Hovered', x: 550, y: 200 });

        await forceColors(page, theme);
        await selectNode(page, picked);
        await tabTo(page, wrapperOf(page, picked));
        await hovered.hover();
        await expectRing(picked, 'Highlight');

        for (const node of [picked, hovered]) {
          const [window, line] = [await sys(node, 'Canvas'), await sys(node, 'CanvasText')];
          const points = node.locator('.react-flow__handle');

          await expect(points).toHaveCount(4);

          for (const locator of await points.all()) {
            await expect
              .poll(async () => {
                const style = await styleOf(locator);

                return [style.background, style.border, style.opacity];
              })
              .toEqual([window, line, '1']);
          }
        }
      });
    }
  });
}

// ---------------- S-7: места те же ----------------

/** Прямоугольники элементов и их букв. */
function rects(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((elements) =>
    elements.map((element) => {
      const of = (rect: DOMRect) =>
        [rect.x, rect.y, rect.width, rect.height].map((value) => Math.round(value * 100) / 100);
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const texts: number[][] = [];

      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const range = document.createRange();

        range.selectNodeContents(node);
        texts.push(of(range.getBoundingClientRect()));
      }

      return { box: of(element.getBoundingClientRect()), texts };
    }),
  );
}

async function expectSamePlaces(page: Page, selector: string, atLeast: number) {
  await page.emulateMedia({ forcedColors: 'none' });
  const before = await rects(page, selector);

  expect(before.length).toBeGreaterThanOrEqual(atLeast);
  await page.emulateMedia({ forcedColors: 'active' });
  expect(await rects(page, selector)).toEqual(before);
  await page.emulateMedia({ forcedColors: 'none' });
  expect(await rects(page, selector)).toEqual(before);
}

test('S-7 галерея: прямоугольники в режиме и вне его равны', async ({ page }) => {
  await openGallery(page, 'dark');
  await expect(item(page, 'RadioCard / normal')).toBeVisible();
  await expectSamePlaces(
    page,
    ['SegmentedControl', 'RadioCard', 'ListItem']
      .map((component) => `[data-gallery-item^="${component} / "] button`)
      .join(', '),
    20,
  );
});

test('S-7 окно экспорта: прямоугольники в режиме и вне его равны', async ({ page }) => {
  await openEmptySheet(page);
  await byTestId(page, 'btn-export').click();
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  await away(page);
  await expectSamePlaces(
    page,
    '[data-testid=export-dialog] [role=radio], [data-testid=export-folder]',
    6,
  );
});

test('S-7 лист со списком схем, узел выбран и ведут связь: прямоугольники равны', async ({
  page,
}) => {
  await openEmptySheet(page);
  const picked = await place(page, { type: 'client', name: 'Picked', x: 150, y: 100 });
  const goal = await place(page, { type: 'service', name: 'Goal', x: 450, y: 280 });
  const source = await place(page, { type: 'note', name: 'Memo', x: 150, y: 450 });
  const from = await place(page, { type: 'database', name: 'Source', x: 150, y: 300 });

  await selectNode(page, picked);
  await from.hover();
  const sourceBox = await boxOf(from.locator('.react-flow__handle-right'));
  const goalBox = await boxOf(goal);

  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(goalBox.x + goalBox.width / 2, goalBox.y + goalBox.height / 2, {
    steps: 10,
  });
  await expect(goal).toHaveAttribute('data-connect-target', 'true');
  await expect(source).toBeVisible();
  await expectSamePlaces(
    page,
    '[data-testid=canvas-node], [data-testid=canvas-node] .react-flow__handle, [data-testid=schema-item] button',
    4 + 12 + 3, // у заметки точек нет
  );
});

test('S-7 открытый список типов: прямоугольники равны', async ({ page }) => {
  await openEmptySheet(page);
  const node = await place(page, { type: 'service', name: 'Alpha', x: 400, y: 250 });

  await selectNode(page, node);
  await byTestId(page, 'inspector-type').click();
  await expect(page.getByRole('option').first()).toBeVisible();
  await expectSamePlaces(page, '[role=option], [role=listbox]', 4);
});
