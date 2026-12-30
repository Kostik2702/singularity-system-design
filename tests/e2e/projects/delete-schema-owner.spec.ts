// SSD-777 (tester, T-full), S-20 / AC-19: the schema files of A and B were swapped outside the application, the user
// opens A, reads that another diagram lies in the file (SSD-790) and deletes A anyway. A leaves the list, B stays, no
// error of the deletion is shown, a warning says that the file was kept, and the content of B under the name of A is
// whole on the disk. The control: the same clicks on a project
// whose files are in place do remove the file. Expectations come from the ticket and the texts of the interface.
import { expect, test, type Page } from '@playwright/test';
import { say } from '@tests/storage/foreign-file/texts';
import { rows, byTestId } from './support';

const SNAPSHOT_KEY = 'ssd.web-storage.v1';
const DIR = '/projects/shop';

/** The two schemas have different names of nodes, so that the text of one is not taken for the text of the other. */
function schemaText(id: string, name: string): string {
  return JSON.stringify(
    {
      formatVersion: 1,
      id,
      kind: 'architecture',
      name,
      nodes: [{ id: 'n_1', type: 'service', name: `Узел ${name}` }],
      edges: [],
      layout: { nodes: { n_1: { x: 120, y: 120 } }, edges: {} },
    },
    null,
    2,
  );
}

const TEXT_A = schemaText('sch_a', 'Заказы');
const TEXT_B = schemaText('sch_b', 'Оплата');
const PROJECT = JSON.stringify({
  formatVersion: 1,
  id: 'prj_shop',
  name: 'Магазин',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  schemas: [
    { id: 'sch_a', file: 'schemas/a.json', name: 'Заказы' },
    { id: 'sch_b', file: 'schemas/b.json', name: 'Оплата' },
  ],
});

/** The files are on the disk before the page loads; a reload keeps what the application has written since. */
async function seed(page: Page, files: Record<string, string>): Promise<void> {
  await page.addInitScript(
    ([key, all]) => {
      if (sessionStorage.getItem(key as string)) {
        return;
      }

      const dirs = new Set<string>();
      const nodes: { path: string; kind: string; data: string }[] = [];

      for (const [path, text] of Object.entries(all as Record<string, string>)) {
        const parts = path.split('/');

        for (let i = 2; i < parts.length; i++) {
          dirs.add(parts.slice(0, i).join('/'));
        }

        let bin = '';

        for (const byte of new TextEncoder().encode(text)) {
          bin += String.fromCharCode(byte);
        }

        nodes.push({ path, kind: 'file', data: btoa(bin) });
      }

      const all_ = [...[...dirs].map((path) => ({ path, kind: 'dir' })), ...nodes];

      sessionStorage.setItem(key as string, JSON.stringify({ version: 1, nodes: all_ }));
    },
    [SNAPSHOT_KEY, files] as const,
  );
}

/** The files of `schemas/` on the web disk: name -> text. */
function onDisk(page: Page): Promise<Record<string, string>> {
  return page.evaluate(
    ([key, prefix]) => {
      const snap = JSON.parse(sessionStorage.getItem(key!) ?? '{"nodes":[]}') as {
        nodes: { path: string; kind: string; data?: string }[];
      };
      const out: Record<string, string> = {};

      for (const node of snap.nodes) {
        if (node.kind === 'file' && node.path.startsWith(prefix!)) {
          out[node.path.slice(prefix!.length)] = new TextDecoder().decode(
            Uint8Array.from(atob(node.data!), (character) => character.charCodeAt(0)),
          );
        }
      }

      return out;
    },
    [SNAPSHOT_KEY, `${DIR}/schemas/`] as const,
  );
}

function item(page: Page, name: string) {
  return byTestId(page, 'schema-item').filter({ hasText: name });
}

async function openShop(page: Page, left: string, right: string): Promise<void> {
  await seed(page, {
    '/settings.json': JSON.stringify({
      formatVersion: 1,
      language: 'ru',
      theme: 'dark',
      autosave: true,
      projectsRoot: null,
    }),
    [`${DIR}/project.json`]: PROJECT,
    [`${DIR}/schemas/a.json`]: left,
    [`${DIR}/schemas/b.json`]: right,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?storage=session');
  await rows(page).filter({ hasText: 'Магазин' }).click();
  await expect(byTestId(page, 'schema-item')).toHaveCount(2);
  await item(page, 'Заказы').click();
}

async function deleteOrders(page: Page): Promise<void> {
  await item(page, 'Заказы').hover();
  await item(page, 'Заказы').getByRole('button', { name: 'Удалить схему' }).click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toContainText('Удалить схему «Заказы» (1 из 2)?');
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(item(page, 'Заказы')).toHaveCount(0);
  await expect(item(page, 'Оплата')).toHaveCount(1);
  await expect(page.getByText('Не удалось удалить схему')).toHaveCount(0);
}

test('S-20 a schema whose file holds another one is deleted, the content of the live one stays on the disk', async ({
  page,
}) => {
  await openShop(page, TEXT_B, TEXT_A);
  const path = `${DIR}/schemas/a.json`;

  await expect(page.getByRole('alert')).toHaveText(
    `Не удалось открыть схему «Заказы». ${say('schemaFileForeign', 'ru', { path, owner: 'Оплата' })}`,
  );
  await expect(page.getByText(/Файл повреждён|удалите\./)).toHaveCount(0);
  await deleteOrders(page);
  const kept = say('deletedFileKept', 'ru', {
    name: 'Заказы',
    owner: 'Оплата',
    path,
    file: 'b.json',
  });

  await expect(byTestId(page, 'warning-bars').getByRole('status')).toHaveText(kept);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect.poll(() => onDisk(page)).toEqual({ 'a.json': TEXT_B, 'b.json': TEXT_A });
  // the same after a reload: the list comes from the disk, the opening of the project cleans nothing up
  await page.reload();
  await rows(page).filter({ hasText: 'Магазин' }).click();
  await expect(item(page, 'Оплата')).toHaveCount(1);
  await expect(item(page, 'Заказы')).toHaveCount(0);
  expect(await onDisk(page)).toEqual({ 'a.json': TEXT_B, 'b.json': TEXT_A });
});

test('control: with the files in place the same clicks remove the file of the schema', async ({
  page,
}) => {
  await openShop(page, TEXT_A, TEXT_B);
  await expect(byTestId(page, 'title-block')).toContainText('Заказы');
  await deleteOrders(page);
  await expect(byTestId(page, 'warning-bars').getByRole('status')).toHaveCount(0);
  await expect.poll(async () => Object.keys(await onDisk(page))).toEqual(['b.json']);
  expect((await onDisk(page))['b.json']).toBe(TEXT_B);
  await expect(byTestId(page, 'title-block')).toContainText('Оплата');
});
