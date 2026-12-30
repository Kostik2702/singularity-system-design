// Helpers shared by the suites on failed writes of the contracts file: faults-states and faults-stamp*.
import { expect, type Page } from '@playwright/test';
import { enterAuth, put, schemaIdOf, setAutosave } from '@tests/fixtures/contracts/states';
import { tokenWorld } from '@tests/fixtures/contracts/two-files';
import { openWorld } from './world';

export function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

/** The bar about a contracts file that appeared on disk after the contracts had been read. */
export function asideBar(page: Page) {
  return page.getByText(/appeared on disk after the contracts were read/);
}

/** Paths of the files in the snapshot of the storage (the "disk" of the session) that match `pattern`. */
export async function diskPaths(page: Page, pattern: RegExp): Promise<string[]> {
  const all = await page.evaluate(() => {
    const snap = JSON.parse(
      window.sessionStorage.getItem('ssd.web-storage.v1') ?? '{"nodes":[]}',
    ) as {
      nodes: { path: string; kind: string }[];
    };

    return snap.nodes
      .filter((schemaNode) => schemaNode.kind === 'file')
      .map((schemaNode) => schemaNode.path);
  });

  return all.filter((filePath) => pattern.test(filePath));
}

/** Presses «Start over» and confirms it in the dialog. */
export async function startOver(page: Page): Promise<void> {
  await button(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
}

/**
 * Opens the contracts of the edge with autosave off, lets a contracts file appear on disk after the read and adds a
 * contract over it. Autosave is off so that the test decides when the write happens.
 */
export async function addOverAppearedFile(
  page: Page,
): Promise<{ contractsPath: string; appeared: string }> {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

  await setAutosave(page, { isOn: false });
  await enterAuth(page);
  await expect(button(page, 'Add contract')).toBeVisible();
  const appeared = JSON.stringify({
    formatVersion: 1,
    schemaId: await schemaIdOf(page, contractsPath),
    edges: { e_web_auth: [{ id: 'c_sync', form: 'http', method: 'DELETE', path: '/sync' }] },
  });

  await put(page, contractsPath, appeared);
  await button(page, 'Add contract').click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');

  return { contractsPath, appeared };
}
