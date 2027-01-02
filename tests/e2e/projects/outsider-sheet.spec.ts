// A diagram is deleted while a sheet of a diagram outside the project lies in place of its file: the file stays and one
// yellow bar says so, whatever opens next, however long the words, and the cross of the bar can be pressed.
import { expect, test, type Page } from '@playwright/test';
import { say } from '@tests/storage/foreign-file/texts';
import { schemaItem } from '@tests/e2e/save/support';
import { byTestId, rows, schemaText } from './support';

const SNAPSHOT_KEY = 'ssd.web-storage.v1';
const ORDERS = { id: 'sch_a', file: 'schemas/a.json', name: 'Заказы' };
const BILLING = { id: 'sch_b', file: 'schemas/b.json', name: 'Оплата' };
const OUTSIDER = schemaText('sch_z', 'Чужая');

interface Shop {
  dir?: string;
  /** What lies in a.json; the sheet outside the project by default. */
  left?: string;
  /** What lies in b.json; `null`: the project has no second diagram. */
  right?: string | null;
  size?: { width: number; height: number };
}

const DIR = '/projects/shop';
const LONG_DIR = `/projects/${'очень-длинная-папка-'.repeat(12)}shop`;

function nodesOf(files: Record<string, string>) {
  const dirs = new Set<string>();
  const nodes: object[] = [];

  for (const [path, text] of Object.entries(files)) {
    const parts = path.split('/');

    for (let i = 2; i < parts.length; i += 1) {
      dirs.add(parts.slice(0, i).join('/'));
    }

    nodes.push({ path, kind: 'file', data: Buffer.from(text).toString('base64') });
  }

  return [...[...dirs].map((path) => ({ path, kind: 'dir' })), ...nodes];
}

async function enter(page: Page, shop: Shop = {}): Promise<void> {
  const { dir = DIR, left = OUTSIDER, right = schemaText('sch_b', 'Оплата') } = shop;
  const schemas = right === null ? [ORDERS] : [ORDERS, BILLING];
  const files: Record<string, string> = {
    '/settings.json': JSON.stringify({
      formatVersion: 1,
      language: 'ru',
      theme: 'dark',
      autosave: true,
      projectsRoot: null,
    }),
    [`${dir}/project.json`]: JSON.stringify({
      formatVersion: 1,
      id: 'prj_shop',
      name: 'Магазин',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      schemas,
    }),
    [`${dir}/${ORDERS.file}`]: left,
  };

  if (right !== null) {
    files[`${dir}/${BILLING.file}`] = right;
  }

  await page.addInitScript(
    ([key, snapshot]) => {
      if (sessionStorage.getItem(key) === null) {
        sessionStorage.setItem(key, snapshot);
      }
    },
    [SNAPSHOT_KEY, JSON.stringify({ version: 1, nodes: nodesOf(files) })] as const,
  );

  await page.setViewportSize(shop.size ?? { width: 1280, height: 800 });
  await page.goto('/?storage=session');
  await rows(page).filter({ hasText: 'Магазин' }).click();
  await expect(byTestId(page, 'schema-item')).toHaveCount(schemas.length);
}

async function textOnDisk(page: Page, path: string): Promise<string | null> {
  const data = await page.evaluate(
    ([key, wanted]) => {
      const { nodes } = JSON.parse(sessionStorage.getItem(key) ?? '{"nodes":[]}') as {
        nodes: { path: string; data?: string }[];
      };

      return nodes.find((node) => node.path === wanted)?.data ?? null;
    },
    [SNAPSHOT_KEY, path] as const,
  );

  return data === null ? null : Buffer.from(data, 'base64').toString();
}

