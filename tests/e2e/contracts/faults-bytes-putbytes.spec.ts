// SSD-596 (tester, T-full), check of SSD-585: the test handle `__SSD_TEST__.putBytes` puts raw bytes into the storage
// the window reads, through the `sessionStorage` snapshot (they survive a reload), and with it С-21 is checked through
// the window for a C that is not UTF-8: a C that appeared on disk after the read (cp1251, binary with NUL) is copied
// to the .bak.json byte for byte before the app writes C (requirements.md:1471, review-epic R1-1); a failed copy
// leaves C byte for byte as it was and writes no copy. Oracles are hand-written byte arrays read from the snapshot
// past the app.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  diskText,
  rows,
  saveStatus,
  saved,
  tokenWorld,
  type ContractsFile,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, openWorld, selectEdge, type World } from './support/world';

test.use({ locale: 'en-US' });

const KEY = 'ssd.web-storage.v1';
const BACKUP = /\.contracts\.\d{8}T\d{6}Z\.bak\.json$/;

function ascii(content: string) {
  return [...content].map((character) => character.charCodeAt(0));
}

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

// «Привет» in cp1251 by the code page: П=CF р=F0 и=E8 в=E2 е=E5 т=F2
const CP1251 = [
  ...ascii('{"formatVersion": 1, "edges": "'),
  0xcf,
  0xf0,
  0xe8,
  0xe2,
  0xe5,
  0xf2,
  ...ascii('"}'),
];
// a PNG header, then NUL, 0xFF, an invalid UTF-8 pair (C3 28), a lone continuation byte and 0xFE
const BINARY = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0xc3, 0x28, 0x00, 0x80, 0xfe,
];

const WITHOUT_CONTRACTS: World = { ...tokenWorld(), contracts: null };
const PROMISED: World = {
  ...tokenWorld(),
  edges: tokenWorld().edges.map((edge) =>
    edge.id === 'e_web_auth' ? { ...edge, count: 2 } : edge,
  ),
  contracts: null,
};

function putBytes(page: Page, path: string, bytes: number[]) {
  return page.evaluate(
    ([filePath, content]) =>
      window.__SSD_TEST__!.putBytes(filePath as string, Uint8Array.from(content as number[])),
    [path, bytes] as const,
  );
}

/** Bytes of a storage file from the snapshot (null: no such file). */
function bytesOf(page: Page, path: string): Promise<number[] | null> {
  return page.evaluate(
    ([key, filePath]) => {
      const snap = JSON.parse(window.sessionStorage.getItem(key!) ?? '{"nodes":[]}') as {
        nodes: { path: string; data?: string }[];
      };
      const item = snap.nodes.find((node) => node.path === filePath);

      return item?.data === undefined
        ? null
        : [...atob(item.data)].map((character) => character.charCodeAt(0));
    },
    [KEY, path] as const,
  );
}

async function backupPaths(page: Page): Promise<string[]> {
  const all = await page.evaluate((key) => {
    const snap = JSON.parse(window.sessionStorage.getItem(key) ?? '{"nodes":[]}') as {
      nodes: { path: string; kind: string }[];
    };

    return snap.nodes.filter((node) => node.kind === 'file').map((node) => node.path);
  }, KEY);

  return all.filter((filePath) => BACKUP.test(filePath));
}

function parsed(content: string | null): ContractsFile | null {
  try {
    return content === null ? null : (JSON.parse(content) as ContractsFile);
  } catch {
    return null; // the placed C is not JSON (binary) until the app writes its own
  }
}

/** Waits until C on the «disk» is JSON that satisfies `until`; the placed non-JSON bytes do not stop the wait. */
async function waitForContracts(
  page: Page,
  contractsPath: string,
  until: (contractsFile: ContractsFile) => boolean,
): Promise<ContractsFile> {
  const text = await diskText(page, contractsPath, (content) => {
    const contractsFile = parsed(content);

    return contractsFile !== null && until(contractsFile);
  });

  return parsed(text)!;
}

async function setAutosave(page: Page): Promise<void> {
  const autosaveSwitch = page.locator('[data-testid=autosave-switch]:visible').first();

  if ((await autosaveSwitch.getAttribute('aria-checked')) !== 'true') {
    await autosaveSwitch.click();
  }

  await expect(autosaveSwitch).toHaveAttribute('aria-checked', 'true');
}

/** No C at the read, autosave on, the contracts of Web App → Auth Service open; then `bytes` appear as C. */
async function appearAfterRead(page: Page, bytes: number[]): Promise<{ contractsPath: string }> {
  const { contractsPath } = await openWorld(page, WITHOUT_CONTRACTS);

  await setAutosave(page);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(button(page, 'Add contract')).toBeVisible();
  expect(await bytesOf(page, contractsPath)).toBeNull();
  await putBytes(page, contractsPath, bytes);
  // control: the bytes are in the snapshot exactly as placed, before the app reads them
  expect(await bytesOf(page, contractsPath)).toEqual(bytes);

  return { contractsPath };
}

test('SSD-596 PB1 putBytes: cp1251 bytes are in the snapshot, survive a reload, the window reads them and copies them byte for byte', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, PROMISED);

  expect(await bytesOf(page, contractsPath)).toBeNull();
  await putBytes(page, contractsPath, CP1251);
  expect(await bytesOf(page, contractsPath)).toEqual(CP1251);
  await page.reload();
  expect(await bytesOf(page, contractsPath)).toEqual(CP1251);
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  await button(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(button(page, 'Add contract')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  const backups = await backupPaths(page);

  expect(backups).toHaveLength(1);
  expect(await bytesOf(page, backups[0]!)).toEqual(CP1251);
});

for (const [name, bytes] of [
  ['cp1251', CP1251],
  ['binary with NUL and invalid UTF-8', BINARY],
] as const) {
  test(`SSD-596 PB2 С-21: a C (${name}) appeared after the read — the copy is byte for byte, then C from the app`, async ({
    page,
  }) => {
    const { contractsPath } = await appearAfterRead(page, [...bytes]);

    await button(page, 'Add contract').click();
    await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
    await waitForContracts(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.path === '/me',
    );
    await saved(page);
    const bar = page.getByText(/Another file was in place of the contracts file/);

    await expect(bar).toBeVisible();
    const backups = await backupPaths(page);

    expect(backups).toHaveLength(1);
    await expect(bar).toContainText(backups[0]!.split('/').pop()!);
    expect(await bytesOf(page, backups[0]!)).toEqual([...bytes]);
    const contractsFile = await waitForContracts(page, contractsPath, () => true);

    expect(contractsFile.edges.e_web_auth?.map((response) => response['path'])).toEqual(['/me']);
  });
}

test('SSD-596 PB3 С-21: a cp1251 C appeared, the copy fails — save error, C byte for byte as it was, no copy', async ({
  page,
}) => {
  const { contractsPath } = await appearAfterRead(page, CP1251);

  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.bak.json'));
  await button(page, 'Add contract').click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'error', { timeout: 15_000 });
  expect(await bytesOf(page, contractsPath)).toEqual(CP1251);
  expect(await backupPaths(page)).toEqual([]);
  await expect(page.getByText(/appeared on disk/)).toHaveCount(0);
});
