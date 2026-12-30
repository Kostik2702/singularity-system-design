import { expect, test, type Page } from '@playwright/test';
import { fileText } from '@tests/e2e/contracts/support/world';
import {
  alerts,
  createSchema,
  FIRST_SCHEMA,
  schemaItem,
  startPersistent,
  byTestId,
} from './support';

// SSD-835, S-19: строка пропавшей схемы уходит из списка вместе с фокусом клавиатуры, и он переходит на соседнюю.
// Ожидания - из сценария и FR-10. Файлы убирают из карты, в которой хранилище страницы их держит (как в
// schema-gone.spec.ts): удаления у тестовой ручки нет.

test.use({ locale: 'en-US' });

declare global {
  interface Window {
    __MAPS__?: Set<Map<unknown, unknown>>;
  }
}
type Entry = { id: string; name: string; file: string };
const OPENED = 'Kept';
const REASON =
  /^Could not open the diagram “(.+)”\. It is no longer in the project: the diagram was removed outside this window\.$/;

/** Путь project.json открытого проекта в хранилище страницы. */
function manifestOf(page: Page): Promise<string> {
  return page.evaluate(() => {
    for (const map of window.__MAPS__!) {
      for (const key of map.keys()) {
        if (typeof key === 'string' && key.endsWith('/project.json')) {
          return key;
        }
      }
    }

    throw new Error('в хранилище страницы нет project.json');
  });
}

/** Все схемы, кроме `kept`, убирают из проекта: и записи, и файлы. */
async function takeOthers(page: Page, kept: string): Promise<void> {
  const manifest = await manifestOf(page);
  const raw = JSON.parse((await fileText(page, manifest))!) as { schemas: Entry[] };
  const gone = raw.schemas.filter((entry) => entry.name !== kept);

  expect(gone).toHaveLength(raw.schemas.length - 1);
  const files = gone.map((entry) => manifest.replace(/project\.json$/, entry.file));
  const left = await page.evaluate(
    async ([path, text, paths]) => {
      await window.__SSD_TEST__!.putFile(path, text);

      for (const map of window.__MAPS__!) {
        for (const file of paths) {
          map.delete(file);
        }
      }

      return paths.filter((file) => [...window.__MAPS__!].some((map) => map.has(file)));
    },
    [
      manifest,
      JSON.stringify({ ...raw, schemas: raw.schemas.filter((entry) => entry.name === kept) }),
      files,
    ] as const,
  );

  expect(left).toEqual([]);
}

/** Проект со схемами `names` в этом порядке, на листе - `OPENED`. */
async function project(page: Page, names: string[]): Promise<void> {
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
  await startPersistent(page, true);

  for (const name of names) {
    await createSchema(page, name);
  }

  // первую схему проекта сделал сам интерфейс: её удаляют, чтобы порядок был только из `names`
  await schemaItem(page, FIRST_SCHEMA).hover();
  await schemaItem(page, FIRST_SCHEMA).getByRole('button', { name: 'Delete diagram' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(byTestId(page, 'schema-item')).toHaveCount(names.length);
  const row = schemaItem(page, OPENED);

  if ((await row.getAttribute('data-active')) !== 'true') {
    await row.getByRole('button').first().click();
  }

  await expect(row).toHaveAttribute('data-active', 'true');
}

for (const [names, pressed] of [
  [[OPENED, 'Gone'], 'Gone'],
  [['Gone', OPENED], 'Gone'],
  [[OPENED, 'Gone', 'Absent'], 'Gone'],
  [['Absent', OPENED, 'Gone'], 'Gone'],
] as const) {
  test(`S-19: ${names.join(', ')}; Enter на «${pressed}» - строки нет, фокус на строке открытой`, async ({
    page,
  }) => {
    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));
    await project(page, [...names]);
    await takeOthers(page, OPENED);
    const target = schemaItem(page, pressed).getByRole('button').first();

    await target.focus();
    await page.keyboard.press('Enter');
    await expect(alerts(page)).toHaveCount(1);
    await expect(alerts(page)).toHaveText(REASON);
    await expect(byTestId(page, 'schema-item')).toHaveCount(1);
    const row = schemaItem(page, OPENED).getByRole('button');

    await expect(row.first()).toBeFocused();
    // дальше по порядку, а не с начала страницы: следующая кнопка той же строки, назад - «+» над списком
    await page.keyboard.press('Tab');
    await expect(row.nth(1)).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(row.first()).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(byTestId(page, 'create-schema')).toBeFocused();
    expect(errors).toEqual([]);
  });
}

test('вопрос об удалении, вынесенный из списка: зажатый на корзине Enter схему не удаляет', async ({
  page,
}) => {
  await startPersistent(page, true);
  await createSchema(page, 'Second');
  const bin = schemaItem(page, FIRST_SCHEMA).getByRole('button', { name: 'Delete diagram' });

  await bin.focus();
  await page.keyboard.down('Enter');
  const question = page.getByRole('dialog');

  await expect(question).toContainText(`“${FIRST_SCHEMA}” (1 of 2)`);
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();

  for (let i = 0; i < 15; i += 1) {
    await page.keyboard.down('Enter');
  }

  await page.keyboard.up('Enter');
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(byTestId(page, 'schema-item')).toHaveCount(2);
});
