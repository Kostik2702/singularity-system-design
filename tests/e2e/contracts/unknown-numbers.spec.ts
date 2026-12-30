// The file is compared as text, because `JSON.parse` loses these numbers; the expected texts are built by the test.
import { expect, test, type Page } from '@playwright/test';
import { asText, writtenFiles } from '@tests/e2e/export/support';
import { byTestId } from '@tests/e2e/editor/support';
import {
  enterAuth,
  exportVia,
  moveAndSaveSchema,
  promised,
  put,
  reopenChat,
  schemaIdOf,
  setAutosave,
} from '@tests/fixtures/contracts/states';
import {
  blurField,
  box,
  diskText,
  editor,
  rows,
  saved,
  schemaPathOf,
  UNDO,
} from '@tests/fixtures/contracts/two-files';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { enterContracts, fileText, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US' });

/** A number as it is spelled in the file; `pretty` takes its quotes off. */
function normalize(text: string): string {
  return `§${text}§`;
}

/** The canonical text of a value: 2 spaces, LF; the keys must be given in the order of the file. */
function pretty(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/"§([^"§]*)§"/g, '$1');
}

function fileOf(id: string, edges: Record<string, unknown[]>): string {
  return `${pretty({ formatVersion: 1, schemaId: id, edges })}\n`;
}

const NEIGHBOUR = { id: 'c_n', form: 'http', title: 'Neighbour', method: 'GET', path: '/n' };
const SOAP = {
  form: 'soap',
  id: 'c_soap',
  limit: normalize('12345678901234567890'),
  list: [normalize('1e400'), normalize('-0')],
  one: normalize('9007199254740993'),
  ratio: normalize('0.1234567890123456789'),
  text: '12345678901234567890',
  tiny: normalize('1e-400'),
  title: 'Soap call',
  usual: 1.5,
};

/** The project with the contracts of Web App → Auth Service laid as they are given. */
async function openWith(page: Page, contracts: readonly unknown[]) {
  const { contractsPath } = await openWorld(page, promised());
  const id = await schemaIdOf(page, contractsPath);
  const file = (list: readonly unknown[]) => fileOf(id, { e_web_auth: [...list] });

  await put(page, contractsPath, file(contracts));
  await enterAuth(page);

  return { contractsPath, id, file };
}

function row(page: Page, name: string) {
  return rows(page).filter({ hasText: name });
}

function openRow(page: Page, name: string) {
  return row(page, name).first().locator('[data-row-key]').click();
}

function backToList(page: Page) {
  return page.getByRole('button', { name: 'Back to list' }).click();
}

function backToSchema(page: Page) {
  return page.getByRole('button', { name: 'Back to schema' }).first().click();
}

function article(page: Page) {
  return page.getByRole('article');
}

/** Nothing of the mark on the page: neither its key nor an object turned into a text. */
async function expectNoMark(page: Page): Promise<void> {
  const html = await page.content();

  for (const trace of ['\\u0000', '\u0000', '[object Object]']) {
    expect(html).not.toContain(trace);
  }
}

async function setTitle(page: Page, from: string, to: string): Promise<void> {
  await openRow(page, from);
  await page.getByRole('button', { name: 'Edit' }).click();
  await box(editor(page), 'Title').fill(to);
  await blurField(page);
  await page.getByRole('button', { name: 'Done' }).click();
  await backToList(page);
}

/** The numbers of the soap contract are in the file as written, once in each of its two copies. */
function expectNumbersTwice(text: string): void {
  for (const line of [
    '"limit": 12345678901234567890,',
    '"one": 9007199254740993,',
    '"tiny": 1e-400,',
  ]) {
    expect(text.split(`        ${line}\n`)).toHaveLength(3);
  }
}

test('S-7, S-1, S-4, S-5: the detail and the clipboard have the numbers of the file', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openWith(page, [NEIGHBOUR, SOAP]);

  await setAutosave(page, { isOn: true });
  await expect(row(page, 'Soap call')).toContainText('unknown form');
  await openRow(page, 'Soap call');
  const block = article(page).locator('pre');

  await expect(block).toHaveText(pretty(SOAP));
  expect(await block.textContent()).toBe(pretty(SOAP));
  await article(page).getByRole('button', { name: /^Copy/ }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(pretty(SOAP));
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(article(page).getByRole('textbox')).toHaveCount(0);
  await expectNoMark(page);
});

