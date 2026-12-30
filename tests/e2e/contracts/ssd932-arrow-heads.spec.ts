/// <reference lib="dom" />
// SSD-932 (тестер): в режиме высокой контрастности (`forced-colors: active`) наконечник стрелки на схемах контрактов -
// треугольник острием к получателю, того же цвета, что линия. Сценарии S-1, S-2, S-3. Форма и цвет берутся из точек
// снимка, место и размер наконечника - из его размеров на странице, поэтому шрифт системы на них не влияет.
// Режим эмулирует Chromium. `screenshot({ fullPage: true })` эмуляцию сбрасывает, поэтому снимается только область.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { item, openGallery } from '@tests/e2e/design-system/support';
import { byTestId } from '@tests/e2e/editor/support';
import { clickEdge, enterContracts, http, openWorld, setTheme, type World } from './support/world';

const SCALE = 4;

test.use({ locale: 'en-US', deviceScaleFactor: SCALE });

type Theme = 'dark' | 'light';
const THEMES: readonly Theme[] = ['dark', 'light'];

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
    { id: 'c', type: 'client', name: 'Chat', x: 60, y: 220 },
    { id: 'd', type: 'service', name: 'Hub', x: 460, y: 220 },
    { id: 'o', type: 'service', name: 'Order', x: 60, y: 380 },
    { id: 'q', type: 'queue', name: 'Orders', x: 380, y: 380 },
    { id: 'n', type: 'service', name: 'Bill', x: 700, y: 380 },
  ],
  edges: [
    { id: 'eh', type: 'http', from: 'a', to: 'b' },
    { id: 'ew', type: 'websocket', from: 'c', to: 'd' },
    { id: 'e1', type: 'async', from: 'o', to: 'q' },
    { id: 'e2', type: 'async', from: 'q', to: 'n' },
  ],
  contracts: {
    eh: [
      http('c0', {
        method: 'POST',
        title: 'Login',
        path: '/login',
        responses: [{ id: 'r1', status: 200, description: 'ok' }],
      }),
    ],
    e1: [message('m1')],
    e2: [message('m2')],
  },
};

async function openSheet(page: Page, theme: Theme): Promise<void> {
  await openWorld(page, WORLD, { viewport: { width: 1440, height: 900 } });
  await setTheme(page, theme);
  await page.emulateMedia({ forcedColors: 'active', colorScheme: theme });
}

async function openHttp(page: Page, theme: Theme): Promise<Locator> {
  await openSheet(page, theme);
  await clickEdge(page, 'eh');
  await enterContracts(page);
  const row = page.locator('[data-row-key]').first();

  await expect(row).toBeVisible();
  await page.mouse.move(0, 0);

  return row;
}

async function openChain(page: Page, theme: Theme): Promise<Locator> {
  await openSheet(page, theme);
  await clickEdge(page, 'e1');
  await clickEdge(page, 'e2', 'Shift');
  await enterContracts(page);
  const row = page.locator('[data-row-key]').first();

  await expect(row).toBeVisible();
  await page.mouse.move(0, 0);

  return row;
}

type End = 'left' | 'right';
interface Head {
  /** У какого конца линии стоит наконечник. */
  end: End;
  /** Высота закрашенного столбца (доля высоты наконечника) у основания, в середине и ближе к острию, если острие к `end`. */
  columns: [number, number, number];
  /** Цвета точек внутри треугольника, без сглаженного края. */
  colors: string[];
}
interface Arrow {
  dashed: boolean;
  /** Цвета закрашенных точек линии вдали от наконечников. */
  line: string[];
  background: string;
  heads: Head[];
}

