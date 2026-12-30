/// <reference lib="dom" />
// SSD-902: выключатель в режиме высокой контрастности (`forced-colors: active`), вариант 27А. Сценарии S-1…S-3 тикета,
// каждая строка Examples - свой тест. S-4 (вид вне режима) держат снимки галереи в snapshots.spec.ts.
// Ожидаемый цвет берётся у образца с тем же системным цветом на той же странице, а не числом: `Highlight` у браузера
// полупрозрачный, а палитра зависит от схемы. Что рамка и кружок нарисованы, видно по точкам снимка: у псевдоэлемента
// без `content` вычисленные цвета есть, а рамки нет.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { CONTROLS, openPlace, type Place } from './input-frame-support';
import { THEMES, captionOf, item, openGallery, tabTo, type Theme } from './support';

// Четыре точки снимка на 1 px: линия в 1 px не сливается со сглаженным краем.
const SCALE = 4;

test.use({ locale: 'en-US', deviceScaleFactor: SCALE });

const SYSTEM = ['ButtonText', 'Canvas', 'Highlight', 'HighlightText', 'GrayText'] as const;

type System = (typeof SYSTEM)[number];
interface Paint {
  frame: System;
  track: System;
  thumb: System;
}
const ON: Paint = { frame: 'Highlight', track: 'Highlight', thumb: 'HighlightText' };
const OFF: Paint = { frame: 'ButtonText', track: 'Canvas', thumb: 'ButtonText' };
const DISABLED: Paint = { frame: 'GrayText', track: 'Canvas', thumb: 'GrayText' };

const SIZES = [
  { size: 'обычный', infix: '', width: 36, height: 20, on: 18 },
  { size: 'малый', infix: 'small / ', width: 30, height: 16, on: 16 },
] as const;

type Size = (typeof SIZES)[number];

function labelOf(size: Size, checked: boolean, state: 'normal' | 'disabled') {
  return `Switch / ${checked ? 'включён' : 'выключен'} / ${size.infix}${state}`;
}

function switchIn(page: Page, label: string) {
  return item(page, label).getByRole('switch');
}

async function forceColors(page: Page, theme: Theme): Promise<void> {
  await page.emulateMedia({ forcedColors: 'active', colorScheme: theme });
  expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
}

/** Вычисленные цвета образцов: фон, залитый системным цветом. */
async function specimens(page: Page): Promise<Record<System, string>> {
  const got = await page.evaluate((names) => {
    const box = document.createElement('div');

    box.style.cssText = 'position:fixed;left:0;top:0;forced-color-adjust:none';
    document.body.append(box);
    const entries = names.map((name) => {
      const one = document.createElement('i');

      one.style.backgroundColor = name;
      box.append(one);

      return [name, getComputedStyle(one).backgroundColor] as const;
    });

    box.remove();

    return Object.fromEntries(entries);
  }, SYSTEM);

  // Контроль: краска образцов различима, иначе равенство ниже ничего не значит.
  expect(new Set([got['Canvas'], got['ButtonText'], got['Highlight'], got['GrayText']]).size).toBe(
    4,
  );
  expect(got['HighlightText']).not.toBe(got['Highlight']);

  return got as Record<System, string>;
}

function paintOf(autosaveSwitch: Locator) {
  return autosaveSwitch.evaluate((node) => {
    const own = getComputedStyle(node);
    const frame = getComputedStyle(node, '::before');

    return {
      frame: `${frame.outlineStyle} ${frame.outlineWidth} ${frame.outlineColor}`,
      track: own.backgroundColor,
      thumb: getComputedStyle(node.firstElementChild!).backgroundColor,
      opacity: own.opacity,
    };
  });
}

function geometryOf(autosaveSwitch: Locator) {
  return autosaveSwitch.evaluate((node) => {
    const round = (value: number) => Math.round(value * 100) / 100;
    const track = node.getBoundingClientRect();
    const thumb = node.firstElementChild!.getBoundingClientRect();

    return {
      track: [round(track.width), round(track.height)],
      thumb: [
        round(thumb.x - track.x),
        round(thumb.y - track.y),
        round(thumb.width),
        round(thumb.height),
      ],
    };
  });
}

type Point = [x: number, y: number];

/**
 * Точки снимка страницы; координаты в px от левого верхнего угла дорожки. Браузер рисует прямоугольники с целого px,
 * поэтому дробное место угла (в галерее 266,72) округляется так же.
 */
async function pixels(
  page: Page,
  autosaveSwitch: Locator,
  points: readonly Point[],
): Promise<string[]> {
  const box = (await autosaveSwitch.boundingBox())!;
  const shot = await page.screenshot({ animations: 'disabled' });

  return page.evaluate(
    async ([png, at]) => {
      const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = document.createElement('canvas');

      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;

      context.drawImage(image, 0, 0);

      return at.map(([x, y]) =>
        [...context.getImageData(Math.floor(x), Math.floor(y), 1, 1).data].slice(0, 3).join(','),
      );
    },
    [
      shot.toString('base64'),
      points.map(([x, y]): Point => [
        (Math.round(box.x) + x) * SCALE,
        (Math.round(box.y) + y) * SCALE,
      ]),
    ] as const,
  );
}

