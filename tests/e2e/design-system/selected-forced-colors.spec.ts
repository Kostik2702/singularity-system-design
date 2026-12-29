/// <reference lib="dom" />
// SSD-927: выбранное и цель связи в режиме высокой контрастности (`forced-colors: active`), варианты 32А и 1А из 33А.
// Сценарии S-1…S-7 тикета, строка Examples - свой тест. Системный цвет берётся у образца в том же контейнере, что и
// элемент (`Highlight` полупрозрачный и внутри листа иной). Что под буквами заливка, а не подложка цвета окна, видно
// только по точкам снимка: вычисленный стиль подложку не показывает.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openEmptySheet, place, selectNode, tid } from '@tests/e2e/editor/support';
import { THEMES, item, openGallery, tabTo, type Theme } from './support';

const SCALE = 2;

test.use({ locale: 'en-US', deviceScaleFactor: SCALE });

type System = 'Highlight' | 'HighlightText' | 'Canvas' | 'CanvasText' | 'GrayText';

async function forceColors(page: Page, theme: Theme): Promise<void> {
  await page.emulateMedia({ forcedColors: 'active', colorScheme: theme });
  expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
}

/** Вычисленный системный цвет у образца в контейнере элемента. */
const sys = (near: Locator, name: System): Promise<string> =>
  near.evaluate((node, color) => {
    const one = document.createElement('i');

    one.style.cssText = 'position:absolute;forced-color-adjust:none';
    one.style.backgroundColor = color;
    node.parentElement!.append(one);
    const got = getComputedStyle(one).backgroundColor;

    one.remove();

    return got;
  }, name);

const styleOf = (el: Locator, pseudo?: string) =>
  el.evaluate((node, p) => {
    const s = getComputedStyle(node, p);

    return {
      color: s.color,
      bg: s.backgroundColor,
      border: s.borderTopColor,
      borderWidth: s.borderTopWidth,
      outline: s.outlineStyle === 'none' ? 'none' : `${s.outlineStyle} ${s.outlineWidth}`,
      outlineColor: s.outlineColor,
      outlineOffset: s.outlineOffset,
      shadow: s.boxShadow,
      opacity: s.opacity,
    };
  }, pseudo);

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
const boxOf = async (el: Locator): Promise<Rect> => (await el.boundingBox())!;
/** Прямоугольник самих букв (не коробки элемента). */
const textBox = (el: Locator): Promise<Rect> =>
  el.evaluate((node) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode();

    while (text && !text.textContent!.trim()) {
      text = walker.nextNode();
    }

    const range = document.createRange();

    range.selectNodeContents(text!);
    const r = range.getBoundingClientRect();

    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });

type Rgb = [number, number, number];
interface Shot {
  /** Самый частый цвет прямоугольника. */
  main(r: Rect): Promise<Rgb>;
  /** Цвет точки, координаты страницы в px. */
  at(x: number, y: number): Promise<Rgb>;
}

/** Снимок страницы, разобранный в самой странице. */
async function shoot(page: Page): Promise<Shot> {
  const png = (await page.screenshot({ animations: 'disabled', caret: 'hide' })).toString('base64');
  const read = (r: Rect) =>
    page.evaluate(
      async ([data, box, scale]) => {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const canvas = document.createElement('canvas');

        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

        ctx.drawImage(image, 0, 0);
        const w = Math.max(1, Math.floor(box.width * scale));
        const h = Math.max(1, Math.floor(box.height * scale));
        const px = ctx.getImageData(
          Math.floor(box.x * scale),
          Math.floor(box.y * scale),
          w,
          h,
        ).data;
        const count = new Map<string, number>();

        for (let i = 0; i < px.length; i += 4) {
          const key = `${px[i]},${px[i + 1]},${px[i + 2]}`;

          count.set(key, (count.get(key) ?? 0) + 1);
        }

        const [top] = [...count].sort((a, b) => b[1] - a[1])[0]!;

        return top.split(',').map(Number) as [number, number, number];
      },
      [png, r, SCALE] as const,
    );

  return {
    main: read,
    at: (x, y) => read({ x, y, width: 1 / SCALE, height: 1 / SCALE }),
  };
}