async function deleteOrders(page: Page): Promise<void> {
  const orders = schemaItem(page, 'Заказы');

  await orders.hover();
  await orders.getByRole('button', { name: 'Удалить схему' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

function bar(page: Page) {
  return byTestId(page, 'warning-bars').getByRole('status');
}

async function openBilling(page: Page): Promise<void> {
  await schemaItem(page, 'Оплата').click();
  await expect(byTestId(page, 'title-block')).toContainText('Оплата');
}

/** The one yellow bar with the whole text, no red one; its cross takes it away, the file stays. */
async function expectBarAndClose(page: Page, { dir = DIR, owner = 'Чужая', left = OUTSIDER } = {}) {
  const path = `${dir}/${ORDERS.file}`;
  const words = say('deletedFileKeptOutsider', 'ru', { name: 'Заказы', path, owner });

  await expect(bar(page)).toHaveCount(1);
  expect(await bar(page).textContent()).toBe(words);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await bar(page).getByRole('button', { name: 'Закрыть' }).click();
  await expect(bar(page)).toHaveCount(0);
  expect(await textOnDisk(page, path)).toBe(left);
}

test('the other diagram is open: it stays open, the bar is above it', async ({ page }) => {
  await enter(page);
  await openBilling(page);
  await deleteOrders(page);
  await expect(schemaItem(page, 'Заказы')).toHaveCount(0);
  await expect(byTestId(page, 'title-block')).toContainText('Оплата');
  await expectBarAndClose(page);
});

test('the deleted one is on the screen: the other one opens', async ({ page }) => {
  await enter(page, { left: schemaText('sch_a', 'Заказы') });
  await expect(byTestId(page, 'title-block')).toContainText('Заказы');
  await page.evaluate(([path, text]) => window.__SSD_TEST__?.putFile(path, text), [
    `${DIR}/${ORDERS.file}`,
    OUTSIDER,
  ] as const);
  await deleteOrders(page);
  await expect(byTestId(page, 'title-block')).toContainText('Оплата');
  await expectBarAndClose(page);
});

test('the other one does not open: nothing is open, the bar stays yellow', async ({ page }) => {
  await enter(page, { right: '{ not JSON' });
  await deleteOrders(page);
  await expect(schemaItem(page, 'Заказы')).toHaveCount(0);
  await expect(byTestId(page, 'title-block')).toHaveCount(0);
  await expectBarAndClose(page);
});

test('the only diagram of the project: the empty project offers to create one', async ({
  page,
}) => {
  await enter(page, { right: null });
  await deleteOrders(page);
  await expect(byTestId(page, 'create-first-schema')).toBeVisible();
  await expectBarAndClose(page);
});

test.describe('a narrow window and words longer than it', () => {
  /** How far the page and the yellow area stick out of the window to the right. */
  function stickingOut(page: Page) {
    return page.evaluate(() => {
      const area = document.querySelector('[data-testid=warning-bars]');

      return {
        page: document.documentElement.scrollWidth - window.innerWidth,
        bars: (area?.scrollWidth ?? Number.NaN) - (area?.clientWidth ?? 0),
      };
    });
  }

  for (const { what, owner, isCrossInSight } of [
    { what: 'a name of 300 letters', owner: 'Ж'.repeat(300), isCrossInSight: true },
    // The yellow area takes a third of the window and scrolls: the cross is further down
    {
      what: 'a name of 1000 letters with line breaks',
      owner: 'Чужая схема\n'.repeat(84).trim(),
      isCrossInSight: false,
    },
  ]) {
    test(`${what}: nothing sticks out, the cross can be pressed`, async ({ page }) => {
      const left = schemaText('sch_z', owner);

      await enter(page, { dir: LONG_DIR, left, size: { width: 960, height: 600 } });
      await openBilling(page);
      await deleteOrders(page);
      await expect(bar(page)).toHaveCount(1);

      expect(await stickingOut(page)).toEqual({ page: 0, bars: 0 });
      await expect(byTestId(page, 'title-block')).toBeInViewport();

      if (isCrossInSight) {
        await expect(bar(page).getByRole('button', { name: 'Закрыть' })).toBeInViewport();
      }

      await expectBarAndClose(page, { dir: LONG_DIR, owner, left });
    });
  }
});

test('the code of the deletion does not load: told in red, nothing is gone, the next try works', async ({
  page,
}) => {
  const path = `${DIR}/${ORDERS.file}`;
  const code = /contracts\/sweep\/deletion/;
  const own = schemaText('sch_a', 'Заказы');

  await enter(page, { left: own });
  await openBilling(page);
  await page.route(code, (route) => route.abort());
  await deleteOrders(page);

  await expect(page.getByRole('alert')).toContainText('Не удалось удалить схему');
  await expect(schemaItem(page, 'Заказы')).toHaveCount(1);
  expect(await textOnDisk(page, path)).toBe(own);

  await page.unroute(code);
  await deleteOrders(page);

  await expect(schemaItem(page, 'Заказы')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect.poll(() => textOnDisk(page, path)).toBeNull();
});