/** Рамка, дорожка и кружок цветов `want`; рамка и кружок видны на снимке, рамка - по самому краю дорожки. */
async function expectPaint(
  page: Page,
  autosaveSwitch: Locator,
  size: Size,
  checked: boolean,
  want: Paint,
) {
  const color = await specimens(page);

  await expect
    .poll(() => paintOf(autosaveSwitch))
    .toEqual({
      frame: `solid 1px ${color[want.frame]}`,
      track: color[want.track],
      thumb: color[want.thumb],
      opacity: '1',
    });
  await expect
    .poll(() => geometryOf(autosaveSwitch))
    .toEqual({
      track: [size.width, size.height],
      thumb: [checked ? size.on : 2, 2, size.height - 4, size.height - 4],
    });

  const [x, y] = [size.width / 2, size.height / 2];
  const thumbX = (checked ? size.on : 2) + (size.height - 4) / 2;
  // Окно настроек стоит на дробном месте, и край дорожки уходит от целого px до половины px в любую сторону: рамка
  // ищется на отрезке от -0,5 до 1,5 px поперёк края.
  const across = Array.from({ length: 2 * SCALE }, (_, i) => (i + 0.5) / SCALE - 0.5);
  const [page0, thumb, track, ...dots] = await pixels(page, autosaveSwitch, [
    [x, -0.75],
    [thumbX, y],
    [size.width - thumbX, y],
    ...across.map((offset): Point => [x, offset]),
    ...across.map((offset): Point => [size.width - offset, y]),
    ...across.map((offset): Point => [x, size.height - offset]),
    ...across.map((offset): Point => [offset, y]),
  ]);
  const frames = ['сверху', 'справа', 'снизу', 'слева'].map((side, i) => {
    const line = dots.slice(i * across.length, (i + 1) * across.length);
    // первый сплошной цвет от края: две одинаковые точки подряд, сглаженный край одной точкой не в счёт
    const solid = line.find((dot, index) => dot !== page0 && dot === line[index + 1]);

    expect(solid, `рамка видна на фоне окна: ${side}`).toBeDefined();

    return solid;
  });

  expect(new Set(frames).size, 'рамка одного цвета со всех сторон').toBe(1);
  expect(thumb, 'кружок виден на дорожке').not.toBe(track);

  if (want.track === 'Canvas') {
    expect(track, 'заливки нет').toBe(page0);
  } else {
    expect(track, 'дорожка залита').not.toBe(page0);
  }
}

function outlineOf(autosaveSwitch: Locator) {
  return autosaveSwitch.evaluate((node) => {
    const style = getComputedStyle(node);

    return style.outlineStyle === 'none' ? 'none' : `${style.outlineStyle} ${style.outlineWidth}`;
  });
}

const S1 = [
  { title: 'включён', checked: true, state: 'normal', want: ON },
  { title: 'выключен', checked: false, state: 'normal', want: OFF },
  { title: 'включён и недоступен', checked: true, state: 'disabled', want: DISABLED },
  { title: 'выключен и недоступен', checked: false, state: 'disabled', want: DISABLED },
] as const;

