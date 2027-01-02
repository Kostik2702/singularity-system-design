// The sheet of A was replaced outside with the sheet of B or with contracts of a diagram the project does not have;
// deleting A must keep that file. The control: with files in place the same clicks remove it.
import { expect, test, type Page } from '@playwright/test';
import type { Language } from '@/common/types/i18n/languages';
import { LANGUAGES, say } from '@tests/storage/foreign-file/texts';
import { schemaItem } from '@tests/e2e/save/support';
import { rows, byTestId, schemaText } from './support';

const SNAPSHOT_KEY = 'ssd.web-storage.v1';
const DIR = '/projects/shop';

const TEXT_A = schemaText('sch_a', 'Заказы');
const TEXT_B = schemaText('sch_b', 'Оплата');
/** Of a diagram the project does not have. */
const ORPHAN = `${JSON.stringify(
  {
    formatVersion: 1,
    schemaId: 'sch_gone',
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: '/of/gone' }] },
  },
  null,
  2,
)}\n`;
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

      const entries = [...[...dirs].map((path) => ({ path, kind: 'dir' })), ...nodes];

      sessionStorage.setItem(key as string, JSON.stringify({ version: 1, nodes: entries }));
    },
    [SNAPSHOT_KEY, files] as const,
  );
}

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

/** `sheets`: what lies in a.json and in b.json. */
async function openProject(page: Page, language: Language, [left, right]: [string, string]) {
  await seed(page, {
    '/settings.json': JSON.stringify({
      formatVersion: 1,
      language,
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
}

async function openShop(page: Page, left: string, right: string): Promise<void> {
  await openProject(page, 'ru', [left, right]);
  await schemaItem(page, 'Заказы').click();
}

async function deleteOrders(page: Page): Promise<void> {
  await schemaItem(page, 'Заказы').hover();
  await schemaItem(page, 'Заказы').getByRole('button', { name: 'Удалить схему' }).click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toContainText('Удалить схему «Заказы» (1 из 2)?');
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(schemaItem(page, 'Заказы')).toHaveCount(0);
  await expect(schemaItem(page, 'Оплата')).toHaveCount(1);
  await expect(page.getByText('Не удалось удалить схему')).toHaveCount(0);
}

test('a schema whose file holds another one is deleted, the content of the live one stays on the disk', async ({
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
  // The same after a reload: the list comes from the disk, the opening of the project cleans nothing up
  await page.reload();
  await rows(page).filter({ hasText: 'Магазин' }).click();
  await expect(schemaItem(page, 'Оплата')).toHaveCount(1);
  await expect(schemaItem(page, 'Заказы')).toHaveCount(0);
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

const WORDS: Record<Language, { remove: string; confirm: string }> = {
  ru: { remove: 'Удалить схему', confirm: 'Удалить' },
  en: { remove: 'Delete diagram', confirm: 'Delete' },
  uk: { remove: 'Видалити схему', confirm: 'Видалити' },
};

for (const language of LANGUAGES) {
  // The sheet of B is the specimen: there the same look finds the bar
  for (const { what, content, isTold } of [
    {
      what: 'a file with contracts of a diagram outside the project',
      content: ORPHAN,
      isTold: false,
    },
    { what: 'a file with the sheet of another diagram', content: TEXT_B, isTold: true },
  ]) {
    test(`${language}: ${what} stays, ${isTold ? 'the bar tells' : 'nothing is told'}`, async ({
      page,
    }) => {
      const { remove, confirm } = WORDS[language];
      const path = `${DIR}/schemas/a.json`;
      const values = { name: 'Заказы', owner: 'Оплата', path, file: 'b.json' };

      await openProject(page, language, [content, TEXT_B]);
      await schemaItem(page, 'Оплата').click();
      await expect(byTestId(page, 'title-block')).toContainText('Оплата');
      await schemaItem(page, 'Заказы').hover();
      await schemaItem(page, 'Заказы').getByRole('button', { name: remove }).click();
      await page.getByRole('dialog').getByRole('button', { name: confirm, exact: true }).click();
      await expect(schemaItem(page, 'Заказы')).toHaveCount(0);

      await expect(byTestId(page, 'warning-bars').getByRole('status')).toHaveText(
        isTold ? [say('deletedFileKept', language, values)] : [],
      );
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(await onDisk(page)).toEqual({ 'a.json': content, 'b.json': TEXT_B });
    });
  }
}
