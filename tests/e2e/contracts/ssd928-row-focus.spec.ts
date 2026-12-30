/// <reference lib="dom" />
// SSD-928 (тестер): рамка фокуса строки списка контрактов видна со всех четырёх сторон. Сценарии S-1, S-2, S-3 (строка
// под нажатой кнопкой мыши), S-4. Рамка ищется по точкам снимка: класс в `className` есть и тогда, когда он проигрывает
// другому, а рамка срезана. Ожидания: 2 px и просвет 1 px из FR-1 и S-4; места - от краёв самого элемента на странице,
// поэтому шрифт системы на них не влияет.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { clickEdge, enterContracts, http, openWorld, setTheme, type World } from './support/world';

const SCALE = 4;

test.use({ locale: 'en-US', deviceScaleFactor: SCALE });

function message(id: string) {
  return {
    id,
    form: 'async',
    name: 'Made',
    channel: 'made',
    direction: 'forward',
  };
}

const WORLD: World = {
  nodes: [
    { id: 'a', type: 'client', name: 'Web', x: 60, y: 60 },
    { id: 'b', type: 'service', name: 'Auth', x: 460, y: 60 },
    { id: 'o', type: 'service', name: 'Order', x: 60, y: 360 },
    { id: 'q', type: 'queue', name: 'Orders', x: 380, y: 360 },
    { id: 'n', type: 'service', name: 'Bill', x: 700, y: 360 },
  ],
  edges: [
    { id: 'eh', type: 'http', from: 'a', to: 'b' },
    { id: 'e1', type: 'async', from: 'o', to: 'q' },
    { id: 'e2', type: 'async', from: 'q', to: 'n' },
  ],
  contracts: {
    eh: Array.from({ length: 12 }, (_, i) =>
      http(`c${i}`, {
        method: 'POST',
        title: `Call ${i}`,
        path: `/p${i}`,
        responses: [
          { id: 'r1', status: 200, description: 'ok' },
          { id: 'r2', status: 401, description: 'no' },
        ],
      }),
    ),
    e1: [message('m1')],
    e2: [message('m2')],
  },
};

type Theme = 'dark' | 'light';

function rows(page: Page): Locator {
  return page.locator('[data-row-key]');
}

async function openSheet(page: Page, theme: Theme, forced = false): Promise<void> {
  await openWorld(page, WORLD, { viewport: { width: 1440, height: 900 } });
  await setTheme(page, theme);

  if (forced) {
    await page.emulateMedia({ forcedColors: 'active', colorScheme: theme });
  }
}

async function openList(page: Page, theme: Theme, forced = false): Promise<void> {
  await openSheet(page, theme, forced);
  await clickEdge(page, 'eh');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(12);
}

/** Нажимает `key`, пока фокус не встанет на `target`: фокус приходит с клавиатуры, как у пользователя. */
async function tabTo(page: Page, target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab') {
  for (let i = 0; i < 120; i++) {
    await page.keyboard.press(key);

    if (await target.evaluate((element) => element === document.activeElement)) {
      return;
    }
  }

  throw new Error(`${key}: фокус не дошёл до элемента`);
}

/** Место элемента, когда оно перестало меняться (невиденные строки получают высоту при прокрутке). */
async function settled(target: Locator) {
  return target.evaluate(async (element) => {
    let last = '';

    for (let i = 0, still = 0; i < 300 && still < 5; i++) {
      await new Promise((done) => requestAnimationFrame(done));
      const now = JSON.stringify(element.getBoundingClientRect());

      still = now === last ? still + 1 : 0;
      last = now;
    }

    const { x, y, width, height } = element.getBoundingClientRect();

    return {
      x,
      y,
      width,
      height,
      radius: parseFloat(getComputedStyle(element).borderTopLeftRadius),
    };
  });
}

/** Цвет `css` на этой странице: `rgb(...)`; системные цвета берутся как есть, без подмены режимом. */
function colorOf(page: Page, css: string): Promise<string> {
  return page.evaluate((css) => {
    const probe = document.createElement('i');

    probe.style.cssText = `forced-color-adjust:none;background-color:${css}`;
    document.body.append(probe);
    const got = getComputedStyle(probe).backgroundColor;

    probe.remove();

    return got;
  }, css);
}

interface Side {
  /** Цвет посередине линии рамки, если он один на всей стороне. */
  color: string;
  /** Доля точек стороны, где линия идёт на всю толщину 2 px этим цветом. */
  solid: number;
  /** Доля точек стороны, где линия не толще: сразу за обоими её краями другой цвет. */
  thin: number;
  /** Самый частый цвет на 3 px внутри от края элемента. */
  inside: string;
}