for (const theme of THEMES) {
  test.describe(`высокая контрастность, схема ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await openGallery(page, theme);
      await forceColors(page, theme);
    });

    for (const size of SIZES) {
      for (const { title, checked, state, want } of S1) {
        test(`S-1 ${size.size}, ${title}: рамка ${want.frame}, дорожка ${want.track}, кружок ${want.thumb}`, async ({
          page,
        }) => {
          const autosaveSwitch = switchIn(page, labelOf(size, checked, state));

          await expect(autosaveSwitch).toHaveAttribute('aria-checked', String(checked));
          await autosaveSwitch.scrollIntoViewIfNeeded();
          await expectPaint(page, autosaveSwitch, size, checked, want);
          expect(await outlineOf(autosaveSwitch)).toBe('none');

          if (state === 'normal') {
            return;
          }

          // под мышью недоступный тот же
          await autosaveSwitch.hover({ force: true });
          expect(await autosaveSwitch.evaluate((element) => element.matches(':hover'))).toBe(true);
          await expectPaint(page, autosaveSwitch, size, checked, want);
        });
      }

      for (const checked of [true, false]) {
        const name = checked ? 'включённый' : 'выключенный';
        const want = checked ? ON : OFF;

        test(`S-2 ${size.size}, ${name} под мышью: цвета те же, контура фокуса нет`, async ({
          page,
        }) => {
          const autosaveSwitch = switchIn(page, labelOf(size, checked, 'normal'));

          await autosaveSwitch.hover();
          expect(await autosaveSwitch.evaluate((element) => element.matches(':hover'))).toBe(true);
          await expectPaint(page, autosaveSwitch, size, checked, want);
          expect(await outlineOf(autosaveSwitch)).toBe('none');
        });

        test(`S-2 ${size.size}, ${name} с фокусом от Tab: цвета те же, контур 2 px снаружи рамки`, async ({
          page,
        }) => {
          const label = labelOf(size, checked, 'normal');
          const autosaveSwitch = switchIn(page, label);

          await tabTo(page, autosaveSwitch, { from: captionOf(page, label), limit: 3 });
          expect(await outlineOf(autosaveSwitch)).toBe('solid 2px');
          // между рамкой и контуром остаётся просвет в 1 px: точка -0,75 в expectPaint - фон окна
          await expectPaint(page, autosaveSwitch, size, checked, want);
          const [gap, ring, out] = await pixels(page, autosaveSwitch, [
            [size.width / 2, -0.75],
            [size.width / 2, -2],
            [size.width / 2, -3.6],
          ]);

          expect(ring, 'контур виден').not.toBe(gap);
          expect(out, 'контур кончается на 3 px').toBe(gap);
          // мышь поверх фокуса положение тоже не прячет
          await autosaveSwitch.hover();
          await expectPaint(page, autosaveSwitch, size, checked, want);
        });
      }
    }
  });
}

for (const size of SIZES) {
  test(`S-3 ${size.size}: режим включили на открытой странице - размер, место кружка и зона нажатия прежние`, async ({
    page,
  }) => {
    await openGallery(page, 'dark');
    const autosaveSwitch = switchIn(page, labelOf(size, false, 'normal'));

    await autosaveSwitch.scrollIntoViewIfNeeded();
    const knob = size.height - 4;
    const at = (x: number) => ({ track: [size.width, size.height], thumb: [x, 2, knob, knob] });
    const place = () => autosaveSwitch.boundingBox();

    await expect.poll(() => geometryOf(autosaveSwitch)).toEqual(at(2));
    const before = await place();

    await forceColors(page, 'dark');
    await expectPaint(page, autosaveSwitch, size, false, OFF);
    expect(await place()).toEqual(before);

    const state = () => autosaveSwitch.getAttribute('aria-checked');
    const grow = size.size === 'малый' ? 4 : 0;

    for (const [dy, hits] of [
      [size.height / 2, true],
      [-3.5, grow > 0],
      [size.height + 3.5, grow > 0],
      [-5.5, false],
      [size.height + 5.5, false],
    ] as const) {
      const was = await state();

      await page.mouse.click(before!.x + size.width / 2, before!.y + dy);

      if (hits) {
        await expect.poll(state, { message: `щелчок на ${dy} px` }).not.toBe(was);
      } else {
        expect(await state(), `щелчок на ${dy} px`).toBe(was);
      }
    }

    if ((await state()) === 'false') {
      await autosaveSwitch.click();
    }

    await expectPaint(page, autosaveSwitch, size, true, ON);
    await page.emulateMedia({ forcedColors: 'none' });
    await expect.poll(() => geometryOf(autosaveSwitch)).toEqual(at(size.on));
    expect(await place()).toEqual(before);
  });
}

// Настоящие места: у выключателя другие предки, чем в галерее, и рамка обязана остаться на нём.
const PLACES: { title: string; place: Place; at: (page: Page) => Locator; size: Size }[] = [
  { title: 'строка состояния', place: 'sheet', at: CONTROLS.autosave.at, size: SIZES[1] },
  {
    title: 'настройки',
    place: 'settings',
    at: (page) => page.getByTestId('settings-autosave'),
    size: SIZES[0],
  },
  { title: '«Обяз.» в правке контракта', place: 'edit', at: CONTROLS.required.at, size: SIZES[1] },
];

for (const { title, place, at, size } of PLACES) {
  test(`в приложении, окно 960 x 600, ${title}: оба положения видны, под мышью тоже`, async ({
    page,
  }) => {
    await openPlace(page, place, 'dark');
    await page.setViewportSize({ width: 960, height: 600 });
    await forceColors(page, 'dark');
    const autosaveSwitch = at(page);

    for (let i = 0; i < 2; i++) {
      await autosaveSwitch.scrollIntoViewIfNeeded();
      const checked = (await autosaveSwitch.getAttribute('aria-checked')) === 'true';
      const want = checked ? ON : OFF;

      await page.mouse.move(0, 0);
      await expectPaint(page, autosaveSwitch, size, checked, want);
      await autosaveSwitch.hover();
      await expectPaint(page, autosaveSwitch, size, checked, want);
      await autosaveSwitch.click();
      await expect(autosaveSwitch).toHaveAttribute('aria-checked', String(!checked));
    }
  });
}