test('S-7, S-1, S-4, S-5: the file has the numbers after every step', async ({ page }) => {
  const { contractsPath, file } = await openWith(page, [NEIGHBOUR, SOAP]);

  await setAutosave(page, { isOn: true });
  await openRow(page, 'Soap call');
  const block = article(page).locator('pre');

  await backToList(page);

  await setTitle(page, 'Neighbour', 'Neighbour 2');
  const renamed = { ...NEIGHBOUR, title: 'Neighbour 2' };

  expect(
    await diskText(page, contractsPath, (text) => text === file([renamed, SOAP])),
  ).not.toBeNull();

  await row(page, 'Soap call').getByRole('button', { name: 'Duplicate' }).click();
  await backToList(page); // the copy is opened
  await expect(rows(page)).toHaveCount(3);
  const doubled = await diskText(
    page,
    contractsPath,
    (text) => text?.split('"form": "soap"').length === 3,
  );

  expectNumbersTwice(doubled!);
  expect(doubled).not.toContain('u0000');

  // both soap contracts go, both come back
  await row(page, 'Soap call').first().getByRole('button', { name: 'Delete contract' }).click();
  await expect(rows(page)).toHaveCount(2);
  await row(page, 'Soap call').first().getByRole('button', { name: 'Delete contract' }).click();
  await expect(rows(page)).toHaveCount(1);
  await diskText(page, contractsPath, (text) => text === file([renamed]));
  await blurField(page);
  await page.keyboard.press(UNDO);
  await page.keyboard.press(UNDO);
  await expect(rows(page)).toHaveCount(3);
  await diskText(page, contractsPath, (text) => text === doubled);
  await page.keyboard.press(UNDO);
  await expect(rows(page)).toHaveCount(2);
  await diskText(page, contractsPath, (text) => text === file([renamed, SOAP]));
  await saved(page);

  await reopenChat(page);
  await enterAuth(page);
  await openRow(page, 'Soap call');
  await expect(block).toHaveText(pretty(SOAP));
});

test('S-2: a number in the place of a known part: «unknown form», no «Edit», the number is shown and stays in the file', async ({
  page,
}) => {
  const base = (id: string, form: string) => ({ id, form, title: `T-${id}` });
  const damaged: RawRecord[] = [
    { ...base('ws', 'websocket'), message: normalize('1e400') },
    { ...base('rpc', 'grpc'), service: 'S', method: 'M', call: 'unary', request: normalize('-0') },
    { ...base('who', 'http'), responsibility: normalize('1e400'), method: 'GET', path: '/a' },
    {
      ...base('body', 'http'),
      method: 'GET',
      path: '/a',
      body: [normalize('12345678901234567890')],
    },
    {
      ...base('code', 'http'),
      method: 'GET',
      path: '/a',
      responses: [{ id: 'r', status: normalize('12345678901234567890') }],
    },
  ];
  const { contractsPath, file } = await openWith(page, [NEIGHBOUR, ...damaged]);

  for (const contract of damaged) {
    const name = contract['title'] as string;

    await expect(row(page, name)).toContainText('unknown form');
    await openRow(page, name);
    await expect(article(page).locator('pre')).toBeVisible();
    // the keys of a known form are read in the order of the file
    expect(await article(page).locator('pre').textContent()).toBe(pretty(contract));
    await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);
    await expectNoMark(page);
    await backToList(page);
  }

  // control of «no Edit»: the neighbour has it
  await setAutosave(page, { isOn: true });
  await setTitle(page, 'Neighbour', 'Neighbour 2');
  await diskText(
    page,
    contractsPath,
    (text) => text === file([{ ...NEIGHBOUR, title: 'Neighbour 2' }, ...damaged]),
  );
});

