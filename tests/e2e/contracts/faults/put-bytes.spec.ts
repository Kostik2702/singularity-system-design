// The test handle putBytes puts raw bytes into the storage the window reads. With it, a contracts file that is not
// UTF-8 and appeared after the read must be copied to .bak.json byte for byte before the app writes
// (docs/contracts/requirements.md).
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
import { setAutosave } from '@tests/fixtures/contracts/states';
import { buttonNamed } from '@tests/e2e/shared/locators';
import {
  enterContracts,
  openWorld,
  selectEdge,
  type World,
} from '@tests/e2e/contracts/support/world';
import { bytesOf, backupPaths } from '@tests/e2e/contracts/support/faults-bytes';

test.use({ locale: 'en-US' });

function ascii(content: string) {
  return [...content].map((character) => character.charCodeAt(0));
}

// The Russian word for "hello" in cp1251, byte by byte from the code page.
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
// A PNG header, then NUL, 0xFF, an invalid UTF-8 pair (0xC3 0x28), a lone continuation byte and 0xFE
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

function parsed(content: string | null): ContractsFile | null {
  try {
    return content === null ? null : (JSON.parse(content) as ContractsFile);
  } catch {
    return null; // The placed contracts file is not JSON (binary) until the app writes its own
  }
}

/** Waits until the contracts file on the «disk» is JSON that satisfies `until`; non-JSON bytes do not stop it. */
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

/** No contracts file at the read, autosave on, contracts of Web App → Auth Service open; then `bytes` appear as it. */
async function appearAfterRead(page: Page, bytes: number[]): Promise<{ contractsPath: string }> {
  const { contractsPath } = await openWorld(page, WITHOUT_CONTRACTS);

  await setAutosave(page, { isOn: true });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
  expect(await bytesOf(page, contractsPath)).toBeNull();
  await putBytes(page, contractsPath, bytes);
  // Control: the bytes are in the snapshot exactly as placed, before the app reads them
  expect(await bytesOf(page, contractsPath)).toEqual(bytes);

  return { contractsPath };
}

test('putBytes: cp1251 bytes are in the snapshot, survive a reload, the window reads them and copies them byte for byte', async ({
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
  await buttonNamed(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  const backups = await backupPaths(page);

  expect(backups).toHaveLength(1);
  expect(await bytesOf(page, backups[0]!)).toEqual(CP1251);
});

for (const [name, bytes] of [
  ['cp1251', CP1251],
  ['binary with NUL and invalid UTF-8', BINARY],
] as const) {
  test(`a contracts file (${name}) appeared after the read: the copy is byte for byte, then the file from the app`, async ({
    page,
  }) => {
    const { contractsPath } = await appearAfterRead(page, [...bytes]);

    await buttonNamed(page, 'Add contract').click();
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

test('a cp1251 contracts file appeared, the copy fails: save error, the file byte for byte as it was, no copy', async ({
  page,
}) => {
  const { contractsPath } = await appearAfterRead(page, CP1251);

  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.bak.json'));
  await buttonNamed(page, 'Add contract').click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'error', { timeout: 15_000 });
  expect(await bytesOf(page, contractsPath)).toEqual(CP1251);
  expect(await backupPaths(page)).toEqual([]);
  await expect(page.getByText(/appeared on disk/)).toHaveCount(0);
});