/** Стрелки внутри `root` по порядку: линия - элемент нулевой высоты с рамкой сверху, наконечники - `::before` и `::after`. */
async function arrows(page: Page, root: Locator): Promise<Arrow[]> {
  await root.scrollIntoViewIfNeeded();
  const found = await root.evaluate((element) =>
    [...element.querySelectorAll('*')].flatMap((line) => {
      const own = getComputedStyle(line);
      const px = (value: string) => parseFloat(value);
      const rect = line.getBoundingClientRect();
      const heads = (['::before', '::after'] as const).flatMap((which) => {
        const style = getComputedStyle(line, which);

        if (style.content !== '""' || style.position !== 'absolute') {
          return [];
        }

        // `border-box`: рамки, из которых нарисован наконечник, уже входят в размер
        if (style.boxSizing !== 'border-box') {
          throw new Error(`box-sizing: ${style.boxSizing}`);
        }

        const [width, height] = [px(style.width), px(style.height)];
        const x = rect.x + px(own.borderLeftWidth) + px(style.left);

        return [{ x, y: rect.y + px(own.borderTopWidth) + px(style.top), width, height }];
      });

      if (heads.length === 0 || own.borderTopStyle === 'none') {
        return [];
      }

      return [
        {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          thick: px(own.borderTopWidth),
          dashed: own.borderTopStyle === 'dashed',
          heads,
        },
      ];
    }),
  );
  const result: Arrow[] = [];

  for (const line of found) {
    const clip = {
      x: Math.floor(line.x) - 4,
      y: Math.floor(line.y) - 10,
      width: Math.ceil(line.width) + 9,
      height: 22,
    };
    const png = await page.screenshot({ clip, animations: 'disabled' });

    result.push(
      await page.evaluate(
        async ([base64, line, clip, scale]) => {
          const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext('2d')!;

          context.drawImage(image, 0, 0);
          const { data, width } = context.getImageData(0, 0, image.width, image.height);

          type Rgb = [number, number, number];
          const point = (x: number, y: number): Rgb => {
            const index =
              (Math.floor((y - clip.y) * scale) * width + Math.floor((x - clip.x) * scale)) * 4;

            return [data[index]!, data[index + 1]!, data[index + 2]!];
          };

          const text = (color: Rgb) => `rgb(${color.join(', ')})`;
          const range = (from: number, to: number) => {
            const all: number[] = [];

            for (let coordinate = from + 0.5 / scale; coordinate < to; coordinate += 1 / scale) {
              all.push(coordinate);
            }

            return all;
          };

          const common = (all: Rgb[]): Rgb => {
            const count = new Map<string, { counts: number; color: Rgb }>();

            for (const color of all) {
              const was = count.get(text(color));

              count.set(text(color), { counts: (was?.counts ?? 0) + 1, color });
            }

            return [...count.values()].sort((left, right) => right.counts - left.counts)[0]!.color;
          };

          // фон: самый частый цвет вокруг линии вдали от наконечников
          const middle = range(line.x + line.width * 0.3, line.x + line.width * 0.7);
          const background = common(
            middle.flatMap((x) => range(line.y + 2, line.y + 5).map((y) => point(x, y))),
          );
          const far = (left: Rgb, right: Rgb) =>
            Math.abs(left[0] - right[0]) +
            Math.abs(left[1] - right[1]) +
            Math.abs(left[2] - right[2]);
          const strip = middle.map((x) => point(x, line.y + line.thick / 2));
          const ink = common(strip.filter((color) => far(color, background) > 60));
          const inked = (color: Rgb) => far(color, ink) < far(color, background);
          const heads = line.heads.map((head) => {
            const end =
              head.x + head.width / 2 > line.x + line.width / 2
                ? ('right' as const)
                : ('left' as const);
            // `part` от основания (0) к острию (1)
            const at = (part: number) =>
              end === 'right' ? head.x + head.width * part : head.x + head.width * (1 - part);
            const column = (part: number) => {
              const ys = range(head.y, head.y + head.height);

              return ys.filter((y) => inked(point(at(part), y))).length / ys.length;
            };

            const colors = new Set<string>();

            for (const part of [0.15, 0.3, 0.45, 0.6]) {
              const half = (head.height / 2) * (1 - part) - 1;
              const mid = head.y + head.height / 2;

              for (const y of range(mid - half, mid + half)) {
                colors.add(text(point(at(part), y)));
              }
            }

            return {
              end,
              columns: [column(0.125), column(0.5), column(0.75)] as [number, number, number],
              colors: [...colors],
            };
          });

          return {
            dashed: line.dashed,
            // у пунктира часть точек - фон и сглаженные концы штрихов
            line: line.dashed ? [text(ink)] : [...new Set(strip.map(text))],
            background: text(background),
            heads,
          };
        },
        [png.toString('base64'), line, clip, SCALE] as const,
      ),
    );
  }

  return result;
}

function colorOf(page: Page, name: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('i');

    probe.style.cssText = `forced-color-adjust:none;background-color:${name}`;
    document.body.append(probe);
    const got = getComputedStyle(probe).backgroundColor;

    probe.remove();

    return got;
  }, name);
}