/**
 * Четыре стороны рамки 2 px, наружный край которой отстоит от края элемента на `at` px внутрь (снаружи - минус).
 * Скруглённые углы не в счёт; у каждого края линии пропускается одна точка снимка: она бывает сглаженной.
 */
async function ring(page: Page, element: Locator, at: number): Promise<Side[]> {
  const box = await settled(element);
  const view = page.viewportSize()!;
  const x0 = Math.max(0, Math.floor(box.x) - 5);
  const y0 = Math.max(0, Math.floor(box.y) - 5);
  const clip = {
    x: x0,
    y: y0,
    width: Math.min(view.width, Math.ceil(box.x + box.width) + 5) - x0,
    height: Math.min(view.height, Math.ceil(box.y + box.height) + 5) - y0,
  };
  const png = await page.screenshot({ clip, animations: 'disabled' });

  return page.evaluate(
    async ([base64, box, clip, at, scale]) => {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d')!;

      context.drawImage(image, 0, 0);
      const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
      const left = box.x - clip.x;
      const top = box.y - clip.y;
      const point = (x: number, y: number): string => {
        const [i, row] = [Math.floor(x * scale), Math.floor(y * scale)];

        if (i < 0 || row < 0 || i >= width || row >= height) {
          return 'за краем снимка';
        }

        const index = (row * width + i) * 4;

        return `rgb(${data[index]}, ${data[index + 1]}, ${data[index + 2]})`;
      };

      const common = (all: string[]): string => {
        const count = new Map<string, number>();

        for (const one of all) {
          count.set(one, (count.get(one) ?? 0) + 1);
        }

        return [...count].sort((leftEntry, right) => right[1] - leftEntry[1])[0]![0];
      };

      const px = 1 / scale;
      const inset = box.radius + 4;
      /** `depth` - расстояние от края внутрь, `offset` - вдоль стороны. */
      const sides: [number, (offset: number, depth: number) => string][] = [
        [box.width, (offset, depth) => point(left + offset, top + depth)],
        [box.height, (offset, depth) => point(left + box.width - depth, top + offset)],
        [box.width, (offset, depth) => point(left + offset, top + box.height - depth)],
        [box.height, (offset, depth) => point(left + depth, top + offset)],
      ];

      return sides.map(([length, look]) => {
        const along: number[] = [];

        for (let offset = inset; offset < length - inset; offset += px) {
          along.push(offset);
        }

        const color = common(along.map((offset) => look(offset, at + 1)));
        const across: number[] = [];

        for (let depth = at + 1.5 * px; depth < at + 2 - px; depth += px) {
          across.push(depth);
        }

        const part = (ok: (offset: number) => boolean) => along.filter(ok).length / along.length;
        // браузер рисует край на целом пикселе, а место элемента бывает дробным: сдвиг до половины пикселя
        const shifted = [0, 1, -1, 2, -2].map((shift) => {
          const by = shift * px;
          const beyond = [at - 1.5 * px + by, at + 2 + 1.5 * px + by];

          return {
            color,
            solid: part((offset) => across.every((depth) => look(offset, depth + by) === color)),
            thin: part((offset) => beyond.every((depth) => look(offset, depth) !== color)),
            inside: common(along.map((offset) => look(offset, 3))),
          };
        });

        return shifted.sort(
          (leftShift, right) => right.solid + right.thin - leftShift.solid - leftShift.thin,
        )[0]!;
      });
    },
    [png.toString('base64'), box, clip, at, SCALE] as const,
  );
}

/** Рамка 2 px одного цвета `color` со всех сторон; `at` как в `ring`. */
async function expectRing(page: Page, element: Locator, name: string, color: string, at = 0) {
  const got = await ring(page, element, at);

  expect(
    got.map(({ color, solid, thin }) => ({ color, solid, thin })),
    `${name}: сверху, справа, снизу, слева`,
  ).toEqual(Array.from({ length: 4 }, () => ({ color, solid: 1, thin: 1 })));

  for (const side of got) {
    expect(side.inside, `${name}: фон у рамки`).not.toBe(color);
  }

  return got;
}

function accent(page: Page) {
  return colorOf(page, 'var(--color-accent)');
}

