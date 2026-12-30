// SSD-790 (tester): in the browser, S-1 (rows 1 and 4, at the entry into the project) and S-4 (row 3): what the person
// reads when the file of a diagram holds another one, and after that diagram is deleted. Texts: the approved ones.
import { expect, test, type Page } from '@playwright/test';
import { LANGUAGES, say } from '@tests/storage/foreign-file/texts';
import type { Language } from '@tests/storage/foreign-file/texts';
import { rows, byTestId } from './support';

const SNAPSHOT_KEY = 'ssd.web-storage.v1';
const DIR = '/projects/shop';
const PATH = `${DIR}/schemas/a.json`;

function schema(id: string, name: string): string {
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

const SCHEMA_A = schema('sch_a', 'Заказы');
const SCHEMA_B = schema('sch_b', 'Оплата');
const OUTSIDER = schema('sch_z', 'Чужая');

const OPEN: Record<Language, string> = {
  ru: 'Не удалось открыть схему «Заказы».',
  en: 'Could not open the diagram “Заказы”.',
  uk: 'Не вдалося відкрити схему «Заказы».',
};

async function enter(page: Page, language: Language, left: string, right: string): Promise<void> {
  const files: Record<string, string> = {
    '/settings.json': JSON.stringify({
      formatVersion: 1,
      language,
      theme: 'dark',
      autosave: true,
      projectsRoot: null,
    }),
    [`${DIR}/project.json`]: JSON.stringify({
      formatVersion: 1,
      id: 'prj_shop',
      name: 'Магазин',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      schemas: [
        { id: 'sch_a', file: 'schemas/a.json', name: 'Заказы' },
        { id: 'sch_b', file: 'schemas/b.json', name: 'Оплата' },
      ],
    }),
    [PATH]: left,
    [`${DIR}/schemas/b.json`]: right,
  };

  await page.addInitScript(
    ([key, all]) => {
      if (sessionStorage.getItem(key as string)) {
        return;
      }

      const dirs = new Set<string>();
      const nodes: { path: string; kind: string; data?: string }[] = [];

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

      const folders = [...dirs].map((path) => ({ path, kind: 'dir' }));

      sessionStorage.setItem(
        key as string,
        JSON.stringify({ version: 1, nodes: [...folders, ...nodes] }),
      );
    },
    [SNAPSHOT_KEY, files] as const,
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?storage=session');
  await rows(page).filter({ hasText: 'Магазин' }).click();
  await expect(byTestId(page, 'schema-item')).toHaveCount(2);
}

for (const language of LANGUAGES) {
  test(`S-1 the file holds another diagram of the project (${language})`, async ({ page }) => {
    await enter(page, language, SCHEMA_B, SCHEMA_B);
    await expect(page.getByRole('alert')).toHaveText(
      `${OPEN[language]} ${say('schemaFileForeign', language, { path: PATH, owner: 'Оплата' })}`,
    );
  });

  test(`S-1 the file holds a diagram that is not in the project (${language})`, async ({
    page,
  }) => {
    await enter(page, language, OUTSIDER, SCHEMA_B);
    await expect(page.getByRole('alert')).toHaveText(
      `${OPEN[language]} ${say('schemaFileOutsider', language, { path: PATH, owner: 'Чужая' })}`,
    );
  });
}

test('S-4 swapped files, the diagram deleted: one yellow bar, closed by its button', async ({
  page,
}) => {
  await enter(page, 'ru', SCHEMA_B, SCHEMA_A);
  await expect(page.getByRole('alert')).toBeVisible();
  const item = byTestId(page, 'schema-item').filter({ hasText: 'Заказы' });

  await item.hover();
  await item.getByRole('button', { name: 'Удалить схему' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
  const bar = byTestId(page, 'warning-bars').getByRole('status');

  await expect(bar).toHaveText(
    say('deletedFileKept', 'ru', { name: 'Заказы', owner: 'Оплата', path: PATH, file: 'b.json' }),
  );
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(byTestId(page, 'title-block')).toHaveCount(0);
  await page.getByRole('button', { name: 'Закрыть' }).click();
  await expect(bar).toHaveCount(0);
});
