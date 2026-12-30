// SSD-592 (tester, T-full), check of SSD-579 / review-epic R1-2 through the window: C is written and only the stamp in
// project.json fails (the web storage's failNextWrite('project.json')). Case B: a C appeared after the read, the save
// fails at the stamp — the С-21 bar names the copy at once, the repeat saves, keeps the bar and makes no second copy.
// Case A: «Start over» on a damaged C with a failed stamp — the list is empty (not «Could not start over»), the disk
// holds the empty C and the copy, and a reload opens what is on the disk. Oracles: SSD-579 criteria, the snapshot.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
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
const BACKUP = /\.contracts\.\d{8}T\d{6}Z\.bak\.json$/;
// JSON, but not a contracts file (the shape is wrong): openWorld reads the text as JSON before placing it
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

  return all.filter((path) => BACKUP.test(path));
}

/**
 * Arms the stamp failure for the write of C that comes next: the storage log is watched, and once a write of the
 * contracts file has started (the storage is slowed so the stamp comes later) the next write of project.json fails.
 */
function armStampFailure(page: Page): Promise<void> {
  return page.evaluate(async () => {
    const handle = window.__SSD_TEST__!;

    handle.startLog();
    handle.takeLog();
    handle.setDelay(80);

    for (let i = 0; i < 1500; i++) {
      if (
        handle
          .takeLog()
          .some((entry) => entry.op === 'writeText' && entry.path.endsWith('.contracts.json'))
      ) {
        handle.failNextWrite('project.json');

        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    throw new Error('no write of C seen');
  });
}

test('R1-2 B: a C appeared, the save fails at the stamp — the copy is named at once; the repeat keeps it, one copy', async ({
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
  const armed = armStampFailure(page);

  await page.keyboard.press('ControlOrMeta+s');
  await armed;
  // C is ours on disk (the write went through), the save is reported as failed: the failure was the stamp
  await contractsOnDisk(
    page,
    contractsPath,
    (contracts) => contracts.edges.e_web_auth?.[0]?.path === '/me',
  );
  await expect(page.getByText(/Could not save the diagram's contracts/)).toBeVisible();
  await page.evaluate(() => window.__SSD_TEST__!.setDelay(0));
  const backups = await backupPaths(page);

  expect(backups).toHaveLength(1);
  await expect(asideBar(page)).toBeVisible();
  await expect(asideBar(page)).toContainText(backups[0]!);
  // the repeat
  await page.keyboard.press('ControlOrMeta+s');
  await saved(page);
  await expect(page.getByText(/Could not save the diagram's contracts/)).toHaveCount(0);
  await expect(asideBar(page)).toContainText(backups[0]!);
  expect(await backupPaths(page)).toEqual(backups);
});

test('R1-2 A: «Start over» on a damaged C with a failed stamp — empty list by the disk, one copy; a reload opens the disk', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), rawContracts: BROKEN });

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('project.json'));
  await button(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(button(page, 'Add contract')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText(/Could not start over/)).toHaveCount(0);
  const contracts = await contractsOnDisk(page, contractsPath, () => true);

  expect(contracts.edges).toEqual({});
  const backups = await backupPaths(page);

  expect(backups).toHaveLength(1);
  expect(await diskText(page, backups[0]!, (content) => content !== null)).toBe(BROKEN);
  // a reload reads the disk: the empty file, no block
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(button(page, 'Add contract')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toHaveCount(0);
  expect(await backupPaths(page)).toEqual(backups);
});