/** Стрелки `root` - ровно `want` (концы с наконечниками и вид линии), каждый наконечник - треугольник цвета линии. */
async function expectArrows(
  page: Page,
  root: Locator,
  name: string,
  want: { ends: End[]; dashed: boolean }[],
): Promise<Arrow[]> {
  const got = await arrows(page, root);

  expect(
    got.map((arrow) => ({
      ends: arrow.heads.map((head) => head.end).sort(),
      dashed: arrow.dashed,
    })),
    `${name}: стрелки`,
  ).toEqual(want);
  // режим действует в самом снимке: фон системный
  const system = await Promise.all(['Canvas', 'ButtonFace'].map((one) => colorOf(page, one)));

  for (const [i, arrow] of got.entries()) {
    expect(system, `${name}, стрелка ${i}: фон в снимке`).toContain(arrow.background);
    expect(arrow.line, `${name}, стрелка ${i}: один цвет линии`).toHaveLength(1);
    expect(arrow.line[0]).not.toBe(arrow.background);

    for (const head of arrow.heads) {
      const say = `${name}, стрелка ${i}, наконечник ${head.end}: столбцы ${head.columns.join(' / ')}`;
      const [base, middle, tip] = head.columns;

      // треугольник в этих местах закрывает 7/8, 1/2 и 1/4 высоты, квадрат - всю. Самый конец острия не берётся:
      // в полном виде через него идёт линия жизни того же цвета. Допуск - половина пикселя на привязку к точкам
      expect(Math.abs(base - 7 / 8), say).toBeLessThan(0.15);
      expect(Math.abs(middle - 1 / 2), say).toBeLessThan(0.15);
      expect(Math.abs(tip - 1 / 4), say).toBeLessThan(0.15);
      expect(head.colors, `${say}: цвет`).toEqual(arrow.line);
    }
  }

  return got;
}

const RIGHT = { ends: ['right' as const], dashed: false };
const LEFT = { ends: ['left' as const], dashed: false };
const DASHED_RIGHT = { ...RIGHT, dashed: true };
const DASHED_LEFT = { ...LEFT, dashed: true };

for (const theme of THEMES) {
  test(`S-1, S-3 HTTP: шапка, строка и контракт, палитра ${theme}`, async ({ page }) => {
    const row = await openHttp(page, theme);
    // отправитель слева, получатель справа
    const cards = byTestId(page, 'contracts-sides').locator('[data-end]');

    expect(
      await cards.evaluateAll((all) => all.map((element) => element.getAttribute('data-end'))),
    ).toEqual(['a', 'b']);
    await expectArrows(page, byTestId(page, 'contracts-sides'), 'шапка', [RIGHT]);
    await expectArrows(page, row, 'строка', [RIGHT, LEFT]);
    // в эмуляции цвет текста кнопки и окна один, в палитре пользователя они бывают разные
    await page.addStyleTag({ content: '[data-row-key] { color: LinkText; }' });
    const link = await colorOf(page, 'LinkText');
    const inRow = await expectArrows(page, row, 'строка другого цвета', [RIGHT, LEFT]);

    expect(inRow.map((arrow) => arrow.line[0])).toEqual([link, link]);
    await row.click();
    await expect(byTestId(page, 'contract-detail')).toBeVisible();
    await page.mouse.move(0, 0);
    const inDetail = await expectArrows(page, byTestId(page, 'contract-detail'), 'контракт', [
      RIGHT,
      LEFT,
    ]);

    for (const arrow of inDetail) {
      expect(arrow.line[0]).not.toBe(link);
    }
  });

  test(`S-1 цепочка через очередь: шапка и строка, палитра ${theme}`, async ({ page }) => {
    const row = await openChain(page, theme);

    await expectArrows(page, row, 'строка', [DASHED_RIGHT, DASHED_RIGHT]);
    await expectArrows(page, byTestId(page, 'contracts-sides'), 'шапка', [
      DASHED_RIGHT,
      DASHED_RIGHT,
    ]);
  });

  test(`S-2 WebSocket: у линии в шапке два наконечника, палитра ${theme}`, async ({ page }) => {
    await openSheet(page, theme);
    await clickEdge(page, 'ew');
    await enterContracts(page);
    await expectArrows(page, byTestId(page, 'contracts-sides'), 'шапка', [
      { ends: ['left', 'right'], dashed: false },
    ]);
  });

  test(`S-1 галерея, полный вид и строка: пунктир влево, палитра ${theme}`, async ({ page }) => {
    await openGallery(page, theme);
    await page.emulateMedia({ forcedColors: 'active', colorScheme: theme });

    for (const name of ['full / 2 дорожки', 'compact']) {
      await expectArrows(page, item(page, `Sequence / ${name}`), name, [RIGHT, LEFT, DASHED_LEFT]);
    }
  });
}
