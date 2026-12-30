// SSD-610 (CT-T7c): NFR-23 — файл контрактов не читается и не пишется без нужды (architecture.md §5.1, §5.3
// «Ленивость»; requirements.md S-20.8, S-20.9). Пара PERF500-C подкладывается `putPair` (веб-хранилище в памяти без
// `?storage=session`); оракул — журнал тестовой ручки `__SSD_TEST__` (§7.7): операции `{op, path}` хранилища.
// Рядом с каждой проверкой «путей C нет» стоит контроль: тот же журнал за то же окно содержит запись файла схемы
// (журнал вёл запись и сохранение было), иначе пустой отбор ничего не доказывает.
import { expect, test, type Page } from '@playwright/test';
import { edges, nodes, byTestId } from '@tests/e2e/editor/support';
import { putPair, takeLog, type Placed } from './support/nfr';

test.use({ locale: 'en-US' });

type Entry = { op: string; path: string };

function onContractsPath(log: Entry[]) {
  return log.filter((entry) => entry.path.endsWith('.contracts.json'));
}

function writtenSchemas(log: Entry[], placed: Placed) {
  return log.filter((entry) => entry.op === 'writeText' && entry.path === placed.schemaPath);
}

/** Журнал до первой записи файла схемы (автосохранение); собранное по пути возвращается целиком. */
async function untilSchemaSaved(page: Page, placed: Placed): Promise<Entry[]> {
  const seen: Entry[] = [];

  await expect
    .poll(
      async () => {
        seen.push(...(await takeLog(page)));

        return writtenSchemas(seen, placed).length;
      },
      { timeout: 20_000, message: 'автосохранение файла схемы' },
    )
    .toBeGreaterThan(0);
  // хвост записи (переименование, копия), уже попавший в журнал
  seen.push(...(await takeLog(page)));

  return seen;
}

/** Двигает мышью первый узел листа, центр которого — цель попадания (не под панелью «Схемы проекта» и не за краем
 * окна), и проверяет, что узел сдвинулся: без этого «правка листа» могла не случиться вовсе. */
async function moveNode(page: Page, dx: number): Promise<void> {
  const id = await page.evaluate(() => {
    for (const element of document.querySelectorAll<HTMLElement>('[data-testid=canvas-node]')) {
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;

      if (x < 0 || y < 0 || x + 200 > innerWidth || y + 40 > innerHeight) {
        continue;
      }

      if (document.elementFromPoint(x, y)?.closest('[data-testid=canvas-node]') === element) {
        return element.dataset.nodeId!;
      }
    }

    return null;
  });

  expect(id, 'на листе есть узел, доступный мыши').not.toBeNull();
  const node = page.locator(`[data-testid=canvas-node][data-node-id="${id}"]`);
  const box = (await node.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + 10, { steps: 4 });
  await page.mouse.move(x + dx, y + 20, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await node.boundingBox())!.x).toBeGreaterThan(box.x + dx / 2);
}

/** Выделяет связь HOT_EDGE: узел — событием click (узел у левого края лежит под панелью «Схемы проекта», React Flow
 * слушает click на узле; так же SSD-609), связь — строкой панели по data-edge-id. */
async function hot(page: Page, placed: Placed): Promise<void> {
  const from = JSON.parse(placed.pair.schema).edges.find(
    (edge: { id: string }) => edge.id === placed.pair.hot.edgeId,
  ).from.node as string;

  await page.locator(`[data-testid=canvas-node][data-node-id="${from}"]`).dispatchEvent('click');
  await page
    .locator(`[data-testid=inspector-edge-row][data-edge-id="${placed.pair.hot.edgeId}"]`)
    .click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

test('NFR-23 сессия на PERF500-C без входа и экспорта (выделить, двигать, удалить и отменить связь с контрактами, сохранить) — журнал без *.contracts.json', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const placed = await putPair(page, 'PERF500-C');

  // открытие: C не читается; контроль — журнал открытия видит чтение S
  expect(onContractsPath(placed.openLog)).toEqual([]);
  expect(
    placed.openLog.some((entry) => entry.op === 'readText' && entry.path === placed.schemaPath),
  ).toBe(true);

  await hot(page, placed);
  await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (5)');
  await moveNode(page, 60);
  await hot(page, placed);
  await byTestId(page, 'inspector-delete').click();
  await expect(edges(page)).toHaveCount(699);
  await byTestId(page, 'btn-undo').click();
  await expect(edges(page)).toHaveCount(700);
  await expect(nodes(page)).toHaveCount(500);
  const log = await untilSchemaSaved(page, placed);

  console.log(
    `NFR-23 session log ops=${log.length} S-writes=${writtenSchemas(log, placed).length}`,
  );
  expect(writtenSchemas(log, placed).length).toBeGreaterThan(0);
  expect(onContractsPath(log), 'журнал сессии без входа: операций с файлом контрактов нет').toEqual(
    [],
  );
});

test('NFR-23 правка листа при загруженных и чистых контрактах — 0 записей C', async ({ page }) => {
  test.setTimeout(180_000);
  const placed = await putPair(page, 'PERF500-C');
  const back = async () => {
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await expect(nodes(page)).toHaveCount(500, { timeout: 30_000 });
  };

  // (1) вход и просмотр без правок: C прочитан (контроль журнала), возврат, правка листа — C не пишется
  await hot(page, placed);
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contract-row')).toHaveCount(5, { timeout: 30_000 });
  const read = await takeLog(page);

  expect(read.some((entry) => entry.op === 'readText' && entry.path === placed.contractsPath)).toBe(
    true,
  );
  await back();
  await takeLog(page);
  await moveNode(page, 60);
  const after1 = await untilSchemaSaved(page, placed);

  expect(
    onContractsPath(after1).filter((entry) => entry.op !== 'readText'),
    'после просмотра: правка листа не пишет C',
  ).toEqual([]);

  // (2) правка контракта, C записан и чист (удержан для отмены), возврат, правка листа — C не пишется
  await hot(page, placed);
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contract-row')).toHaveCount(5, { timeout: 30_000 });
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('textbox', { name: 'Behavior', exact: true }).fill('NFR-23 edited');
  const contractsWrites: Entry[] = [];

  await expect
    .poll(
      async () => {
        contractsWrites.push(...(await takeLog(page)));

        return contractsWrites.filter(
          (entry) => entry.op === 'writeText' && entry.path === placed.contractsPath,
        ).length;
      },
      { timeout: 30_000, message: 'запись C после правки контракта' },
    )
    .toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await back();
  await takeLog(page);
  await moveNode(page, 60);
  const after2 = await untilSchemaSaved(page, placed);

  console.log(
    `NFR-23 clean-loaded log ops=${after2.length} S-writes=${writtenSchemas(after2, placed).length} C=${JSON.stringify(onContractsPath(after2))}`,
  );
  expect(
    onContractsPath(after2).filter((entry) => entry.op !== 'readText'),
    'C загружен и чист: правка листа не пишет C',
  ).toEqual([]);
  expect(onContractsPath(after2), 'документ удержан: C не перечитывается').toEqual([]);
});
