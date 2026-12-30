// SSD-911 (тестер): строка действий «Контрактов» прилипает к самому верху области (FR-1), выключатель и значки строки
// полей стоят по середине первой строки (FR-3), фокус не прячется под строку (FR-4). Сценарии S-1, S-2, S-3, S-6.
// Ожидания: 21 px = отступ области 20 и рамка листа 1 (G-6); 24 px из AC-5; высоты строк без переноса текста
// (заданная высота поля и line-height) и число узлов - замер на 2ecd9a4.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { AUTH_WORLD, enterContracts, http, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US', viewport: { width: 1280, height: 800 } });

function fields(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `f${i}`,
    name: `field_${String(i).padStart(2, '0')}`,
    type: 'string',
    required: i % 2 === 0,
    description: `about ${i}`,
  }));
}

function bar(page: Page): Locator {
  return page.locator('[data-actions]');
}

function names(page: Page): Locator {
  return byTestId(page, 'contract-editor').getByRole('textbox', { name: 'Field', exact: true });
}

async function openList(page: Page, contracts: Record<string, unknown>[]) {
  await openWorld(page, { ...AUTH_WORLD, contracts: { e_web_auth: contracts } });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row').first()).toBeVisible();
}

async function openRead(page: Page, body: unknown[] = fields(50)) {
  await openList(page, [http('c1', { method: 'POST', path: '/one', title: 'One', body })]);
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
}

async function openEdit(page: Page, body: unknown[] = fields(50)) {
  await openRead(page, body);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(names(page)).toHaveCount(body.length);
}

/** Прокручивает область вида и ждёт, пока положение строки действий перестанет меняться. */
async function scrollArea(page: Page, to: number | 'end'): Promise<void> {
  const got = await bar(page).evaluate(async (element, to) => {
    let area = element.parentElement!;

    while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) {
      area = area.parentElement!;
    }

    const frame = () => new Promise((done) => requestAnimationFrame(done));
    let last = '';

    for (let i = 0, still = 0; i < 300 && still < 8; i++) {
      // высота невиденных строк приблизительная, поэтому конец задаётся заново на каждом кадре
      area.scrollTop = to === 'end' ? area.scrollHeight : to;
      await frame();
      const now = `${area.scrollTop} ${area.scrollHeight} ${element.getBoundingClientRect().top}`;

      still = now === last ? still + 1 : 0;
      last = now;
    }

    return { top: area.scrollTop, max: area.scrollHeight - area.clientHeight };
  }, to);

  if (to === 'end') {
    expect(got.top).toBeGreaterThan(got.max - 1);
  } else {
    expect(got.top).toBe(to);
  }
}

/**
 * Что лежит сверху в точках полосы области: от `from` до `to` px от её верха, по всей ширине листа без боковых рамок.
 * `gap` - зазор над строкой действий; `foreign` - точки, где сверху не строка действий, не фон листа и не фон области.
 * `step` - шаг по высоте: 1 там, где чужих точек быть не должно; реже - только для контроля.
 */
function strip(page: Page, from: number, to: number, step = 1) {
  return bar(page).evaluate(
    (element, [from, to, step]) => {
      let area = element.parentElement!;

      while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) {
        area = area.parentElement!;
      }

      const sheet = element.parentElement!;
      const bounds = area.getBoundingClientRect();
      const rect = sheet.getBoundingClientRect();
      const xs = [rect.left + 1.5, rect.left + 8.5, rect.right - 8.5, rect.right - 1.5];

      for (let x = rect.left + 12; x < rect.right - 10; x += 7) {
        xs.push(x);
      }

      const seen = { bar: 0, sheet: 0, area: 0 };
      const foreign: string[] = [];

      for (let y = bounds.top + from! + 0.5; y < bounds.top + to!; y += step!) {
        for (const x of xs) {
          // один верхний элемент, без всего стека под точкой: на этом тест не укладывался в срок на CI (SSD-950)
          const top = document.elementFromPoint(x, y)!;

          if (element.contains(top)) {
            seen.bar++;
          } else if (top === sheet) {
            seen.sheet++;
          } else if (top === area) {
            seen.area++;
          } else
          // подпись нужна только первым точкам (в сообщении о падении): textContent крупного предка дорог
          {
            foreign.push(
              foreign.length < 5
                ? `${Math.round(x)},${Math.round(y - bounds.top)} ${top.tagName} ${top.textContent.slice(0, 20)}`
                : '',
            );
          }
        }
      }

      return { gap: element.getBoundingClientRect().top - bounds.top, seen, foreign };
    },
    [from, to, step],
  );
}

