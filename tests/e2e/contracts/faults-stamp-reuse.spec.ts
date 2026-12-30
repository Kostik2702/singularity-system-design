// SSD-601 (tester, T-full), check of SSD-597 through the window: the write of C itself fails after the copy (the
// web storage's failNextWrite('.contracts.json'); the copy is a write of a `.bak.json` and is not hit). Owner's
// decision 2026-12-19: the repeat makes no second copy of the same content, and the С-21 bar names that single copy
// when the write passes. Case B: a C appeared after the read, Ctrl+S fails, Ctrl+S again passes. Case A: «Start over»
// on a damaged C fails, «Start over» again passes. Oracles: the criteria and the web storage snapshot.
import { expect, test, type Page } from '@playwright/test';
import {
  contractsOnDisk,
  diskText,
  rows,
  saved,
  schemaPathOf,
  tokenWorld,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US' });

const KEY = 'ssd.web-storage.v1';
// every copy, with or without the -N suffix of a clash
const BACKUP = /\.bak\.json$/;
const BROKEN = '{"formatVersion": 1, "edges": "oops"}';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

function asideBar(page: Page) {
  return page.getByText(/appeared on disk after the contracts were read/);
}

async function backupPaths(page: Page): Promise<string[]> {
  const all = await page.evaluate((key) => {
    const snap = JSON.parse(window.sessionStorage.getItem(key) ?? '{"nodes":[]}') as {
      nodes: { path: string; kind: string }[];
    };

    return snap.nodes.filter((node) => node.kind === 'file').map((node) => node.path);
  }, KEY);

  return all.filter((path) => BACKUP.test(path)).sort();
}

test('SSD-597 B: C fails after the copy — no bar, one copy; the repeat saves, the bar names that one copy', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });
  const autosaveSwitch = page.locator('[data-testid=autosave-switch]:visible').first();

  if ((await autosaveSwitch.getAttribute('aria-checked')) === 'true') {
    await autosaveSwitch.click();
  }

  await expect(autosaveSwitch).toHaveAttribute('aria-checked', 'false');
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(button(page, 'Add contract')).toBeVisible();
  const content = await diskText(page, schemaPathOf(contractsPath), (content) => content !== null);
  const appeared = JSON.stringify({
    formatVersion: 1,
    schemaId: (JSON.parse(content!) as { id: string }).id,
    edges: { e_web_auth: [{ id: 'c_sync', form: 'http', method: 'DELETE', path: '/sync' }] },
  });

  await page.evaluate(([path, content]) => window.__SSD_TEST__!.putFile(path!, content!), [
    contractsPath,
    appeared,
  ] as const);
  await button(page, 'Add contract').click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.contracts.json'));
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByText(/Could not save the diagram's contracts/)).toBeVisible();
  // C is as it appeared, the copy lies next to it, and the bar waits for the write that passes
  expect(await diskText(page, contractsPath, (content) => content !== null)).toBe(appeared);
  const backups = await backupPaths(page);

  expect(backups).toHaveLength(1);
  expect(await diskText(page, backups[0]!, (content) => content !== null)).toBe(appeared);
  await expect(asideBar(page)).toHaveCount(0);
  // the repeat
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

test('SSD-597 A: «Start over» fails at the empty C after the copy; the repeat passes — one copy, the message names it', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), rawContracts: BROKEN });

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.contracts.json'));
  await button(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(page.getByText(/Could not start over/)).toBeVisible();
  expect(await diskText(page, contractsPath, (content) => content !== null)).toBe(BROKEN);
  const backups = await backupPaths(page);

  expect(backups).toHaveLength(1);
  // the repeat
  await button(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(button(page, 'Add contract')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  expect((await contractsOnDisk(page, contractsPath, () => true)).edges).toEqual({});
  expect(await backupPaths(page)).toEqual(backups);
  expect(await diskText(page, backups[0]!, (content) => content !== null)).toBe(BROKEN);
  // owner's decision 2026-12-19 (SSD-598): the announcement carries no name; the С-21 bar names the single copy
  await expect(page.getByText('Contracts started over', { exact: true })).toHaveCount(1);
  await expect(
    page.getByText(
      `Contracts started over. The previous file has been kept next to it as ${backups[0]!}.`,
    ),
  ).toHaveCount(1);
});
