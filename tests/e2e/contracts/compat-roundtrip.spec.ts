// Round trip with files of version 0.1.0 and edges the diagram no longer has (docs/contracts/architecture.md). The
// fixtures are described in tests/fixtures/contracts/v010/README.md; files that must survive a reload go into the
// storage snapshot, which putFile skips.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { asText, writtenFiles } from '@tests/e2e/export/support';
import {
  exportVia,
  moveAndSaveSchema,
  reopenChat,
  schemaIdOf,
  setAutosave,
  startLog,
  takeLog,
  touches,
  writesTo,
} from '@tests/fixtures/contracts/states';
import {
  blurField,
  copiesOf,
  contractsOnDisk,
  diskText,
  dragNode,
  editor,
  keptBeside,
  rows,
  saved,
  schemaPathOf,
  TOKEN,
  tokenWorld,
  UNDO,
} from '@tests/fixtures/contracts/two-files';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { enterContracts, fileText, openWorld, selectEdge, type World } from './support/world';

test.use({ locale: 'en-US' });

function fixture(name: string): string {
  return readFileSync(new URL(`../../fixtures/contracts/v010/${name}`, import.meta.url), 'utf8');
}

function withId(text: string, id: string): string {
  return text.replace('"id": "sch_v010"', `"id": "${id}"`);
}

const GHOST = createHttpEntry('c_ghost', { title: 'Ghost call', method: 'DELETE', path: '/ghost' });

/** Written into the snapshot so that it survives a reload of the page. */
async function seed(page: Page, path: string, text: string): Promise<void> {
  await page.evaluate(
    ([filePath, content]) => {
      const KEY = 'ssd.web-storage.v1';
      const snap = JSON.parse(window.sessionStorage.getItem(KEY)!) as {
        nodes: { path: string; kind: string; data?: string }[];
      };
      const data = btoa(String.fromCharCode(...new TextEncoder().encode(content!)));
      const node = snap.nodes.find((schemaNode) => schemaNode.path === filePath);

      if (node) {
        node.data = data;
      } else {
        snap.nodes.push({
          ...snap.nodes.find((schemaNode) => schemaNode.kind === 'file')!,
          path: filePath!,
          data,
        });
      }

      window.sessionStorage.setItem(KEY, JSON.stringify(snap));
    },
    [path, text] as const,
  );
}

function contractsText(schemaId: string, edges: Record<string, unknown[]>): string {
  return JSON.stringify({ formatVersion: 1, schemaId, edges });
}

/** The index promises a contract on Web App → Auth Service, but there is no contracts file. */
function indexOnly(): World {
  return {
    ...tokenWorld(),
    edges: tokenWorld().edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, count: 1 } : edge,
    ),
    contracts: null,
  };
}

test.describe('0.1.0 round trip', () => {
  test('0.1.0 round trip: the schema file with the index written by HEAD is byte for byte the same after the 0.1.0 serializer', () => {
    const head = fixture('token.head.json');
    const v010 = fixture('token.v010.json');

    expect(head).toContain('"contractCount": 1');
    expect(v010).toBe(head);
  });

  test('0.1.0 round trip: the fixture is live: the HEAD app writes the schema file of the token world byte for byte as token.head.json', async ({
    page,
  }) => {
    const { contractsPath } = await openWorld(page, tokenWorld());
    const id = await schemaIdOf(page, contractsPath);

    await setAutosave(page, { isOn: true });
    const schemaPath = schemaPathOf(contractsPath);

    // The step is made and undone, so autosave writes the schema twice.
    await startLog(page);
    const schemaBefore = await fileText(page, schemaPath);

    await dragNode(page, byTestId(page, 'canvas-node').filter({ hasText: 'Billing' }), {
      dx: 60,
      dy: 40,
    });
    const moved = await diskText(
      page,
      schemaPath,
      (content) => content !== null && content !== schemaBefore,
    );

    await page.keyboard.press(UNDO);
    const content = await diskText(page, schemaPath, (content) => content !== moved);

    await saved(page);
    expect(writesTo(await takeLog(page), schemaPath).length).toBeGreaterThanOrEqual(2);
    expect(content).toBe(withId(fixture('token.head.json'), id));
  });

  test('0.1.0 round trip: after 0.1.0 wrote the schema, the contracts are in place (index, list), a sheet edit leaves their file alone', async ({
    page,
  }) => {
    const { contractsPath } = await openWorld(page, indexOnly());
    const id = await schemaIdOf(page, contractsPath);
    const schemaPath = schemaPathOf(contractsPath);
    const contractsFile = contractsText(id, { e_web_auth: [TOKEN] });

    await seed(page, schemaPath, withId(fixture('token.v010.json'), id));
    await seed(page, contractsPath, contractsFile);
    await reopenChat(page);
    await selectEdge(page, 'Web App', 'Auth Service');
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (1)');
    await enterContracts(page);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('Issue token');
    await page.getByRole('button', { name: 'Back to diagram' }).first().click();
    await startLog(page);
    await moveAndSaveSchema(page, schemaPath);
    const log = await takeLog(page);

    expect(writesTo(log, contractsPath)).toEqual([]);
    expect(await fileText(page, contractsPath)).toBe(contractsFile);
    const schema = JSON.parse((await fileText(page, schemaPath))!) as {
      edges: { id: string; contractCount?: number }[];
    };

    expect(schema.edges.find((edge) => edge.id === 'e_web_auth')!.contractCount).toBe(1);
  });
});