test('S-13: numbers in the place of the texts: «New contract», the filter and the spec do not know them', async ({
  page,
}) => {
  const soap = {
    description: normalize('1e400'),
    form: 'soap',
    id: 'c_soap',
    responsibility: { from: normalize('-0'), to: 'Auth answers for it' },
    title: normalize('12345678901234567890'),
  };

  await openWith(page, [NEIGHBOUR, soap, normalize('1e400')]);
  await expect(row(page, 'New contract')).toHaveCount(2);
  await expect(row(page, 'New contract').first()).toContainText('unknown form');
  await expect(rows(page).filter({ hasText: /1234567890|1e400|-0/ })).toHaveCount(0);
  await expectNoMark(page);
  await openRow(page, 'New contract');
  expect(await article(page).locator('pre').textContent()).toBe(pretty(soap));
  await expectNoMark(page);
  await backToList(page);
  const out = await exportVia(page, 'currentDiagram');

  expect(out.error).toBeNull();
  const spec = asText((await writtenFiles(page, '.md'))[0]!);

  expect(spec).toContain('Neighbour');
  expect(spec).toContain('Auth answers for it');
  expect(spec).toContain('unknown form');
  expect(spec).not.toMatch(/1234567890|1e400|-0|u0000|object Object/);
});

test('a reversed edge, a deleted node and undo keep the numbers of a known form', async ({
  page,
}) => {
  const known = {
    id: 'c_h',
    form: 'http',
    title: 'Known',
    responsibility: { from: 'web', to: 'auth', future: normalize('-0') },
    method: 'GET',
    path: '/a',
    responses: [{ id: 'r', status: 200, future: normalize('1e400') }],
    future: { deep: [[normalize('12345678901234567890')]] },
  };
  const { contractsPath, file } = await openWith(page, [known]);

  await openRow(page, 'Known');
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(1);
  await expect(article(page).getByRole('img').or(article(page)).first()).toBeVisible();
  await expectNoMark(page);
  await backToList(page);
  await backToSchema(page);
  await setAutosave(page, { isOn: true });
  await selectEdge(page, 'Web App', 'Auth Service');
  await byTestId(page, 'inspector')
    .getByRole('button', { name: /Reverse/ })
    .click();
  const turned = { ...known, responsibility: { from: 'auth', to: 'web', future: normalize('-0') } };

  await diskText(page, contractsPath, (text) => text === file([turned]));
  await saved(page);
  await byTestId(page, 'canvas-node').filter({ hasText: 'Web App' }).click();
  await page.keyboard.press('Delete');
  await expect(byTestId(page, 'canvas-node')).toHaveCount(2);
  await saved(page);
  await blurField(page);
  await page.keyboard.press(UNDO);
  await expect(byTestId(page, 'canvas-node')).toHaveCount(3);
  await saved(page);
  await page.keyboard.press(UNDO);
  await diskText(page, contractsPath, (text) => text === file([known]));
  await enterAuth(page);
  await expect(row(page, 'Known')).toHaveCount(1);
});

test('S-11: a file with the key of the mark: the panel of a damaged file without its name, the bytes stay, «Start over» copies them', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, promised());
  const id = await schemaIdOf(page, contractsPath);
  const own = `{"formatVersion":1,"schemaId":"${id}","edges":{"e_web_auth":[{"form":"soap","id":"s","x":{"\\u0000n":"1e400"},"y":-0}]}}`;

  await put(page, contractsPath, own);
  await enterAuth(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  await expect(byTestId(page, 'contracts-view')).toContainText('(edges.e_web_auth[0].x)');
  await expectNoMark(page);
  await backToSchema(page);
  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  expect(await fileText(page, contractsPath)).toBe(own);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await page.getByRole('button', { name: 'Start over' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add contract' })).toBeVisible();
  const copies = await writtenFiles(page, '.bak.json');

  expect(copies.map(asText)).toEqual([own]);
  expect(await fileText(page, contractsPath)).toBe(fileOf(id, {}));
});

test('S-10: a version of 20 digits is a newer version: no «Start over», the bytes stay', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, promised());
  const id = await schemaIdOf(page, contractsPath);
  const newer = `{"formatVersion":12345678901234567890,"schemaId":"${id}","edges":{}}`;

  await put(page, contractsPath, newer);
  await enterAuth(page);
  await expect(
    page.getByRole('heading', { name: 'Contracts were saved by a newer version of the app' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start over' })).toHaveCount(0);
  // control: the same query finds the other button of the panel and the one of the bar
  await expect(page.getByRole('button', { name: 'Back to schema' })).toHaveCount(2);
  await backToSchema(page);
  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  expect(await fileText(page, contractsPath)).toBe(newer);
});