/**
 * Непрозрачность фона строки действий (0-255) в обеих палитрах: попадание по точке прозрачности не видит.
 * Палитра выбирается тем же атрибутом, что ставит приложение, и возвращается в том же кадре.
 */
function barBackground(page: Page) {
  return bar(page).evaluate((element) => {
    const root = document.documentElement;
    const was = root.getAttribute('data-theme')!;
    // цвет рисуется на холсте, поэтому запись любая: rgb, oklch, color(), transparent
    const paint = document.createElement('canvas').getContext('2d')!;
    const read = (theme: string) => {
      root.setAttribute('data-theme', theme);
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = 'transparent'; // непонятая холстом запись оставит его, и проверка покраснеет
      paint.fillStyle = getComputedStyle(element).backgroundColor;
      paint.fillRect(0, 0, 1, 1);

      return {
        token: getComputedStyle(root).getPropertyValue('--color-panel'),
        alpha: paint.getImageData(0, 0, 1, 1).data[3]!,
      };
    };

    const got = { dark: read('dark'), light: read('light') };

    root.setAttribute('data-theme', was);

    return got;
  });
}

async function expectStuck(page: Page, at: number | 'end') {
  await scrollArea(page, at);
  const top = await strip(page, 0, 47);

  expect(Math.abs(top.gap), `зазор над строкой при прокрутке ${at}: ${top.gap}`).toBeLessThan(0.5);
  expect(top.foreign.slice(0, 5), `в верхних 47 px при прокрутке ${at}`).toEqual([]);
  expect(top.seen.bar).toBeGreaterThan(1000);
  // фон листа виден только в скруглённых углах прилипшей строки (G-7)
  expect(top.seen.sheet + top.seen.area, 'фон сверх углов строки').toBeLessThan(60);
  // контроль: та же выборка точек ниже строки действий находит содержимое вида (по высоте реже: полнота тут не нужна)
  expect((await strip(page, 52, 200, 8)).foreign.length).toBeGreaterThan(50);
  // фон строки непрозрачный в обеих палитрах (AC-4): иначе вид виден сквозь неё
  const { dark, light } = await barBackground(page);

  expect(dark.token, 'контроль: палитра переключилась').not.toBe(light.token);
  expect([dark.alpha, light.alpha], 'фон строки действий: тёмная, светлая').toEqual([255, 255]);
}

test('S-1 список из 200 контрактов: строка действий у самого верха, над ней ничего', async ({
  page,
}) => {
  await openList(
    page,
    Array.from({ length: 200 }, (_, i) => http(`c${i}`, { path: `/p${i}` })),
  );

  for (const at of [21, 200, 'end'] as const) {
    await expectStuck(page, at);
  }
});

test('S-1 правка контракта с 50 полями: строка действий у самого верха, над ней ничего', async ({
  page,
}) => {
  await openEdit(page);

  for (const at of [21, 200, 'end'] as const) {
    await expectStuck(page, at);
  }
});

test('S-1 просмотр контракта с 50 полями: строка действий у самого верха', async ({ page }) => {
  await openRead(page);
  await expectStuck(page, 200);
});

test('S-2 до 21 px строка действий едет вместе с листом, над ней только фон', async ({ page }) => {
  await openEdit(page);

  for (const [at, gap] of [
    [0, 21],
    [1, 20],
    [20, 1],
  ] as const) {
    await scrollArea(page, at);
    const got = await strip(page, 0, gap);

    expect(Math.abs(got.gap - gap), `прокрутка ${at}: зазор ${got.gap}`).toBeLessThan(0.5);
    expect(got.foreign, `прокрутка ${at}`).toEqual([]);

    // нажатие на границе пикселя уже достаётся строке, поэтому последний пиксель зазора за строку не считается
    if (gap === 1) {
      continue;
    }

    const above = await strip(page, 0, gap - 1);

    expect(above.seen.bar, `прокрутка ${at}`).toBe(0);
    expect(above.seen.area + above.seen.sheet, `прокрутка ${at}`).toBeGreaterThan(1000);
  }
});

const ROWS = [
  {
    title: 'описание в одну строку',
    field: { name: 'one', description: 'a' },
    height: 45,
    nodes: 36,
  },
  {
    title: 'описание в 3 строки',
    field: { name: 'three', description: 'a\nb\nc' },
    height: 81.3,
    nodes: 36,
  },
  {
    title: 'описание в 12 строк',
    field: {
      name: 'twelve',
      description: Array.from({ length: 12 }, (_, i) => `l${i}`).join('\n'),
    },
    height: 245,
    nodes: 36,
  },
  {
    title: 'пустое имя, под ним предупреждение',
    field: { name: '', description: 'a' },
    // число строк предупреждения зависит от ширины букв, поэтому высота строки считается от ячеек
    height: null,
    nodes: 42,
  },
];

