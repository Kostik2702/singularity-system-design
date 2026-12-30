// The contracts file is written and only the stamp in project.json fails: the copy must be named at once, and a repeat
// must not make a second one.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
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

const BACKUP = /\.contracts\.\d{8}T\d{6}Z\.bak\.json$/;
// JSON, but not a contracts file (the shape is wrong): openWorld reads the text as JSON before placing it
const BROKEN = '{"formatVersion": 1, "edges": "oops"}';

/**
 * Arms the stamp failure for the next contracts write: the storage log is watched, and once a write of the contracts
 * file has started (the storage is slowed so the stamp comes later) the next write of project.json fails.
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

    throw new Error('no write of the contracts seen');
  });
}

test('a contracts file appeared, the save fails at the stamp: the copy is named at once; the repeat keeps it, one copy', async ({
  page,
}) => {
  const { contractsPath } = await addOverAppearedFile(page);
  const armed = armStampFailure(page);

  await page.keyboard.press('ControlOrMeta+s');
  await armed;
  // The contracts file is ours on disk (the write went through), the save reports a failure: that of the stamp
  await contractsOnDisk(
    page,
    contractsPath,
    (contracts) => contracts.edges.e_web_auth?.[0]?.path === '/me',
  );
  await expect(page.getByText(/Could not save the diagram's contracts/)).toBeVisible();
  await page.evaluate(() => window.__SSD_TEST__!.setDelay(0));
  const backups = await diskPaths(page, BACKUP);

  expect(backups).toHaveLength(1);
  await expect(asideBar(page)).toBeVisible();
  await expect(asideBar(page)).toContainText(backups[0]!);
  await page.keyboard.press('ControlOrMeta+s');
  await saved(page);
  await expect(page.getByText(/Could not save the diagram's contracts/)).toHaveCount(0);
  await expect(asideBar(page)).toContainText(backups[0]!);
  expect(await diskPaths(page, BACKUP)).toEqual(backups);
});

/** Opens the damaged contracts file and presses «Start over» while the stamp in project.json is set to fail. */
async function startOverWithFailedStamp(page: Page): Promise<{ contractsPath: string }> {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), rawContracts: BROKEN });

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('project.json'));
  await startOver(page);
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();

  return { contractsPath };
}

async function reopenAuthContracts(page: Page): Promise<void> {
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
}

test('"Start over" on a damaged contracts file with a failed stamp: empty list per the disk, one copy; a reload opens the disk', async ({
  page,
}) => {
  const { contractsPath } = await startOverWithFailedStamp(page);

  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText(/Could not start over/)).toHaveCount(0);
  const contracts = await contractsOnDisk(page, contractsPath, () => true);

  expect(contracts.edges).toEqual({});
  const backups = await diskPaths(page, BACKUP);

  expect(backups).toHaveLength(1);
  expect(await diskText(page, backups[0]!, (content) => content !== null)).toBe(BROKEN);
  // A reload reads the disk: the empty file, no block
  await reopenAuthContracts(page);
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toHaveCount(0);
  expect(await diskPaths(page, BACKUP)).toEqual(backups);
});
