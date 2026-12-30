/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  AUTH_WORLD,
  enterContracts,
  fileText,
  openWorld,
  selectEdge,
  viewOf,
} from '@tests/e2e/contracts/support/world';
import {
  createSchema,
  expectState,
  nodeByName,
  schemaItem,
  setAutosave,
  byTestId,
} from '@tests/e2e/save/support';
import { openLive } from './support';

// SSD-922: слово, которое шире окна, переносится внутри него; окно не выше экрана. Ожидания - из сценариев тикета
// (S-1, S-2, S-3, S-5). Окна открывает пользователь: схема с таким названием, кнопки приложения. Чисел ширины текста
// здесь нет: шрифт на Linux рисуется иначе.

test.use({ locale: 'en-US' });

declare global {
  interface Window {
    __MAPS__?: Set<Map<unknown, unknown>>;
  }
}

const LONG = 'W'.repeat(200);
const HUGE = 'W'.repeat(2000);
const PLAIN = 'Payment flow';
/** 199 знаков обычными словами через пробел. */
const WORDS = 'Payment flow between shops and banks '.repeat(6).slice(0, 199);
const OTHER = 'Delivery';
const HEIGHT = 800;

function dialog(page: Page): Locator {
  return page.getByRole('dialog');
}

function answers(page: Page): Locator {
  return dialog(page).getByRole('button');
}

type Paths = { contractsPath: string; schemaPath: string };

async function openNamed(page: Page, name: string): Promise<Paths> {
  const { contractsPath } = await openWorld(page, AUTH_WORLD, {
    schemaName: name,
    viewport: { width: 1280, height: HEIGHT },
  });

  return { contractsPath, schemaPath: contractsPath.replace(/\.contracts\.json$/, '.json') };
}

/** Схему, её запись и контракты убирают из проекта снаружи (как в ../save/saved-apart.spec.ts). */
async function takeOut(page: Page, paths: Paths): Promise<void> {
  const manifest = paths.contractsPath.replace(/\/schemas\/.*$/, '/project.json');
  const raw = JSON.parse((await fileText(page, manifest))!) as { schemas: { file: string }[] };
  const schemas = raw.schemas.filter((schema) => !paths.schemaPath.endsWith(schema.file));

  expect(schemas).toHaveLength(raw.schemas.length - 1);
  await page.evaluate(
    async ([path, text, files]) => {
      await window.__SSD_TEST__!.putFile(path, text);

      for (const map of window.__MAPS__!) {
        for (const file of files) {
          map.delete(file);
        }
      }
    },
    [
      manifest,
      JSON.stringify({ ...raw, schemas }),
      [paths.schemaPath, paths.contractsPath],
    ] as const,
  );
}

type Case = { title: string; open(page: Page, name: string): Promise<void> };
const DELETE: Case = {
  title: 'Delete diagram',
  open: async (page, name) => {
    await openNamed(page, name);
    const row = schemaItem(page, name);

    await row.hover();
    await row.getByRole('button', { name: 'Delete diagram' }).click();
  },
};
const APART: Case = {
  title: 'Diagram saved separately',
  open: async (page, name) => {
    // Карты, в которых хранилище страницы держит файлы: стирания файла у тестовой ручки нет
    await page.addInitScript(() => {
      const maps = (window.__MAPS__ = new Set());
      const set = Map.prototype.set;

      Map.prototype.set = function (key: unknown, value: unknown) {
        if (typeof key === 'string' && key.startsWith('/projects')) {
          maps.add(this);
        }

        return set.call(this, key, value);
      };
    });
    const paths = await openNamed(page, name);

    await createSchema(page, OTHER);
    await expectState(page, 'saved');
    await schemaItem(page, name).click();
    await expect(nodeByName(page, 'Billing')).toHaveCount(1);
    await setAutosave(page, { isOn: true });
    await takeOut(page, paths);
    await nodeByName(page, 'Billing').click();
    await page.keyboard.press('ArrowRight');
  },
};
const LEAVE: Case = {
  title: 'Save changes?',
  open: async (page, name) => {
    await openNamed(page, name);
    await setAutosave(page, { isOn: false });
    await nodeByName(page, 'Billing').click();
    await page.keyboard.press('ArrowRight');
    await expectState(page, 'dirty');
    await byTestId(page, 'btn-back').click();
  },
};
const START_OVER: Case = {
  title: 'Start the contracts over?',
  open: async (page, name) => {
    const { contractsPath } = await openNamed(page, name);

    await page.evaluate(
      (path) => window.__SSD_TEST__!.putFile(path, '{"edges": [oops'),
      contractsPath,
    );
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await page.getByRole('button', { name: 'Start over', exact: true }).click();
  },
};

async function openCase(page: Page, { title, open }: Case, name: string): Promise<void> {
  await open(page, name);
  await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await page.evaluate(() => document.fonts.ready);
}

/** Окно, его прокрутка и всё, что нарисовано текстом: слова за краем окна и слова, разорванные переносом. */
function measure(panel: Locator) {
  return panel.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const outside: string[] = [];
    const torn: string[] = [];
    let text = '';
    let clipped = 0;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const data = node.textContent ?? '';

      text += data;
      const style = getComputedStyle(node.parentElement!);

      if (style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none') {
        clipped += 1;
      }

      for (const match of data.matchAll(/\S+/g)) {
        const range = document.createRange();

        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const lines = [...range.getClientRects()].filter((rect) => rect.width > 0);

        if (new Set(lines.map((rect) => Math.round(rect.top))).size > 1) {
          torn.push(match[0]);
        }

        if (lines.some((rect) => rect.left < box.left || rect.right > box.right)) {
          outside.push(match[0]);
        }
      }
    }

    return {
      left: box.left,
      right: box.right,
      top: box.top,
      bottom: box.bottom,
      width: box.width,
      screen: { width: window.innerWidth, height: window.innerHeight },
      sideways: element.scrollWidth - element.clientWidth,
      down: element.scrollHeight - element.clientHeight,
      outside,
      torn,
      text,
      clipped,
    };
  });
}