for (const theme of ['dark', 'light'] as const) {
  test(`S-1, S-2 рамка строки со всех сторон, ${theme}`, async ({ page }) => {
    await openList(page, theme);
    const color = await accent(page);

    if (theme === 'dark') {
      await tabTo(page, rows(page).first());
      await expectRing(page, rows(page).first(), 'первая', color);
    }

    const middle = rows(page).nth(5);

    await tabTo(page, middle);
    const [rest] = await expectRing(page, middle, 'средняя', color);

    await middle.hover({ position: { x: 60, y: 20 } });
    const [hovered] = await expectRing(page, middle, 'средняя под указателем', color);

    // контроль: указатель и правда меняет фон строки
    expect(hovered!.inside).not.toBe(rest!.inside);

    if (theme === 'dark') {
      await page.mouse.move(0, 0);
      await tabTo(page, rows(page).last());
      await expectRing(page, rows(page).last(), 'последняя', color);
    }
  });

  test(`S-1 рамка строки в forced-colors, палитра ${theme}`, async ({ page }) => {
    await openList(page, theme, true);
    const middle = rows(page).nth(5);

    await tabTo(page, middle);
    const [top] = await ring(page, middle, 0);
    // режим действует в самом снимке: фон строки и цвет рамки системные
    const system = await Promise.all(['Canvas', 'ButtonFace'].map((name) => colorOf(page, name)));

    expect(system).toContain(top!.inside);
    expect(top!.color, 'цвет рамки задаёт система, а не тема').not.toBe(await accent(page));
    await expectRing(page, middle, 'средняя', top!.color);
  });
}

test('S-2 рамка строки после возврата из контракта клавишей Esc', async ({ page }) => {
  await openList(page, 'dark');
  await tabTo(page, rows(page).nth(5));
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'contract-detail')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(rows(page).nth(5)).toBeFocused();
  await expectRing(page, rows(page).nth(5), 'после Esc', await accent(page));
});

test('S-2 рамка строки в цепочке через очередь, она только для чтения', async ({ page }) => {
  await openSheet(page, 'dark');
  await clickEdge(page, 'e1');
  await clickEdge(page, 'e2', 'Shift');
  await enterContracts(page);
  await expect(rows(page).first()).toBeVisible();
  await expect(byTestId(page, 'row-actions')).toHaveCount(0);
  await tabTo(page, rows(page).first());
  await expectRing(page, rows(page).first(), 'цепочка', await accent(page));
});

test('S-2 ход назад Shift+Tab по прокрученному списку: рамка каждой строки видна', async ({
  page,
}) => {
  test.slow();
  await openList(page, 'dark');
  const color = await accent(page);

  await tabTo(page, rows(page).last());
  const scrolled = () =>
    page.locator('[data-actions]').evaluate((element) => {
      let area = element.parentElement!;

      while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) {
        area = area.parentElement!;
      }

      return area.scrollTop;
    });
  const end = await scrolled();

  expect(end).toBeGreaterThan(100);

  for (let i = 10; i >= 0; i--) {
    await tabTo(page, rows(page).nth(i), 'Shift+Tab');
    await expectRing(page, rows(page).nth(i), `вверх, строка ${i}`, color);
  }

  expect(await scrolled()).toBeLessThan(end);
});

test('S-3 у строки, на которой держат кнопку мыши, рамки нет', async ({ page }) => {
  await openList(page, 'dark');
  const color = await accent(page);
  const row = rows(page).nth(2);

  await row.hover({ position: { x: 60, y: 20 } });
  await page.mouse.down();
  await expect(row).toBeFocused();

  for (const side of await ring(page, row, 0)) {
    // сплошной фон от края внутрь, цвета фокуса нет
    expect(side.color).toBe(side.inside);
    expect(side.color).not.toBe(color);
    expect(side.solid).toBe(1);
  }

  // контроль: с клавиатуры та же выборка находит рамку на той же строке
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await tabTo(page, rows(page).nth(3));
  await tabTo(page, row, 'Shift+Tab');
  await expectRing(page, row, 'та же строка с клавиатуры', color);
});

test('S-4 рамка кнопок строки, списка схем и связи узла снаружи, просвет 1 px', async ({
  page,
}) => {
  await openSheet(page, 'dark');
  const color = await accent(page);

  await byTestId(page, 'canvas-node').first().click();
  const edge = byTestId(page, 'inspector-edge-row').first();

  await tabTo(page, edge);
  await expectRing(page, edge, 'связь узла', color, -3);
  const schema = page.locator('button[aria-current="true"]').first();

  await tabTo(page, schema, 'Shift+Tab');
  await expectRing(page, schema, 'строка списка схем', color, -3);

  await clickEdge(page, 'eh');
  await enterContracts(page);
  const item = byTestId(page, 'contract-row').nth(5);
  const buttons = item.getByTestId('row-actions').getByRole('button');

  await tabTo(page, buttons.first());
  await expectRing(page, buttons.first(), 'первая кнопка строки', color, -3);
  await tabTo(page, buttons.last());
  await expectRing(page, buttons.last(), 'последняя кнопка строки', color, -3);
  expect(await item.evaluate((listItem) => getComputedStyle(listItem).contentVisibility)).toBe(
    'auto',
  );
});