test('a schema without contracts written by 0.1.0: move a node, move back, save: byte for byte; no contracts file appeared', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });
  const id = await schemaIdOf(page, contractsPath);
  const schemaPath = schemaPathOf(contractsPath);
  const plain = withId(fixture('plain.v010.json'), id);

  expect(plain).not.toContain('contractCount');
  await seed(page, schemaPath, plain);
  await reopenChat(page);
  await setAutosave(page, { isOn: true });
  await startLog(page);
  await dragNode(page, byTestId(page, 'canvas-node').filter({ hasText: 'Billing' }), {
    dx: 60,
    dy: 40,
  });
  const moved = await diskText(
    page,
    schemaPath,
    (content) => content !== null && content !== plain,
  );

  await page.keyboard.press(UNDO);
  const content = await diskText(page, schemaPath, (content) => content !== moved);

  await saved(page);
  const log = await takeLog(page);

  expect(writesTo(log, schemaPath).length).toBeGreaterThanOrEqual(2);
  expect(content).toBe(plain);
  expect(touches(log, contractsPath)).toEqual([]);
  expect(await fileText(page, contractsPath)).toBeNull();
});

interface DeletedEdge {
  contractsPath: string;
  schemaPath: string;
  contractsFile: string;
}

/** Deletes the edge that owns the only contract and waits until the diagram is saved without it. */
async function deleteContractEdge(page: Page): Promise<DeletedEdge> {
  const { contractsPath } = await openWorld(page, indexOnly());
  const id = await schemaIdOf(page, contractsPath);
  const schemaPath = schemaPathOf(contractsPath);
  const contractsFile = contractsText(id, { e_web_auth: [TOKEN] });

  await seed(page, contractsPath, contractsFile);
  await reopenChat(page);
  await setAutosave(page, { isOn: true });
  await startLog(page);
  await selectEdge(page, 'Web App', 'Auth Service');
  await byTestId(page, 'inspector-delete').click();
  await diskText(
    page,
    schemaPath,
    (content) => content !== null && !content.includes('e_web_auth'),
  );
  await saved(page);

  return { contractsPath, schemaPath, contractsFile };
}

test('a deleted edge: the contracts file is not read or rewritten until the next session', async ({
  page,
}) => {
  const { contractsPath, schemaPath, contractsFile } = await deleteContractEdge(page);
  const log = await takeLog(page);

  expect(writesTo(log, schemaPath).length).toBeGreaterThan(0);
  expect(touches(log, contractsPath)).toEqual([]);
  expect(await fileText(page, contractsPath)).toBe(contractsFile);
  // Web App has no edges left; Auth Service still has its edge to Billing, as a control.
  await byTestId(page, 'canvas-node').filter({ hasText: 'Web App' }).first().click();
  await expect(byTestId(page, 'inspector-edge-row')).toHaveCount(0);
  await byTestId(page, 'canvas-node').filter({ hasText: 'Auth Service' }).first().click();
  await expect(byTestId(page, 'inspector-edge-row')).toHaveCount(1);
  // The edge to Billing is the control that the spec was written at all.
  expect((await exportVia(page, 'currentDiagram')).error).toBeNull();
  const markdown = asText((await writtenFiles(page, '.md'))[0]!);

  expect(markdown).toContain('Billing');
  expect(markdown).not.toContain('Issue token');
  expect(markdown).not.toContain('/oauth/token');
});

