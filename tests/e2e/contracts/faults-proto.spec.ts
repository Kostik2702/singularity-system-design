// SSD-479 CT-T6, группа «сбои»: строка 3.2.6 С-08 — ключ `__proto__` в файле контрактов (каталог дефектов
// docs/test-plan.md §7.2 «ключи прототипа»): файл повреждён, прототип объектов страницы не загрязнён, файл не
// перезаписан правкой листа (критерий 5). Ключ `constructor` — обычная сирота (С-10): ничего не видно, уходит с первой записью C.
// Ожидания — из таблицы 3.2.6 architecture.md и словаря contracts (en), не из кода.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  enterAuth,
  moveAndSaveSchema,
  schemaIdOf,
  startLog,
  takeLog,
  writesTo,
} from '@tests/fixtures/contracts/states';
import {
  blurField,
  contractsOnDisk,
  editor,
  keptBeside,
  rows,
  schemaPathOf,
  TOKEN,
  tokenWorld,
} from '@tests/fixtures/contracts/two-files';
import { fileText, http, openWorld, type World } from './support/world';

test.use({ locale: 'en-US' });

function counted(raw: string): World {
  return {
    ...tokenWorld(),
    edges: tokenWorld().edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, count: 1 } : edge,
    ),
    rawContracts: raw,
  };
}

/** Прототип объектов страницы чист: ни свойств контракта, ни подмены. */
function prototypeClean(page: Page) {
  return page.evaluate(() => {
    const probe = {} as Record<string, unknown>;

    return {
      own: Object.getOwnPropertyNames(Object.prototype).length,
      proto: Object.getPrototypeOf(probe) === Object.prototype,
      leaked: ['id', 'form', 'path', 'title', 'method', '0'].filter((key) => key in probe),
      ctor: probe.constructor === Object,
    };
  });
}

test('С-08 ключ __proto__ в edges: «Contracts file is damaged», прототип не загрязнён, правка листа C не пишет', async ({
  page,
}) => {
  const raw = `{"formatVersion":1,"schemaId":"x","edges":{"__proto__":[${JSON.stringify(TOKEN)}]}}`;
  const { contractsPath } = await openWorld(page, counted(raw));
  const before = await prototypeClean(page);
  // C положен putFile и попадёт в снимок с первой записью приложения: ожидаемые байты — те, что положил openWorld
  const contractsBefore = raw.replace(
    '"schemaId":"x"',
    `"schemaId":"${await schemaIdOf(page, contractsPath)}"`,
  );

  await enterAuth(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  await expect(byTestId(page, 'contracts-block-text')).toContainText(
    contractsPath.split('/').pop()!,
  );
  await expect(rows(page)).toHaveCount(0);
  expect(await prototypeClean(page)).toEqual(before);
  expect(before).toEqual({ own: before.own, proto: true, leaked: [], ctor: true });
  await page.getByRole('button', { name: 'Back to schema' }).first().click();
  await startLog(page);
  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  expect(writesTo(await takeLog(page), contractsPath)).toEqual([]);
  expect(await fileText(page, contractsPath)).toBe(contractsBefore);
});

test('С-08 / С-10 ключ constructor в edges — сирота: список живой связи цел, прототип чист, первая запись C его убирает', async ({
  page,
}) => {
  const ghost = http('c_ghost', { title: 'Ghost call' });
  const raw = `{"formatVersion":1,"schemaId":"x","edges":{"e_web_auth":[${JSON.stringify(TOKEN)}],"constructor":[${JSON.stringify(ghost)}]}}`;
  const { contractsPath } = await openWorld(page, counted(raw));
  const contractsBefore = raw.replace(
    '"schemaId":"x"',
    `"schemaId":"${await schemaIdOf(page, contractsPath)}"`,
  );

  await enterAuth(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Issue token');
  await expect(page.getByText('Ghost call')).toHaveCount(0);
  expect((await prototypeClean(page)).leaked).toEqual([]);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await expect(editor(page)).toBeVisible();
  await blurField(page);
  const after = await contractsOnDisk(
    page,
    contractsPath,
    (contracts) => contracts.edges.e_web_auth?.length === 2,
  );

  expect(Object.keys(after.edges)).toEqual(['e_web_auth']);
  // контракты под этим ключом лежат в копии рядом (SSD-893)
  await keptBeside(page, contractsPath, { was: contractsBefore });
  expect(await prototypeClean(page)).toMatchObject({ proto: true, leaked: [], ctor: true });
});
