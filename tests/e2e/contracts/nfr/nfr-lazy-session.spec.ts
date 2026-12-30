// The contracts file is neither read nor written without need; the oracle is the storage log. Each "no contracts path"
// has a control: the same window of the log holds a write of the schema file.
import { expect, test, type Page } from '@playwright/test';
import { edges, nodes, byTestId } from '@tests/e2e/editor/support';
import type { StorageLogEntry } from '@tests/e2e/shared/types';
import { putPair, takeLog, type Placed, backToFullSheet } from '@tests/e2e/contracts/support/nfr';
import { hot } from '@tests/e2e/contracts/support/measure';

test.use({ locale: 'en-US' });

function onContractsPath(log: StorageLogEntry[]) {
  return log.filter((entry) => entry.path.endsWith('.contracts.json'));
}

function writtenSchemas(log: StorageLogEntry[], placed: Placed) {
  return log.filter((entry) => entry.op === 'writeText' && entry.path === placed.schemaPath);
}

async function untilSchemaSaved(page: Page, placed: Placed): Promise<StorageLogEntry[]> {
  const seen: StorageLogEntry[] = [];

  await expect
    .poll(
      async () => {
        seen.push(...(await takeLog(page)));

        return writtenSchemas(seen, placed).length;
      },
      { timeout: 20_000, message: 'autosave of the schema file' },
    )
    .toBeGreaterThan(0);

  // The tail of the write (rename, copy) that is already in the log
  seen.push(...(await takeLog(page)));

  return seen;
}

/**
 * A node under the panel or past the window edge cannot be grabbed; the move is checked, or the "edit of the sheet"
 * might not have happened.
 */
async function moveNode(page: Page, dx: number): Promise<void> {
  const id = await page.evaluate(() => {
    for (const element of document.querySelectorAll<HTMLElement>('[data-testid=canvas-node]')) {
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;

      const isBeforeWindow = x < 0 || y < 0;
      const isPastWindow = x + 200 > innerWidth || y + 40 > innerHeight;

      if (isBeforeWindow || isPastWindow) {
        continue;
      }

      if (document.elementFromPoint(x, y)?.closest('[data-testid=canvas-node]') === element) {
        return element.dataset.nodeId!;
      }
    }

    return null;
  });

  expect(id, 'the sheet has a node the mouse can reach').not.toBeNull();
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

test('a PERF500-C session without entry or export (select, move, delete, undo a contract edge, save) logs no *.contracts.json', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const placed = await putPair(page, 'PERF500-C');

  // Control of "not read": the log of the opening does see the read of the schema file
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
  expect(
    onContractsPath(log),
    'session log without entry: no operations on the contracts file',
  ).toEqual([]);
});

async function enterHotContracts(page: Page, placed: Placed): Promise<void> {
  await hot(page, placed);
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contract-row')).toHaveCount(5, { timeout: 30_000 });
}

async function moveNodeAndSave(page: Page, placed: Placed): Promise<StorageLogEntry[]> {
  await takeLog(page);
  await moveNode(page, 60);

  return untilSchemaSaved(page, placed);
}

/** Edits the first contract, waits for the write of the contracts and returns to the list. */
async function editContract(page: Page, placed: Placed): Promise<void> {
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('textbox', { name: 'Behavior', exact: true }).fill('NFR-23 edited');
  const contractsWrites: StorageLogEntry[] = [];

  await expect
    .poll(
      async () => {
        contractsWrites.push(...(await takeLog(page)));

        return contractsWrites.filter(
          (entry) => entry.op === 'writeText' && entry.path === placed.contractsPath,
        ).length;
      },
      { timeout: 30_000, message: 'write of the contracts after a contract edit' },
    )
    .toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
}

test('a sheet edit with contracts loaded and clean writes the contracts zero times', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const placed = await putPair(page, 'PERF500-C');

  // A view without edits: then an edit of the sheet writes no contracts file
  await enterHotContracts(page, placed);
  const read = await takeLog(page);

  expect(read.some((entry) => entry.op === 'readText' && entry.path === placed.contractsPath)).toBe(
    true,
  );
  await backToFullSheet(page);
  const after1 = await moveNodeAndSave(page, placed);

  expect(
    onContractsPath(after1).filter((entry) => entry.op !== 'readText'),
    'after viewing: a sheet edit does not write the contracts',
  ).toEqual([]);

  // The file is written and clean, the document is held for undo: still no write
  await enterHotContracts(page, placed);
  await editContract(page, placed);
  await backToFullSheet(page);
  const after2 = await moveNodeAndSave(page, placed);

  console.log(
    `NFR-23 clean-loaded log ops=${after2.length} S-writes=${writtenSchemas(after2, placed).length} C=${JSON.stringify(onContractsPath(after2))}`,
  );
  expect(
    onContractsPath(after2).filter((entry) => entry.op !== 'readText'),
    'contracts loaded and clean: a sheet edit does not write them',
  ).toEqual([]);
  expect(onContractsPath(after2), 'the document is held: the contracts are not read again').toEqual(
    [],
  );
});