test('a deleted edge: the first write of the contracts removes its entry', async ({ page }) => {
  const { contractsPath, contractsFile } = await deleteContractEdge(page);

  await reopenChat(page);
  await selectEdge(page, 'Auth Service', 'Billing');
  await enterContracts(page);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await expect(editor(page)).toBeVisible();
  const after = await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_auth_bill?.length === 1,
  );

  expect(Object.keys(after.edges)).toEqual(['e_auth_bill']);
  // The old file with the removed edge's contracts is kept beside, and the bar names it.
  await keptBeside(page, contractsPath, { was: contractsFile });
});

test('an edge with contracts deleted in the app: no question, one step, contracts file untouched; "Undo" returns it with contracts', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, indexOnly());
  const schemaPath = schemaPathOf(contractsPath);
  const contractsFile = contractsText(await schemaIdOf(page, contractsPath), {
    e_web_auth: [TOKEN],
  });

  await seed(page, contractsPath, contractsFile);
  await reopenChat(page);
  await setAutosave(page, { isOn: true });
  await startLog(page);
  await selectEdge(page, 'Web App', 'Auth Service');
  await byTestId(page, 'inspector-delete').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await diskText(
    page,
    schemaPath,
    (content) => content !== null && !content.includes('e_web_auth'),
  );
  await saved(page);
  await page.keyboard.press(UNDO);
  await diskText(page, schemaPath, (content) => content !== null && content.includes('e_web_auth'));
  await saved(page);
  expect(touches(await takeLog(page), contractsPath)).toEqual([]);
  await expect(byTestId(page, 'btn-undo').first()).toBeDisabled();
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Issue token');
  expect(await fileText(page, contractsPath)).toBe(contractsFile);
  expect(await copiesOf(page, contractsPath)).toEqual([]);
});

/** Opens a diagram whose contracts file has contracts of a missing edge, then moves a node and saves. */
async function saveBesideOrphans(page: Page) {
  const { contractsPath } = await openWorld(page, {
    ...tokenWorld(),
    edges: tokenWorld().edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, count: 1 } : edge,
    ),
    contracts: { e_web_auth: [TOKEN], e_gone: [GHOST] },
  });
  const schemaPath = schemaPathOf(contractsPath);
  const id = await schemaIdOf(page, contractsPath);
  // `putFile` reaches the snapshot only with the app's first write, so the expected bytes are those `openWorld` put.
  const contractsBefore = contractsText(id, { e_web_auth: [TOKEN], e_gone: [GHOST] });

  // A sheet edit neither reads nor writes the contracts file.
  await startLog(page);
  await moveAndSaveSchema(page, schemaPath);

  return { contractsPath, contractsBefore };
}

test('orphans from deletion in 0.1.0: nothing is visible (view, counter, export)', async ({
  page,
}) => {
  const { contractsPath, contractsBefore } = await saveBesideOrphans(page);

  expect(touches(await takeLog(page), contractsPath)).toEqual([]);
  expect(await fileText(page, contractsPath)).toBe(contractsBefore);
  expect((await exportVia(page, 'currentDiagram')).error).toBeNull();
  const markdown = asText((await writtenFiles(page, '.md'))[0]!);

  expect(markdown).toContain('Issue token');
  expect(markdown).not.toContain('Ghost call');
  // The view and the counter follow the edges of the diagram.
  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (1)');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByText('Ghost call')).toHaveCount(0);
});

test('orphans from deletion in 0.1.0: leave with the first write of the contracts', async ({
  page,
}) => {
  const { contractsPath, contractsBefore } = await saveBesideOrphans(page);

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await expect(editor(page)).toBeVisible();
  await blurField(page);
  const after = await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.length === 2,
  );

  expect(Object.keys(after.edges)).toEqual(['e_web_auth']);
  expect(after.edges.e_web_auth![0]!.id).toBe('c_token');
  // The old file with the orphans is kept beside.
  await keptBeside(page, contractsPath, { was: contractsBefore });
});