test('S-3 выключатель «Обяз.» и значки стоят по середине поля имени', async ({ page }) => {
  await openEdit(
    page,
    ROWS.map((row, i) => ({ id: `f${i}`, type: 'string', required: i % 2 === 0, ...row.field })),
  );

  for (const [i, want] of ROWS.entries()) {
    const row = names(page).nth(i).locator('xpath=ancestor::tr[1]');
    const got = await row.evaluate((tableRow) => {
      const mid = (element: Element) => {
        const rect = element.getBoundingClientRect();

        return rect.top + rect.height / 2;
      };

      const name = tableRow.querySelector('input')!;
      const controls = [
        tableRow.querySelector('[role=switch]')!,
        ...tableRow.querySelector('td:last-child')!.querySelectorAll('button'),
      ];
      // Высота, которую строке задают поля: содержимое самой высокой ячейки с полем (и предупреждением под ним),
      // отступы ячейки и линия строки. Ячейки выключателя и значков не в счёт: они растянуть строку не должны.
      const px = (value: string) => parseFloat(value);
      const byFields = Math.max(
        ...[...tableRow.children]
          .filter((cell) => cell.querySelector('input, textarea, [role=combobox]') !== null)
          .map((cell) => {
            const inner = [...cell.children].map((element) => {
              const rect = element.getBoundingClientRect();
              const style = getComputedStyle(element);

              return [
                rect.top - px(style.marginTop),
                rect.bottom + px(style.marginBottom),
              ] as const;
            });
            const own = getComputedStyle(cell);
            // border-collapse: строке достаётся половина линии сверху и половина снизу (у последней своей линии нет)
            const under = (row: Element) => px(getComputedStyle(row).borderBottomWidth);
            const line = (under(tableRow.previousElementSibling ?? tableRow) + under(tableRow)) / 2;

            return (
              Math.max(...inner.map((range) => range[1])) -
              Math.min(...inner.map((range) => range[0])) +
              px(own.paddingTop) +
              px(own.paddingBottom) +
              line
            );
          }),
      );

      return {
        byFields,
        height: tableRow.getBoundingClientRect().height,
        nodes: tableRow.querySelectorAll('*').length,
        off: controls.map((control) => Math.round((mid(control) - mid(name)) * 100) / 100),
      };
    });

    expect(
      Math.abs(got.height - (want.height ?? got.byFields)),
      `${want.title}: высота ${got.height}, по полям ${got.byFields}`,
    ).toBeLessThan(0.5);
    expect(got.off, `${want.title}: выключатель, вверх, вниз, удалить`).toHaveLength(4);
    expect(
      got.off.filter((offset) => Math.abs(offset) > 1),
      `${want.title}: отклонения ${got.off}`,
    ).toEqual([]);
    expect(got.nodes, `${want.title}: узлы`).toBe(want.nodes);
  }
});

test('S-6 Shift+Tab вверх по правке не прячет элемент в фокусе под строку действий', async ({
  page,
}) => {
  test.slow();
  await openEdit(page);
  await names(page).nth(30).focus();
  const hidden: string[] = [];
  let inView = 0;

  for (let i = 1; i <= 160; i++) {
    await page.keyboard.press('Shift+Tab');
    const seen = await page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const element = document.activeElement!;
      const bar = document.querySelector('[data-actions]')!;
      const sheet = bar.parentElement!;

      if (!sheet.contains(element) || bar.contains(element)) {
        return null;
      }

      const rect = element.getBoundingClientRect();
      const barBottom = bar.getBoundingClientRect().bottom;
      const bottom = sheet.parentElement!.getBoundingClientRect().bottom;

      return {
        whole: rect.top >= barBottom - 0.5,
        shown: Math.min(rect.bottom, bottom) - Math.max(rect.top, barBottom),
        what: `${element.tagName} ${element.getAttribute('aria-label') ?? ''}`,
      };
    });

    if (seen === null) {
      continue;
    }

    inView++;

    if ((!seen.whole && seen.shown < 24) || seen.shown <= 0) {
      hidden.push(`${i}: ${seen.what} видно ${seen.shown}`);
    }
  }

  expect(inView, 'остановок внутри вида под строкой действий').toBeGreaterThan(140);
  expect(hidden).toEqual([]);
});