type Measured = Awaited<ReturnType<typeof measure>>;

/** Всё содержимое внутри окна, окно на экране, прокручивать нечего. */
function expectInside(measured: Measured): void {
  expect(measured.outside, 'слова за краем окна').toEqual([]);
  expect(measured.sideways, 'прокрутка вбок').toBe(0);
  expect(measured.down, 'прокрутка вниз').toBe(0);
  expect(measured.clipped, 'текст с многоточием').toBe(0);
  expect(measured.left).toBeGreaterThanOrEqual(0);
  expect(measured.top).toBeGreaterThanOrEqual(0);
  expect(measured.right).toBeLessThanOrEqual(measured.screen.width);
  expect(measured.bottom).toBeLessThanOrEqual(measured.screen.height);
}

async function expectAnswersSeen(page: Page, count: number): Promise<void> {
  await expect(answers(page)).toHaveCount(count);

  for (const one of await answers(page).all()) {
    await expect(one).toBeInViewport({ ratio: 1 });
  }
}

for (const [one, count] of [
  [DELETE, 2],
  [APART, 2],
  [LEAVE, 3],
  [START_OVER, 2],
] as const) {
  test(`S-1 «${one.title}»: 200 букв без пробелов внутри окна, 1280 и 390`, async ({ page }) => {
    await openCase(page, one, LONG);

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: HEIGHT });
      const measured = await measure(dialog(page));

      expect(measured.screen.width).toBe(width);
      expect(measured.text).toContain(LONG);
      expectInside(measured);
      expect(
        measured.torn.some((word) => word.includes(LONG)),
        'название перенесено',
      ).toBe(true);
      await expectAnswersSeen(page, count);
    }
  });
}

test('S-2 длинное слово в заголовке окна переносится, ширина окна та же', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: HEIGHT });
  await openLive(page, 'dark');
  await page.getByRole('button', { name: 'Open dialog' }).click();
  const title = dialog(page).getByRole('heading');

  await expect(title).toHaveText('Delete sheet');
  const before = await measure(dialog(page));

  expectInside(before);
  // Окна, где заголовок пишет пользователь, в приложении нет: слово кладётся в заголовок настоящего окна стенда
  await title.evaluate((element, text) => {
    element.firstChild!.nodeValue = text;
  }, LONG);
  const after = await measure(dialog(page));

  expectInside(after);
  expect(after.torn).toEqual([LONG]);
  expect(after.width).toBe(before.width);
  await expectAnswersSeen(page, 2);
});

for (const one of [DELETE, APART]) {
  for (const [what, name] of [
    ['«Payment flow»', PLAIN],
    ['199 знаков словами', WORDS],
  ] as const) {
    test(`S-3 «${one.title}», ${what}: слова целы, прокрутки нет`, async ({ page }) => {
      if (name === WORDS) {
        expect(name).toHaveLength(199);
      }

      await openCase(page, one, name);

      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: HEIGHT });
        const measured = await measure(dialog(page));

        expect(measured.text).toContain(name);
        expect(measured.torn, 'разорванные слова').toEqual([]);
        expectInside(measured);
        await expectAnswersSeen(page, 2);
      }
    });
  }
}

test.describe('S-5: название из 2000 букв, экран 1280 x 800', () => {
  const scroll = (page: Page) =>
    dialog(page).evaluate((element) => ({
      above: element.scrollTop,
      below: element.scrollHeight - element.clientHeight - element.scrollTop,
    }));

  test.beforeEach(async ({ page }) => {
    await openCase(page, DELETE, HUGE);
    const measured = await measure(dialog(page));

    expect(measured.screen).toEqual({ width: 1280, height: HEIGHT });
    expect(measured.outside, 'слова за краем окна').toEqual([]);
    expect(measured.sideways, 'прокрутка вбок').toBe(0);
    expect(measured.top).toBeGreaterThanOrEqual(0);
    expect(measured.bottom).toBeLessThanOrEqual(HEIGHT);
    expect(measured.down, 'содержимое выше окна').toBeGreaterThan(0);
  });

  test('колесо доводит до кнопок, лист под окном стоит, «Cancel» закрывает', async ({ page }) => {
    const sheet = await viewOf(page);

    await dialog(page).hover();
    await page.mouse.wheel(0, 10_000);
    await expect.poll(async () => (await scroll(page)).below).toBeLessThanOrEqual(1);
    await expectAnswersSeen(page, 2);
    // у самого края колесо не достаётся листу
    await page.mouse.wheel(0, 500);
    await page.mouse.wheel(0, -10_000);
    await expect.poll(async () => (await scroll(page)).above).toBe(0);
    await page.mouse.wheel(0, -500);
    await page.mouse.wheel(0, 10_000);
    await expect.poll(async () => (await scroll(page)).below).toBeLessThanOrEqual(1);
    expect(await viewOf(page)).toEqual(sheet);
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(schemaItem(page, HUGE)).toHaveCount(1);
  });

  test('Tab доводит до обеих кнопок и обратно', async ({ page }) => {
    const cancel = dialog(page).getByRole('button', { name: 'Cancel' });
    const remove = dialog(page).getByRole('button', { name: 'Delete' });

    await expect(cancel).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(remove).toBeFocused();
    await expect(remove).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Shift+Tab');
    await expect(cancel).toBeFocused();
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveCount(0);
    await expect(schemaItem(page, HUGE)).toHaveCount(1);
  });
});
