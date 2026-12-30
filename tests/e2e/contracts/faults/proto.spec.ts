// The key `__proto__` damages the contracts file without polluting page prototypes, and a sheet edit leaves the file as
// it is; `constructor` is an ordinary orphan that goes with the first write (docs/contracts/architecture.md).
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  enterAuth,
  moveAndSaveSchema,
  schemaIdOf,
  startLog,
  takeLog,
  writesTo,
} from '@tests/fixtures/contracts/states';
import {
  blurField,
  contractsOnDisk,
  editor,
  keptBeside,
  rows,
  schemaPathOf,
  TOKEN,
  tokenWorld,
} from '@tests/fixtures/contracts/two-files';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { fileText, openWorld, type World } from '@tests/e2e/contracts/support/world';

test.use({ locale: 'en-US' });

function counted(raw: string): World {
  return {
    ...tokenWorld(),
    edges: tokenWorld().edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, count: 1 } : edge,
    ),
    rawContracts: raw,
  };
}

/** Neither a contract property nor a replaced prototype. */
function prototypeClean(page: Page) {
  return page.evaluate(() => {
    const probe = {} as Record<string, unknown>;

    return {
      own: Object.getOwnPropertyNames(Object.prototype).length,
      proto: Object.getPrototypeOf(probe) === Object.prototype,
      leaked: ['id', 'form', 'path', 'title', 'method', '0'].filter((key) => key in probe),
      ctor: probe.constructor === Object,
    };
  });
}

test('a __proto__ key in edges: "Contracts file is damaged", prototype not polluted, a sheet edit writes no contracts', async ({
  page,
}) => {
  const raw = `{"formatVersion":1,"schemaId":"x","edges":{"__proto__":[${JSON.stringify(TOKEN)}]}}`;
  const { contractsPath } = await openWorld(page, counted(raw));
  const before = await prototypeClean(page);
  // `putFile` reaches the snapshot with the app's first write, so the expected bytes are those `openWorld` put.
  const contractsBefore = raw.replace(
    '"schemaId":"x"',
    `"schemaId":"${await schemaIdOf(page, contractsPath)}"`,
  );

  await enterAuth(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  await expect(byTestId(page, 'contracts-block-text')).toContainText(
    contractsPath.split('/').pop()!,
  );
  await expect(rows(page)).toHaveCount(0);
  expect(await prototypeClean(page)).toEqual(before);
  expect(before).toEqual({ own: before.own, proto: true, leaked: [], ctor: true });
  await page.getByRole('button', { name: 'Back to diagram' }).first().click();
  await startLog(page);
  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  expect(writesTo(await takeLog(page), contractsPath)).toEqual([]);
  expect(await fileText(page, contractsPath)).toBe(contractsBefore);
});

test('a constructor key in edges is an orphan: the live edge list is intact, the first write of the contracts removes it', async ({
  page,
}) => {
  const ghost = createHttpEntry('c_ghost', { title: 'Ghost call' });
  const raw = `{"formatVersion":1,"schemaId":"x","edges":{"e_web_auth":[${JSON.stringify(TOKEN)}],"constructor":[${JSON.stringify(ghost)}]}}`;
  const { contractsPath } = await openWorld(page, counted(raw));
  const contractsBefore = raw.replace(
    '"schemaId":"x"',
    `"schemaId":"${await schemaIdOf(page, contractsPath)}"`,
  );

  await enterAuth(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Issue token');
  await expect(page.getByText('Ghost call')).toHaveCount(0);
  expect((await prototypeClean(page)).leaked).toEqual([]);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await expect(editor(page)).toBeVisible();
  await blurField(page);
  const after = await contractsOnDisk(
    page,
    contractsPath,
    (contracts) => contracts.edges.e_web_auth?.length === 2,
  );

  expect(Object.keys(after.edges)).toEqual(['e_web_auth']);
  // The contracts under this key are kept in the copy beside.
  await keptBeside(page, contractsPath, { was: contractsBefore });
  expect(await prototypeClean(page)).toMatchObject({ proto: true, leaked: [], ctor: true });
});
