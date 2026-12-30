// The write of the new file itself fails, after the copy of the old one was made. A repeat must not make a second copy
// of the same content, and the bar names the only one.
import { expect, test, type Page } from '@playwright/test';
import {
  contractsOnDisk,
  diskText,
  rows,
  saved,
  tokenWorld,
} from '@tests/fixtures/contracts/two-files';
import { buttonNamed } from '@tests/e2e/shared/locators';
import {
  addOverAppearedFile,
  asideBar,
  diskPaths,
  startOver,
} from '@tests/e2e/contracts/support/faults';
import { enterContracts, openWorld, selectEdge } from '@tests/e2e/contracts/support/world';

test.use({ locale: 'en-US' });

// Every copy, with or without the -N suffix of a clash
const BACKUP = /\.bak\.json$/;
const BROKEN = '{"formatVersion": 1, "edges": "oops"}';

async function backupPaths(page: Page): Promise<string[]> {
  const paths = await diskPaths(page, BACKUP);

  return paths.sort();
}

async function failStartOver(page: Page): Promise<{ contractsPath: string }> {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), rawContracts: BROKEN });

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.contracts.json'));
  await startOver(page);
  await expect(page.getByText(/Could not start over/)).toBeVisible();

  return { contractsPath };
}

test('the contracts write fails after the copy: no bar, one copy; the repeat saves, the bar names that one copy', async ({
  page,
}) => {
  const { contractsPath, appeared } = await addOverAppearedFile(page);

  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.contracts.json'));
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByText(/Could not save the diagram's contracts/)).toBeVisible();
  // The contracts file is as it appeared, the copy lies next to it, and the bar waits for the write that passes
  expect(await diskText(page, contractsPath, (content) => content !== null)).toBe(appeared);
  const backups = await backupPaths(page);

  expect(backups).toHaveLength(1);
  expect(await diskText(page, backups[0]!, (content) => content !== null)).toBe(appeared);
  await expect(asideBar(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+s');
  await saved(page);
  await contractsOnDisk(
    page,
    contractsPath,
    (contracts) => contracts.edges.e_web_auth?.some((contract) => contract.path === '/me') ?? false,
  );
  expect(await backupPaths(page)).toEqual(backups);
  await expect(asideBar(page)).toBeVisible();
  await expect(asideBar(page)).toContainText(backups[0]!);
});

test('"Start over" fails at the empty contracts file after the copy; the repeat passes: one copy, the message names it', async ({
  page,
}) => {
  const { contractsPath } = await failStartOver(page);

  expect(await diskText(page, contractsPath, (content) => content !== null)).toBe(BROKEN);
  const backups = await backupPaths(page);

  expect(backups).toHaveLength(1);
  await startOver(page);
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  expect((await contractsOnDisk(page, contractsPath, () => true)).edges).toEqual({});
  expect(await backupPaths(page)).toEqual(backups);
  expect(await diskText(page, backups[0]!, (content) => content !== null)).toBe(BROKEN);
  // The announcement carries no name of the copy; the bar names it
  await expect(page.getByText('Contracts started over', { exact: true })).toHaveCount(1);
  await expect(
    page.getByText(
      `Contracts started over. The previous file has been kept next to it as ${backups[0]!}.`,
    ),
  ).toHaveCount(1);
});