const near = (a: Rgb, b: Rgb) => a.every((v, i) => Math.abs(v - b[i]!) <= 8);
const rgbOf = (css: string) =>
  css
    .match(/\d+(\.\d+)?/g)!
    .slice(0, 3)
    .map(Number) as Rgb;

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

  await expect.poll(async () => (await styleOf(box)).bg).toBe(fill);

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
      const s = await styleOf(box);

      return [s.outline, s.outlineColor];
    })
    .toEqual(['solid 2px', want]);
}

const away = async (page: Page) => {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};

// ---------------- места в приложении ----------------

const wrapperOf = (page: Page, node: Locator) =>
  page.locator('.react-flow__node').filter({ has: node });

async function openExport(page: Page, theme: Theme) {
  await openEmptySheet(page);
  await forceColors(page, theme);
  await tid(page, 'btn-export').click();
  await expect(tid(page, 'export-folder')).not.toBeEmpty();
}

const chosenSegment = (page: Page) => tid(page, 'export-scope').locator('[aria-checked=true]');
const otherSegment = (page: Page) => tid(page, 'export-scope').locator('[aria-checked=false]');
const circleOf = (c: Locator) => c.locator(':scope > span').first();
const dotOf = (c: Locator) => circleOf(c).locator('span');

async function openRow(page: Page, theme: Theme) {
  await openEmptySheet(page);
  await forceColors(page, theme);
  const wrap = tid(page, 'schema-item').and(page.locator('[data-active=true]'));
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

async function expectRow(page: Page, r: Row, buttons: Locator[] = [r.rename, r.remove]) {
  await expectFilled(page, r.row, [r.name]);
  const ink = await sys(r.row, 'HighlightText');

  expect((await styleOf(r.icon)).color, 'значок листа').toBe(ink);
  const shot = await shoot(page);
  const fill = await shot.main(await boxOf(r.row));

  for (const b of buttons) {
    await expect.poll(async () => (await styleOf(b)).color).toBe(ink);
    const s = await styleOf(b);

    expect(s.border, 'рамка кнопки').toBe(ink);
    expect(s.opacity).toBe('1');
    const under = await shot.main(await boxOf(b));

    expect(near(under, fill), `под значком кнопки заливка: ${under} против ${fill}`).toBe(true);
  }
}

/** Тени нет: `none` или только прозрачные слои нулевого размера (так Tailwind пишет `shadow-none`). */
const noShadow = (css: string) =>
  css.replaceAll('rgba(0, 0, 0, 0) 0px 0px 0px 0px', '').replace(/[,\s]|none/g, '') === '';

async function expectNode(page: Page, node: Locator, note: boolean) {
  const texts = note
    ? [node.locator(':scope > span').first()]
    : [
        node.getByTestId('canvas-node-name'),
        node.locator(':scope > span').nth(1).locator('span').nth(1),
      ];

  await expectFilled(page, node, texts);
  const [fill, ink] = [await sys(node, 'Highlight'), await sys(node, 'HighlightText')];
  const s = await styleOf(node);

  expect(s.border, 'рамка узла').toBe(fill);
  expect(noShadow(s.shadow), `каймы цвета темы нет: ${s.shadow}`).toBe(true);

  if (note) {
    return;
  }

  const tile = node.locator(':scope > span').first();

  expect((await styleOf(tile)).color, 'значок типа').toBe(ink);
  expect((await styleOf(tile)).bg, 'плитка типа без своего фона').toBe('rgba(0, 0, 0, 0)');
  expect((await styleOf(tile.locator('svg'))).color).toBe(ink);
}

async function openNode(page: Page, theme: Theme, type: 'service' | 'external' | 'note') {
  await openEmptySheet(page);
  const node = await place(page, type, 400, 250, 'Alpha');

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
        const seg = chosenSegment(page);

        await away(page);

        if (state === 'под мышью') {
          await seg.hover();
        }

        if (state === 'в фокусе') {
          await tabTo(page, seg);
        }

        await expectFilled(page, seg, [seg]);

        if (state === 'в фокусе') {
          await expectRing(seg, 'Highlight');
        }
      });

      test(`S-1 строка открытой схемы, ${state}: название, значок и обе кнопки на заливке`, async ({
        page,
      }) => {
        const r = await openRow(page, theme);

        await away(page);

        if (state === 'под мышью') {
          await r.name.hover();
        }

        if (state === 'в фокусе') {
          await tabTo(page, r.row);
        }

        await expectRow(page, r);

        if (state === 'в фокусе') {
          await expectRing(r.row, 'Highlight');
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
      const r = await openRow(page, theme);

      await r.remove.hover();
      expect(await r.remove.evaluate((e) => e.matches(':hover'))).toBe(true);
      await expectRow(page, r);
    });

    test('S-1 строка открытой схемы, кнопка переименования в фокусе: рамка фокуса 2 px', async ({
      page,
    }) => {
      const r = await openRow(page, theme);

      await away(page);
      await tabTo(page, r.rename);
      await expectRow(page, r);
      await expectRing(r.rename, 'HighlightText');
    });

    test('S-1 внешний узел: залит, в просветах пунктирной рамки лист', async ({ page }) => {
      const node = await openNode(page, theme, 'external');

      await expectNode(page, node, false);
      expect(await node.evaluate((e) => getComputedStyle(e).borderTopStyle)).toBe('dashed');
      const b = await boxOf(node);
      const shot = await shoot(page);
      const fill = await shot.main(b);
      const window = rgbOf(await sys(node, 'Canvas'));
      const seen: Rgb[] = [];

      for (let x = b.x + 16; x < b.x + b.width - 16; x += 1) {
        seen.push(await shot.at(x, b.y + 0.25));
      }

      expect(
        seen.some((c) => near(c, fill)),
        'штрихи цвета заливки',
      ).toBe(true);
      expect(
        seen.some((c) => near(c, window)),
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
        const selected = tid(page, 'export-dialog').locator(
          '[role=radio][aria-checked=true][data-testid^=export-format]',
        );
        const others = tid(page, 'export-dialog').locator(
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
          expect((await styleOf(dotOf(target))).bg, 'точка').toBe(fill);
          const d = await boxOf(dotOf(target));
          const shot = await shoot(page);

          expect(
            near(await shot.main(d), rgbOf(await sys(target, 'Canvas'))),
            'точка нарисована',
          ).toBe(false);
          const plain = await styleOf(others.first());
          const own = await styleOf(target);

          expect([own.bg, own.color]).toEqual([plain.bg, plain.color]);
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
            return tid(page, 'export-dialog')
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
        await tid(page, 'export-run').click();
        await page.mouse.move(0, 0);
        await expect(target).toBeDisabled();
        const gray = await sys(target, 'GrayText');
        const fill = await sys(target, 'Highlight');

        if (isCard && checked) {
          await expect.poll(async () => (await styleOf(target)).opacity).toBe('1');
          const s = await styleOf(target);

          expect([s.border, s.borderWidth]).toEqual([gray, '2px']);
          expect((await styleOf(circleOf(target))).border).toBe(gray);
          expect((await styleOf(dotOf(target))).bg).toBe(gray);
        } else if (isCard) {
          await expect(dotOf(target)).toHaveCount(0);
          await expect.poll(async () => (await styleOf(target)).opacity).toBe('0.5');
          const s = await styleOf(target);

          expect([s.borderWidth, s.outline]).toEqual([before.borderWidth, 'none']);
          expect(s.border).not.toBe(fill);
        } else if (checked) {
          await expect.poll(async () => (await styleOf(target)).opacity).toBe('1');
          const s = await styleOf(target);

          expect([s.outline, s.outlineColor]).toEqual(['solid 1px', gray]);
          expect(s.outlineOffset).toBe('-1px');
          expect(s.bg).not.toBe(fill);
          const b = await boxOf(target);
          const shot = await shoot(page);

          expect(near(await shot.main(b), rgbOf(await sys(target, 'Canvas'))), 'заливки нет').toBe(
            true,
          );
          const edge: Rgb[] = [];

          for (const d of [0, 0.5, 1]) {
            edge.push(await shot.at(b.x + b.width / 2, b.y + d));
          }

          expect(
            edge.some((c) => near(c, rgbOf(gray))),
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
        await tid(page, 'inspector-type').focus();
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
        const bgs = await options.evaluateAll((els) =>
          els.map((e) => getComputedStyle(e).backgroundColor),
        );

        expect(bgs.filter((bg) => bg === fill)).toHaveLength(1);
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
      const picked = await place(page, 'client', 150, 100, 'Picked');
      const focused = await place(page, 'cache', 550, 100, 'Focused');
      const goal = await place(page, 'service', 350, 280, 'Goal');
      const source = await place(page, 'database', 150, 450, 'Source');

      await forceColors(page, theme);
      await selectNode(page, picked);
      await tabTo(page, wrapperOf(page, focused));
      await expectRing(focused, 'Highlight');
      expect((await styleOf(focused)).outlineOffset).toBe('2px');
      // нажатие мышью на точку соединения уносит фокус с узла, поэтому рамку фокуса смотрят до того
      await source.hover();
      const h = await boxOf(source.locator('.react-flow__handle-right'));
      const g = await boxOf(goal);

      expect(g.width, 'масштаб 100 %').toBe(
        await goal.evaluate((e) => (e as HTMLElement).offsetWidth),
      );
      await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
      await page.mouse.down();
      // указатель над узлом, в стороне от названия
      await page.mouse.move(g.x + g.width - 24, g.y + g.height - 10, { steps: 10 });
      await expect(goal).toHaveAttribute('data-connect-target', 'true');
      const fill = await sys(goal, 'Highlight');

      await expect.poll(async () => (await styleOf(goal, '::before')).borderWidth).toBe('4px');
      expect((await styleOf(goal, '::before')).border).toBe(fill);

      for (const n of await goal.locator('.react-flow__handle').all()) {
        await expect.poll(async () => (await styleOf(n)).opacity).toBe('1');
      }

      const window = rgbOf(await sys(goal, 'Canvas'));
      const line = rgbOf(await sys(goal, 'CanvasText'));
      const shot = await shoot(page);
      // краска рамки: `Highlight` узла поверх цвета окна
      const alpha = Number(fill.match(/\d+(\.\d+)?/g)![3] ?? 1);
      const lit = rgbOf(fill).map((v, i) =>
        Math.round(v * alpha + window[i]! * (1 - alpha)),
      ) as Rgb;
      // в четверти стороны, в стороне от точки соединения
      const x = g.x + g.width / 4;
      const y = g.y + g.height / 4;

      for (const [side, ax, ay, dx, dy] of [
        ['сверху', x, g.y, 0, 1],
        ['снизу', x, g.y + g.height - 0.5, 0, -1],
        ['слева', g.x, y, 1, 0],
        ['справа', g.x + g.width - 0.5, y, -1, 0],
      ] as const) {
        for (const d of [1, 2.5]) {
          expect(
            near(await shot.at(ax + dx * d, ay + dy * d), lit),
            `${side}: рамка на ${d} px внутрь: ${await shot.at(ax + dx * d, ay + dy * d)} против ${lit}; узел ${JSON.stringify(g)}`,
          ).toBe(true);
        }

        expect(
          near(await shot.at(ax + dx * 6, ay + dy * 6), window),
          `${side}: дальше 4 px окно`,
        ).toBe(true);
        expect(
          near(await shot.at(ax - dx * 2, ay - dy * 2), lit),
          `${side}: снаружи рамки нет`,
        ).toBe(false);
      }

      const name = await shot.main(await textBox(goal.getByTestId('canvas-node-name')));

      expect(near(name, window), 'под текстом цвет окна').toBe(true);

      for (const pos of ['top', 'right', 'bottom', 'left']) {
        const b = await boxOf(goal.locator(`.react-flow__handle-${pos}`));
        const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];

        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          expect(
            near(await shot.at(cx + dx * 5, cy + dy * 5), line),
            `${pos}: обводка ${dx},${dy}`,
          ).toBe(true);
          expect(
            near(await shot.at(cx + dx * 2, cy + dy * 2), window),
            `${pos}: внутри ${dx},${dy}`,
          ).toBe(true);
        }
      }

      await expectFilled(page, picked, [picked.getByTestId('canvas-node-name')]);
      const empty = { x: g.x + 400, y: g.y + 200 };

      await page.mouse.move(empty.x, empty.y, { steps: 8 });
      await page.mouse.up();
      await expect(page.locator('[data-connect-target=true]')).toHaveCount(0);
      const frames = await page
        .getByTestId('canvas-node')
        .evaluateAll((els) => els.map((e) => getComputedStyle(e, '::before').content));

      expect(frames).toEqual(['none', 'none', 'none', 'none']);
    });

    for (const app of THEMES) {
      test(`S-6 тема приложения ${app}: фокус Highlight, точки цвета окна с обводкой текста`, async ({
        page,
      }) => {
        await openEmptySheet(page);
        await tid(page, 'btn-settings').click();
        await tid(page, 'settings-theme')
          .getByRole('radio', { name: app === 'dark' ? 'Dark' : 'Light' })
          .click();
        await tid(page, 'settings-done').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', app);
        const picked = await place(page, 'service', 200, 200, 'Picked');
        const hovered = await place(page, 'cache', 550, 200, 'Hovered');

        await forceColors(page, theme);
        await selectNode(page, picked);
        await tabTo(page, wrapperOf(page, picked));
        await hovered.hover();
        await expectRing(picked, 'Highlight');

        for (const node of [picked, hovered]) {
          const [window, line] = [await sys(node, 'Canvas'), await sys(node, 'CanvasText')];
          const points = node.locator('.react-flow__handle');

          await expect(points).toHaveCount(4);

          for (const p of await points.all()) {
            await expect
              .poll(async () => {
                const s = await styleOf(p);

                return [s.bg, s.border, s.opacity];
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
const rects = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((els) =>
    els.map((el) => {
      const of = (r: DOMRect) =>
        [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100);
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const texts: number[][] = [];

      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const range = document.createRange();

        range.selectNodeContents(t);
        texts.push(of(range.getBoundingClientRect()));
      }

      return { box: of(el.getBoundingClientRect()), texts };
    }),
  );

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
      .map((c) => `[data-gallery-item^="${c} / "] button`)
      .join(', '),
    20,
  );
});

test('S-7 окно экспорта: прямоугольники в режиме и вне его равны', async ({ page }) => {
  await openEmptySheet(page);
  await tid(page, 'btn-export').click();
  await expect(tid(page, 'export-folder')).not.toBeEmpty();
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
  const picked = await place(page, 'client', 150, 100, 'Picked');
  const goal = await place(page, 'service', 450, 280, 'Goal');
  const source = await place(page, 'note', 150, 450, 'Memo');
  const from = await place(page, 'database', 150, 300, 'Source');

  await selectNode(page, picked);
  await from.hover();
  const h = await boxOf(from.locator('.react-flow__handle-right'));
  const g = await boxOf(goal);

  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2, { steps: 10 });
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
  const node = await place(page, 'service', 400, 250, 'Alpha');

  await selectNode(page, node);
  await tid(page, 'inspector-type').click();
  await expect(page.getByRole('option').first()).toBeVisible();
  await expectSamePlaces(page, '[role=option], [role=listbox]', 4);
});
