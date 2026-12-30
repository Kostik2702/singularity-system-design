/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { clickEdge, enterContracts, fileText, openWorld, QUEUE_WORLD } from './support/world';

// SSD-906: окно «Добавить сообщение» при длинном списке - прокручивается только список (сценарии S-1, S-2, S-4..S-6).
// «Видно целиком» - рамка элемента внутри окна приложения и внутри каждой области прокрутки, и точки элемента не накрыты.

test.use({ locale: 'en-US' });

const LONG = 'W'.repeat(200);
const BIG = { width: 960, height: 600 };
const SMALL = { width: 480, height: 300 };

type Message = Record<string, unknown>;

function many(count: number): Message[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${i + 1}`,
    form: 'async',
    name: `Message${i + 1}`,
    channel: `ch${i + 1}`,
    direction: 'forward',
  }));
}

/** Порядок на экране - по имени: Message9 после Message60. */
function onScreen(count: number) {
  return many(count)
    .map((message) => message.name as string)
    .sort((left, right) => left.localeCompare(right));
}

async function openPick(
  page: Page,
  messages: Message[],
  options: { viewport?: typeof BIG; queue?: string; small?: boolean } = {},
): Promise<{ contractsPath: string }> {
  const world = {
    ...QUEUE_WORLD,
    nodes: QUEUE_WORLD.nodes.map((node) =>
      node.id === 'n_q' && options.queue ? { ...node, name: options.queue } : node,
    ),
    contracts: { e_oq: messages },
  };
  const made = await openWorld(page, world, { viewport: options.viewport ?? BIG });

  await clickEdge(page, 'e_qb');
  await enterContracts(page);

  if (options.small) {
    await page.setViewportSize(SMALL);
  }

  await page.getByRole('button', { name: 'Add message' }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(cards(page)).toHaveCount(messages.length + 1);
  await expect(cards(page).first()).toBeFocused();

  return made;
}

function dialog(page: Page) {
  return byTestId(page, 'pick-message-dialog');
}

function cards(page: Page) {
  return dialog(page).getByRole('radio');
}

function card(page: Page, name: string) {
  return dialog(page).getByRole('radio', { name, exact: true });
}

function addButton(page: Page) {
  return dialog(page).getByRole('button', { name: 'Add', exact: true });
}

function cancelButton(page: Page) {
  return dialog(page).getByRole('button', { name: 'Cancel' });
}

function titleOf(page: Page) {
  return dialog(page).getByRole('heading');
}

function textOf(page: Page) {
  return dialog(page)
    .getByText(/Orders Queue|WWWW/)
    .first();
}

/** `ring` - сколько пикселей вокруг рамки элемента тоже должно быть видно (рамка фокуса). */
async function fullyVisible(target: Locator, ring = 0): Promise<boolean> {
  return target.evaluate((host, pad) => {
    const bounds = host.getBoundingClientRect();
    const box = {
      left: bounds.left - pad,
      top: bounds.top - pad,
      right: bounds.right + pad,
      bottom: bounds.bottom + pad,
    };
    const inside = (left: number, top: number, right: number, bottom: number) =>
      box.left >= left - 0.5 &&
      box.top >= top - 0.5 &&
      box.right <= right + 0.5 &&
      box.bottom <= bottom + 0.5;

    if (!inside(0, 0, window.innerWidth, window.innerHeight)) {
      return false;
    }

    for (let element = host.parentElement; element; element = element.parentElement) {
      const style = getComputedStyle(element);

      if (style.overflowX === 'visible' && style.overflowY === 'visible') {
        continue;
      }

      const bounds = element.getBoundingClientRect();
      const left = bounds.left + element.clientLeft;
      const top = bounds.top + element.clientTop;

      if (!inside(left, top, left + element.clientWidth, top + element.clientHeight)) {
        return false;
      }
    }

    const hit = document.elementFromPoint(
      (bounds.left + bounds.right) / 2,
      (bounds.top + bounds.bottom) / 2,
    );

    return hit !== null && host.contains(hit);
  }, ring);
}

/** Окно прокручивается само (а не только список). */
function overflow(target: Locator) {
  return target.evaluate((element) => ({
    scroll: element.scrollHeight,
    client: element.clientHeight,
  }));
}

/** Область прокрутки списка: ближайший прокручиваемый предок группы карточек (может оказаться всем окном). */
async function scroller(page: Page) {
  return dialog(page)
    .getByRole('radiogroup')
    .evaluate((group) => {
      let element: Element | null = group.parentElement;

      while (element && getComputedStyle(element).overflowY === 'visible') {
        element = element.parentElement;
      }

      const style = getComputedStyle(element!);

      return {
        isDialog: element!.getAttribute('role') === 'dialog',
        scroll: element!.scrollHeight,
        client: element!.clientHeight,
        inner:
          element!.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
        scrollWidth: element!.scrollWidth,
        clientWidth: element!.clientWidth,
      };
    });
}

async function expectFrameVisible(page: Page): Promise<void> {
  for (const part of [titleOf(page), textOf(page), addButton(page), cancelButton(page)]) {
    expect(await fullyVisible(part)).toBe(true);
  }
}

async function places(page: Page) {
  return Promise.all(
    [titleOf(page), textOf(page), addButton(page), cancelButton(page)].map((locator) =>
      locator.boundingBox(),
    ),
  );
}

/** Колесо над `over`, пока `target` не станет виден целиком. */
async function wheelTo(page: Page, over: Locator, target: Locator, dir = 1): Promise<void> {
  const at = (await over.boundingBox())!;

  await page.mouse.move(at.x + at.width / 2, at.y + Math.min(at.height, 20) / 2);
  await expect
    .poll(
      async () => {
        if (await fullyVisible(target)) {
          return true;
        }

        await page.mouse.wheel(0, dir * 40);

        return false;
      },
      { intervals: [50], timeout: 30_000 },
    )
    .toBe(true);
}

async function savedOnLink(page: Page, contractsPath: string, name: string): Promise<void> {
  await expect
    .poll(async () => {
      const text = await fileText(page, contractsPath);
      const edges = JSON.parse(text ?? '{"edges":{}}').edges as Record<string, { name: string }[]>;

      return (edges.e_qb ?? []).map((message) => message.name);
    })
    .toEqual([name]);
}

/** Цвета пикселей снимка страницы в заданных точках. */
async function pixels(page: Page, points: [number, number][]): Promise<string[]> {
  const png = (await page.screenshot({ scale: 'css' })).toString('base64');

  return page.evaluate(
    async ([data, probePoints]) => {
      const image = new Image();

      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');

      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;

      context.drawImage(image, 0, 0);

      return probePoints.map(([x, y]) =>
        context.getImageData(x, y, 1, 1).data.slice(0, 3).join(','),
      );
    },
    [png, points] as const,
  );
}

/** Рамка фокуса карточки видна на снимке посередине каждой из четырёх сторон. */
async function expectRingPainted(page: Page, target: Locator): Promise<void> {
  const ring = await target.evaluate((element) => {
    const style = getComputedStyle(element);
    const bounds = element.getBoundingClientRect();
    const context = document.createElement('canvas').getContext('2d')!;

    context.fillStyle = style.outlineColor;
    context.fillRect(0, 0, 1, 1);

    return {
      color: context.getImageData(0, 0, 1, 1).data.slice(0, 3).join(','),
      width: parseFloat(style.outlineWidth),
      offset: parseFloat(style.outlineOffset),
      style: style.outlineStyle,
      rect: { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom },
    };
  });

  expect(ring.style).not.toBe('none');
  const mid = ring.offset + ring.width / 2;
  const x = Math.round((ring.rect.left + ring.rect.right) / 2);
  const y = Math.round((ring.rect.top + ring.rect.bottom) / 2);
  const points: [number, number][] = [
    [x, Math.floor(ring.rect.top - mid)],
    [x, Math.floor(ring.rect.bottom + mid)],
    [Math.floor(ring.rect.left - mid), y],
    [Math.floor(ring.rect.right + mid), y],
  ];

  expect(await pixels(page, points)).toEqual(Array(4).fill(ring.color));
}

function ringSize(target: Locator) {
  return target.evaluate((element) => {
    const style = getComputedStyle(element);

    return style.outlineStyle === 'none'
      ? 0
      : parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
  });
}

test.describe('SSD-906 окно выбора сообщения', () => {
  const PICKS: [string, number][] = [
    ['первое после «Нового»', 0],
    ['тридцатое', 29],
    ['последнее', 59],
  ];

  for (const [label, index] of PICKS) {
    test(`S-1 выбор мышью при 60 сообщениях: ${label}`, async ({ page }) => {
      const { contractsPath } = await openPick(page, many(60));

      await expect(cards(page).first()).toBeChecked();
      await expectFrameVisible(page);
      const box = (await dialog(page).boundingBox())!;

      expect(Math.round(box.y)).toBe(30);
      expect(Math.round(box.y + box.height)).toBe(570);
      // контроль проверки «видно»: последняя карточка при открытии не видна
      const name = onScreen(60)[index]!;

      expect(await fullyVisible(card(page, onScreen(60)[59]!))).toBe(false);
      const before = await places(page);

      await wheelTo(page, dialog(page).getByRole('radiogroup').locator('..'), card(page, name));
      await card(page, name).click();
      await expect(card(page, name)).toBeChecked();
      await expectFrameVisible(page);
      expect(await places(page)).toEqual(before);
      await addButton(page).click();
      await savedOnLink(page, contractsPath, name);
    });
  }

  test('S-2 одной клавиатурой: каждая карточка и рамка видны, Enter ставит последнее', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const { contractsPath } = await openPick(page, many(60));
    const before = await places(page);
    const names = onScreen(60);

    await expectFrameVisible(page);

    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('ArrowDown', { delay: 40 });
      const current = card(page, names[i]!);

      await expect(current).toBeFocused();
      await expect(current).toBeChecked();
      const ring = await ringSize(current);

      expect(ring).toBeGreaterThanOrEqual(2);
      await expect.poll(() => fullyVisible(current, ring)).toBe(true);
      expect(await places(page)).toEqual(before);

      if (i === 0 || i === 29 || i === 59) {
        await expectRingPainted(page, current);
      }
    }

    await expectFrameVisible(page);
    await page.keyboard.press('Tab');
    await expect(cancelButton(page)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(addButton(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await savedOnLink(page, contractsPath, names[59]!);
  });

  for (const [count, scrolls] of [
    [4, false],
    [5, true],
  ] as const) {
    test(`S-4 граница прокрутки: ${count} сообщений`, async ({ page }) => {
      await openPick(page, many(count));
      const list = await scroller(page);

      expect(list.scroll > list.client).toBe(scrolls);

      // высоты окна зависят от шрифта; от него не зависит одно: прокручиваемое окно стоит в 30 px от краёв
      if (scrolls) {
        const box = (await dialog(page).boundingBox())!;

        expect([Math.round(box.y), Math.round(box.y + box.height)]).toEqual([30, 570]);
      }

      const panel = await overflow(dialog(page));

      expect(panel.scroll).toBeLessThanOrEqual(panel.client);
    });
  }

  // FR-3: когда выбирать не из чего, в окне одна карточка - под ней только обычный промежуток до кнопок
  for (const count of [0, 1]) {
    test(`FR-3 без пустого места под списком: чужих сообщений ${count}`, async ({ page }) => {
      await openPick(page, many(count));
      const card = (await cards(page).last().boundingBox())!;
      const add = (await addButton(page).boundingBox())!;

      expect(add.y - (card.y + card.height)).toBeCloseTo(12, 0);
    });
  }

  for (const field of ['name', 'channel'] as const) {
    test(`S-5 слово из 200 букв переносится внутри карточки: ${field}`, async ({ page }) => {
      const [first, ...rest] = many(3);
      // имя «AAA…» остаётся первым по порядку
      const long = field === 'name' ? 'A'.repeat(200) : LONG;

      await openPick(page, [{ ...first, [field]: long }, ...rest]);
      const owner = cards(page).nth(1);
      const span = owner.getByText(long, { exact: true });

      await expect(span).toHaveCount(1);
      const fits = await span.evaluate((element) => {
        const own = element.closest('[role=radio]')!.getBoundingClientRect();
        const range = document.createRange();

        range.selectNodeContents(element);
        const lines = [...range.getClientRects()];

        return {
          lines: lines.length,
          inside: lines.every(
            (bounds) =>
              bounds.left >= own.left &&
              bounds.right <= own.right &&
              bounds.top >= own.top &&
              bounds.bottom <= own.bottom,
          ),
        };
      });

      expect(fits.inside).toBe(true);
      expect(fits.lines).toBeGreaterThan(1);
      const list = await scroller(page);

      expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);

      for (const target of [dialog(page), page.locator('html')]) {
        const widths = await target.evaluate((element) => [
          element.scrollWidth,
          element.clientWidth,
        ]);

        expect(widths[0]).toBeLessThanOrEqual(widths[1]!);
      }
    });
  }

  for (const [label, queue, panelScrolls] of [
    ['Orders Queue', undefined, false],
    ['из 200 букв', LONG, true],
  ] as const) {
    test(`S-6 окно 480 x 300, имя очереди ${label}`, async ({ page }) => {
      await openPick(page, many(60), { queue, small: true });
      const list = await scroller(page);
      const first = (await cards(page).first().boundingBox())!;

      expect(list.isDialog).toBe(false);
      expect(list.inner).toBeGreaterThanOrEqual(Math.floor(first.height));
      const panel = await overflow(dialog(page));

      expect(panel.scroll > panel.client).toBe(panelScrolls);
      const last = card(page, onScreen(60)[59]!);
      const listBox = dialog(page).getByRole('radiogroup').locator('..');

      // клавиатурой
      await page.keyboard.press('End', { delay: 40 });
      await expect(last).toBeFocused();
      await expect.poll(() => fullyVisible(last, 3)).toBe(true);
      await page.keyboard.press('Space');
      await expect(last).toBeChecked();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(addButton(page)).toBeFocused();
      await expect.poll(() => fullyVisible(addButton(page))).toBe(true);

      // колесом: от начала списка
      await page.keyboard.press('Escape');
      await expect(dialog(page)).toHaveCount(0);
      await page.getByRole('button', { name: 'Add message' }).click();
      await expect(cards(page).first()).toBeFocused();

      if (!panelScrolls) {
        await expectFrameVisible(page);
      }

      await wheelTo(page, listBox, last);
      await wheelTo(page, listBox, addButton(page));
      await expect.poll(() => fullyVisible(cancelButton(page))).toBe(true);
    });
  }
});
