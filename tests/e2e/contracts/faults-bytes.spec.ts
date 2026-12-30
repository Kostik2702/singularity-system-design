// SSD-584 (tester, T-full), check of SSD-577 / review-epic R1-1 through the window: a damaged contracts file that is
// not clean UTF-8 (cp1251, a BOM, binary with NUL) → «Start over» → the .bak.json copy is the file's bytes, byte for
// byte (requirements.md:1469 crit. 7), and C is empty; a failed copy leaves C byte for byte as it was; the С-21 copy
// keeps a BOM (requirements.md:1471). The bytes are placed into the storage snapshot of the web build (the «disk» the
// app reads at load) and read back from it as base64, past the app; oracles are hand-written byte arrays.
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

function panel(page: Page) {
  return byTestId(page, 'contracts-block-text');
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
const BOM_BROKEN = [0xef, 0xbb, 0xbf, ...ascii('{ broken')];
const BINARY = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0xc3, 0x28, 0x00, 0x80, 0xfe,
];

/** Schema with a contract by its index and no C (C is placed as bytes afterwards). */
function promised(): World {
  return {
    ...tokenWorld(),
    edges: tokenWorld().edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, count: 2 } : edge,
    ),
    contracts: null,
  };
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

/** Opens the world, puts `bytes` on the place of C in the snapshot, reloads, opens the project and the contracts. */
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
  // control: the bytes are on the «disk» exactly as placed, before the app reads them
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
  test(`R1-1 «Start over» on a damaged C (${name}): the copy is byte for byte, C empty, list empty`, async ({
    page,
  }) => {
    const { contractsPath } = await openWithBytes(page, [...bytes]);

    await button(page, 'Start over').click();
    const dialog = page.getByRole('dialog');

    await expect(dialog).toContainText(
      'kept next to it as a .bak.json copy; its name will appear after the write',
    );
    await expect(dialog).not.toContainText(/\d{8}T\d{6}Z/);
    await dialog.getByRole('button', { name: 'Start over', exact: true }).click();
    await expect(button(page, 'Add contract')).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    const backups = await backupPaths(page);

    expect(backups).toHaveLength(1);
    expect(await bytesOf(page, backups[0]!)).toEqual([...bytes]);
    const contracts = await contractsOnDisk(page, contractsPath, () => true);

    expect(contracts.edges).toEqual({});
  });
}

test('R1-1 «Start over» with a failed copy: error shown, C byte for byte as before, no copy', async ({
  page,
}) => {
  const { contractsPath } = await openWithBytes(page, CP1251);

  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.bak.json'));
  await button(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(panel(page)).toContainText('Could not start over');
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  expect(await bytesOf(page, contractsPath)).toEqual(CP1251);
  expect(await backupPaths(page)).toEqual([]);
});

test('R1-1 С-21: a C with a BOM appeared after the read — the copy keeps the BOM, C from the app', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });
  const autosaveSwitch = page.locator('[data-testid=autosave-switch]:visible').first();

  if ((await autosaveSwitch.getAttribute('aria-checked')) !== 'true') {
    await autosaveSwitch.click();
  }

  await expect(autosaveSwitch).toHaveAttribute('aria-checked', 'true');
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(button(page, 'Add contract')).toBeVisible();
  const content = await diskText(page, schemaPathOf(contractsPath), (content) => content !== null);
  const appeared = JSON.stringify({
    formatVersion: 1,
    schemaId: (JSON.parse(content!) as { id: string }).id,
    edges: { e_web_auth: [{ id: 'c_sync', form: 'http', method: 'DELETE', path: '/sync' }] },
  });

  await page.evaluate(([filePath, content]) => window.__SSD_TEST__!.putFile(filePath!, content!), [
    contractsPath,
    '﻿' + appeared,
  ] as const);
  // putFile goes past the snapshot, so the placed bytes are not readable here; TextEncoder gives EF BB BF for U+FEFF
  await button(page, 'Add contract').click();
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
