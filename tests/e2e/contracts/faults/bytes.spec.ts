// A damaged contracts file that is not clean UTF-8: "Start over" keeps its exact bytes in the .bak.json copy, and a
// failed copy leaves the file as it was (docs/contracts/requirements.md). Bytes are placed into and read from the
// storage snapshot, past the app.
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
import { setAutosave, promised } from '@tests/fixtures/contracts/states';
import { buttonNamed, contractsBlockText } from '@tests/e2e/shared/locators';
import { enterContracts, openWorld, selectEdge } from '@tests/e2e/contracts/support/world';
import { bytesOf, backupPaths } from '@tests/e2e/contracts/support/faults-bytes';

test.use({ locale: 'en-US' });

const KEY = 'ssd.web-storage.v1';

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
const BOM_BROKEN = [0xef, 0xbb, 0xbf, ...ascii('{ broken')];
const BINARY = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0xc3, 0x28, 0x00, 0x80, 0xfe,
];

/** Opens the world, puts `bytes` on the place of the contracts file, reloads, opens project and contracts. */
async function openWithBytes(page: Page, bytes: number[]): Promise<{ contractsPath: string }> {
  const { contractsPath } = await openWorld(page, promised());

  await page.evaluate(
    ([key, filePath, fileBytes]) => {
      const snap = JSON.parse(window.sessionStorage.getItem(key as string)!) as {
        nodes: { path: string; kind: string; data?: string }[];
      };
      const data = btoa(String.fromCharCode(...(fileBytes as number[])));

      snap.nodes = snap.nodes.filter((node) => node.path !== filePath);
      snap.nodes.push({ path: filePath as string, kind: 'file', data });
      window.sessionStorage.setItem(key as string, JSON.stringify(snap));
    },
    [KEY, contractsPath, bytes] as const,
  );

  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  // Control: the bytes are on the «disk» exactly as placed, before the app reads them
  expect(await bytesOf(page, contractsPath)).toEqual(bytes);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();

  return { contractsPath };
}

for (const [name, bytes] of [
  ['cp1251', CP1251],
  ['UTF-8 with a BOM, not JSON', BOM_BROKEN],
  ['binary with NUL and invalid UTF-8', BINARY],
] as const) {
  test(`"Start over" on a damaged contracts file (${name}): the copy is byte for byte, the file empty, list empty`, async ({
    page,
  }) => {
    const { contractsPath } = await openWithBytes(page, [...bytes]);

    await buttonNamed(page, 'Start over').click();
    const dialog = page.getByRole('dialog');

    await expect(dialog).toContainText(
      'kept next to it as a .bak.json copy; its name will appear after the write',
    );
    await expect(dialog).not.toContainText(/\d{8}T\d{6}Z/);
    await dialog.getByRole('button', { name: 'Start over', exact: true }).click();
    await expect(buttonNamed(page, 'Add contract')).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    const backups = await backupPaths(page);

    expect(backups).toHaveLength(1);
    expect(await bytesOf(page, backups[0]!)).toEqual([...bytes]);
    const contracts = await contractsOnDisk(page, contractsPath, () => true);

    expect(contracts.edges).toEqual({});
  });
}

test('"Start over" with a failed copy: error shown, the contracts file byte for byte as before, no copy', async ({
  page,
}) => {
  const { contractsPath } = await openWithBytes(page, CP1251);

  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.bak.json'));
  await buttonNamed(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(contractsBlockText(page)).toContainText('Could not start over');
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  expect(await bytesOf(page, contractsPath)).toEqual(CP1251);
  expect(await backupPaths(page)).toEqual([]);
});

test('a contracts file with a BOM appeared after the read: the copy keeps the BOM, the file is from the app', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

  await setAutosave(page, { isOn: true });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
  const content = await diskText(page, schemaPathOf(contractsPath), (content) => content !== null);
  const appeared = JSON.stringify({
    formatVersion: 1,
    schemaId: (JSON.parse(content!) as { id: string }).id,
    edges: { e_web_auth: [{ id: 'c_sync', form: 'http', method: 'DELETE', path: '/sync' }] },
  });

  await page.evaluate(([filePath, content]) => window.__SSD_TEST__!.putFile(filePath!, content!), [
    contractsPath,
    `\uFEFF${appeared}`,
  ] as const);
  // `putFile` goes past the snapshot, so the placed bytes are not readable here; `TextEncoder` gives EF BB BF for
  // U+FEFF
  await buttonNamed(page, 'Add contract').click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
  await contractsOnDisk(
    page,
    contractsPath,
    (contracts) => contracts.edges.e_web_auth?.[0]?.path === '/me',
  );
  await saved(page);
  await expect(page.getByText(/appeared on disk after the contracts were read/)).toBeVisible();
  const backups = await backupPaths(page);

  expect(backups).toHaveLength(1);
  expect(await bytesOf(page, backups[0]!)).toEqual([
    0xef,
    0xbb,
    0xbf,
    ...new TextEncoder().encode(appeared),
  ]);
});
