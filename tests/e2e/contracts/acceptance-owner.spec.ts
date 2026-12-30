// Owner acceptance: three end-to-end paths in the web build with the Russian interface. Expected values come from the
// scenarios of docs/contracts/requirements.md and epic-plan.md, not from the code; the desktop window is checked by
// hand in tests/manual/contracts-acceptance.md.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { asText, writtenFiles } from '@tests/e2e/export/support';
import { exportVia, setAutosave } from '@tests/fixtures/contracts/states';
import { blockOf, box, editor, rows, saveStatus } from '@tests/fixtures/contracts/two-files';
import { clickEdge, enterContracts, fileText, openWorld, type World } from './support/world';
import { contractsView } from './support/rows';

test.use({ locale: 'ru-RU' });
test.describe.configure({ timeout: 180_000 });

type UnknownRecord = Record<string, unknown> & { id: string };

interface ContractsFile {
  edges: Record<string, UnknownRecord[]>;
}

const SAVE = 'ControlOrMeta+s';

function blur(page: Page) {
  return page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

interface NewField {
  name: string;
  type?: string;
  isRequired?: boolean;
}

async function addField(
  scope: Locator,
  label: string,
  { name, type, isRequired }: NewField,
): Promise<void> {
  await scope.getByRole('button', { name: `Добавить поле: ${label}` }).click();
  const row = blockOf(scope, label).getByRole('row').last();

  await box(row, 'Поле').fill(name);

  if (type) {
    await row.getByRole('combobox', { name: 'Тип' }).click();
    await scope.page().getByRole('option', { name: type, exact: true }).click();
  }

  if (isRequired) {
    await row.getByRole('switch', { name: 'Обяз.' }).click();
  }
}

/** With autosave off nothing is written until Ctrl+S. */
async function saveNow(page: Page): Promise<void> {
  await blur(page);
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
  await page.keyboard.press(SAVE);
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  await expect(saveStatus(page)).toHaveText(/^Сохранено/);
}

async function readContracts(page: Page, contractsPath: string): Promise<ContractsFile> {
  const text = await fileText(page, contractsPath);

  expect(text, `contracts file ${contractsPath} is written`).not.toBeNull();

  return JSON.parse(text!) as ContractsFile;
}

function names(list: unknown): string[] {
  return ((list ?? []) as UnknownRecord[]).map((field) => field.name as string);
}

/** The web build's "restart": the storage survives a reload of the page. */
async function restart(page: Page, nodeCount: number): Promise<void> {
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(byTestId(page, 'canvas-node')).toHaveCount(nodeCount);
}

function unescapeMarkdown(text: string): string {
  return text.replace(/\\([\\`*_{}[\]()#+\-.!|])/g, '$1');
}

async function exportMarkdown(page: Page): Promise<string> {
  const out = await exportVia(page, 'currentDiagram', { format: 'markdown', language: 'ru' });

  expect(out.error).toBeNull();
  const markdownFile = await writtenFiles(page, '.md');

  expect(markdownFile).toHaveLength(1);

  return asText(markdownFile[0]!);
}

/** The section ends at the next heading of the same or a higher level. */
function sectionOf(markdown: string, title: RegExp): string {
  const lines = markdown.split('\n');
  const at = lines.findIndex((line) => /^#+ /.test(line) && title.test(line.replace(/^#+ /, '')));

  if (at < 0) {
    return '';
  }

  const level = /^(#+) /.exec(lines[at]!)![1]!.length;
  const end = lines.findIndex(
    (line, i) => i > at && /^(#+) /.test(line) && /^(#+)/.exec(line)![1]!.length <= level,
  );

  return lines.slice(at, end < 0 ? undefined : end).join('\n');
}

const API_WORLD: World = {
  nodes: [
    { id: 'n_web', type: 'client', name: 'Web App', x: 120, y: 120 },
    { id: 'n_api', type: 'service', name: 'API', x: 520, y: 120 },
    { id: 'n_bill', type: 'service', name: 'Billing', x: 520, y: 400 },
  ],
  edges: [
    { id: 'e_web_api', type: 'http', from: 'n_web', to: 'n_api' },
    { id: 'e_api_bill', type: 'http', from: 'n_api', to: 'n_bill' },
  ],
  contracts: null,
};
const EXAMPLE_200 = '{"access_token": "abc", "expires_in": 3600}';

/** Fills the OAuth contract on Web App → API with autosave off; nothing is saved yet. */
async function createTokenContract(page: Page): Promise<string> {
  const { contractsPath } = await openWorld(page, API_WORLD);

  await setAutosave(page, { isOn: false });
  await clickEdge(page, 'e_web_api');
  await enterContracts(page);
  await page.getByRole('button', { name: 'Добавить контракт' }).click();
  const editorElement = editor(page);

  await expect(editorElement).toBeVisible();
  await fillTokenRequest(page, editorElement);

  for (const response of TOKEN_RESPONSES) {
    await addResponse(editorElement, response);
  }

  return contractsPath;
}

async function fillTokenRequest(page: Page, editorElement: Locator): Promise<void> {
  await box(editorElement, 'Название').fill('Выдача токена');
  await editorElement.getByRole('combobox', { name: 'Метод' }).click();
  await page.getByRole('option', { name: 'POST', exact: true }).click();
  await box(editorElement, 'Путь').fill('/oauth/token');
  await addField(editorElement, 'Тело запроса', { name: 'grant_type', isRequired: true });
  await addField(editorElement, 'Тело запроса', { name: 'username' });
  await addField(editorElement, 'Тело запроса', { name: 'password' });
}

const TOKEN_RESPONSES = [
  { code: '200', description: '' },
  { code: '400', description: 'неверный grant_type' },
  { code: '401', description: 'неверные учётные данные' },
];

async function addResponse(
  editorElement: Locator,
  { code, description }: (typeof TOKEN_RESPONSES)[number],
): Promise<void> {
  await editorElement.getByRole('button', { name: 'Добавить ответ' }).click();
  const group = editorElement.getByRole('group', { name: /Ответ \d/ }).last();

  await box(group, 'Код').fill(code);

  if (description) {
    await box(group, 'Описание').fill(description);
  }

  if (code === '200') {
    await fillTokenResponseBody(group);
  }
}

async function fillTokenResponseBody(group: Locator): Promise<void> {
  await addField(group, 'Тело ответа', { name: 'access_token', isRequired: true });
  await addField(group, 'Тело ответа', { name: 'expires_in', type: 'integer', isRequired: true });
  await box(group, 'Пример тела ответа').fill(EXAMPLE_200);
}

async function restartWithTokenContract(page: Page): Promise<void> {
  await createTokenContract(page);
  await saveNow(page);
  await restart(page, 3);
}

async function openTokenEdge(page: Page): Promise<void> {
  await restartWithTokenContract(page);
  await clickEdge(page, 'e_web_api');
}

test('path 1: Web App → API, POST /oauth/token with 200/400/401 responses, saving', async ({
  page,
}) => {
  const contractsPath = await createTokenContract(page);

  // Without autosave the contracts file appears only after Ctrl+S.
  await blur(page);
  expect(await fileText(page, contractsPath), 'nothing is written before Ctrl+S').toBeNull();
  await saveNow(page);
  const contractsFile = await readContracts(page, contractsPath);

  expect(contractsFile.edges.e_web_api).toHaveLength(1);
  expect(contractsFile.edges.e_api_bill ?? [], 'the neighbour edge has no contracts').toHaveLength(
    0,
  );
  const token = contractsFile.edges.e_web_api![0]!;

  expect(token).toMatchObject({ method: 'POST', path: '/oauth/token', title: 'Выдача токена' });
  expect(names(token.body)).toEqual(['grant_type', 'username', 'password']);
  expect((token.body as UnknownRecord[])[0]!.required).toBe(true);
  expectTokenResponses(token.responses as UnknownRecord[]);
});

function expectTokenResponses(responses: UnknownRecord[]): void {
  expect(responses.map((response) => response.status).sort()).toEqual([200, 400, 401]);
  const success = responses.find((response) => response.status === 200)!;
  const body = success.body as UnknownRecord[];

  expect(body.map((field) => [field.name, field.type, field.required])).toEqual([
    ['access_token', 'string', true],
    ['expires_in', 'integer', true],
  ]);
  expect(success.example).toBe(EXAMPLE_200);
  expect(responses.find((response) => response.status === 401)!.description).toBe(
    'неверные учётные данные',
  );
}

test('path 1: after restart the contract is in place in the list row', async ({ page }) => {
  await openTokenEdge(page);
  await expect(byTestId(page, 'contracts-entry')).toHaveText(/Контракты\s*\(?1\)?$/);

  await enterContracts(page);

  await expect(rows(page)).toHaveCount(1);
  // The row layout and its accessible name are described with the side lanes in docs/contracts/ux.md.
  await expect(rows(page).first()).toContainText(/POST\s*\/oauth\/token/);
  await expect(rows(page).first()).toContainText(/200\s*400\s*401/);
  await expect(rows(page).first().locator('[data-row-key]')).toHaveAccessibleName(
    /POST \/oauth\/token, 200, 400, 401, ответы 200, ошибки 400, 401$/,
  );
});

async function openTokenDetail(page: Page): Promise<Locator> {
  await openTokenEdge(page);
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();

  return page.getByRole('article');
}

test('path 1: after restart the detail shows codes under their headings, the neighbour edge is empty', async ({
  page,
}) => {
  const article = await openTokenDetail(page);

  await expect(article.getByRole('heading', { name: 'Ответы' })).toBeVisible();
  await expect(article.getByRole('heading', { name: 'Ошибки' })).toBeVisible();
  const detail = (await article.innerText()).replace(/\s+/g, ' ');

  expectCodesUnderHeadings(detail);
  expectAllTokenFields(detail);
  // The neighbour edge must not get the contract.
  await page.getByRole('button', { name: 'К списку' }).click();
  await page.getByRole('button', { name: 'К схеме' }).click();
  await clickEdge(page, 'e_api_bill');
  await expect(byTestId(page, 'contracts-entry')).not.toHaveText(/[1-9]/);
});

function expectCodesUnderHeadings(detail: string): void {
  const okIndex = detail.indexOf('Ответы');
  const errorsIndex = detail.indexOf('Ошибки');

  // Each status code has to stand under its own heading.
  expect(detail.indexOf('200', okIndex)).toBeGreaterThan(okIndex);
  expect(detail.indexOf('200', okIndex)).toBeLessThan(errorsIndex);
  expect(detail.slice(errorsIndex)).toMatch(/400[\s\S]*401/);
  expect(detail.slice(okIndex, errorsIndex)).not.toMatch(/\b40[01]\b/);
}

function expectAllTokenFields(text: string): void {
  for (const field of ['grant_type', 'username', 'password', 'access_token', 'expires_in']) {
    expect(text).toContain(field);
  }
}

interface TokenSpec {
  markdown: string;
  contracts: string;
  edge: string;
}

async function exportTokenSpec(page: Page): Promise<TokenSpec> {
  await restartWithTokenContract(page);
  const markdown = await exportMarkdown(page);
  const contracts = sectionOf(markdown, /^Контракты$/);
  // Markdown escapes `_`, so the page text is compared without the escapes.
  const edge = unescapeMarkdown(sectionOf(contracts, /^Web App → API, HTTP/));

  return { markdown, contracts, edge };
}

test('path 1: Markdown export has a "Contracts" section after "Connections", with this contract', async ({
  page,
}) => {
  const { markdown, contracts, edge } = await exportTokenSpec(page);
  const links = markdown.search(/^#+ Связи$/m);
  const at = markdown.search(/^#+ Контракты$/m);

  expect(links).toBeGreaterThan(-1);
  expect(at).toBeGreaterThan(links);
  expect(edge, 'the subsection of the Web App → API edge').not.toBe('');
  expect(edge).toMatch(/^#+ Выдача токена$/m);
  expect(edge).toContain('POST /oauth/token');
  expect(markdown.match(/POST \/oauth\/token/g), 'the contract is in the spec once').toHaveLength(
    1,
  );
  expect(
    sectionOf(contracts, /^API → Billing/),
    'an edge without contracts has no subsection',
  ).toBe('');
});

test('path 1: Markdown export: the field table, error codes and the response example', async ({
  page,
}) => {
  const { edge } = await exportTokenSpec(page);

  expect(edge).toContain('| Поле | Тип | Обязательное | Описание |');
  expectAllTokenFields(edge);
  expect(edge).toMatch(/\b400\b/);
  expect(edge).toMatch(/\b401\b/);
  expect(edge).toContain('неверные учётные данные');
  expect(edge).toContain('```json');
  expect(edge).toContain(EXAMPLE_200);
});

const QUEUE: World = {
  nodes: [
    { id: 'n_o', type: 'service', name: 'Order Service', x: 60, y: 80 },
    { id: 'n_q', type: 'queue', name: 'Orders Queue', x: 420, y: 80 },
    { id: 'n_b', type: 'service', name: 'Billing', x: 780, y: 80 },
    { id: 'n_i', type: 'service', name: 'Inventory', x: 60, y: 420 },
  ],
  edges: [
    { id: 'e_oq', type: 'async', from: 'n_o', to: 'n_q' },
    { id: 'e_qb', type: 'async', from: 'n_q', to: 'n_b' },
    { id: 'e_iq', type: 'async', from: 'n_i', to: 'n_q' },
  ],
  contracts: null,
};

function radio(page: Page, name: RegExp) {
  return editor(page).getByRole('radio', { name });
}

const PUBLISH_EDGE = /^публикует$/i;
const READ = /^читает$/i;

async function newMessage(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Добавить сообщение' }).first().click();
  await byTestId(page, 'pick-message-dialog')
    .getByRole('button', { name: 'Добавить', exact: true })
    .click();
  await expect(editor(page)).toBeVisible();
}

interface MessageAddress {
  channel: string;
  name: string;
}

async function fillMessage(page: Page, { channel, name }: MessageAddress): Promise<void> {
  await box(editor(page), 'Канал').fill(channel);
  await box(editor(page), 'Имя сообщения').fill(name);
  await page.keyboard.press('Tab'); // Name and channel reach the model only when the field is left.
}

async function toEdge(page: Page, edgeId: string): Promise<void> {
  await page.getByRole('button', { name: 'К схеме' }).click();
  await clickEdge(page, edgeId);
  await enterContracts(page);
}

async function openQueueEdge(page: Page): Promise<string> {
  const { contractsPath } = await openWorld(page, QUEUE);

  await setAutosave(page, { isOn: false });
  await clickEdge(page, 'e_oq');
  await enterContracts(page);

  return contractsPath;
}

async function fillOrderCreated(page: Page): Promise<void> {
  await fillMessage(page, { channel: 'orders', name: 'OrderCreated' });
  await addField(editor(page), 'Полезная нагрузка', { name: 'orderId', isRequired: true });
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: 'К списку' }).click();
}

async function addReadMessage(page: Page): Promise<void> {
  await newMessage(page);
  await fillMessage(page, { channel: 'payments', name: 'PaymentFailed' });
  await radio(page, READ).click();
  await expect(radio(page, READ)).toBeChecked();
  await page.getByRole('button', { name: 'К списку' }).click();
}

async function openPickOnBilling(page: Page): Promise<Locator> {
  await toEdge(page, 'e_qb');
  await page.getByRole('button', { name: 'Добавить сообщение' }).first().click();

  return byTestId(page, 'pick-message-dialog');
}

async function takeOrderCreated(page: Page, pick: Locator): Promise<void> {
  await pick.getByText('OrderCreated', { exact: true }).click();
  await pick.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(editor(page)).toBeVisible();
}

async function addTotal(page: Page): Promise<void> {
  await addField(editor(page), 'Полезная нагрузка', { name: 'total', type: 'number' });
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: 'К списку' }).click();
}

/** OrderCreated shared by Order Service and Billing, PaymentFailed read by Order Service. */
async function buildSharedMessage(page: Page): Promise<string> {
  const contractsPath = await openQueueEdge(page);

  await newMessage(page);
  await fillOrderCreated(page);
  await addReadMessage(page);
  const pick = await openPickOnBilling(page);

  await takeOrderCreated(page, pick);
  await addTotal(page);

  return contractsPath;
}

async function joinFromInventory(page: Page): Promise<void> {
  await toEdge(page, 'e_iq');
  await newMessage(page);
  await fillMessage(page, { channel: 'orders', name: 'OrderCreated' });
}

test('path 2: a participant publishes and reads through a queue', async ({ page }) => {
  await openQueueEdge(page);
  await newMessage(page);
  await expect(radio(page, PUBLISH_EDGE)).toBeChecked();
  await fillOrderCreated(page);
  await addReadMessage(page);

  const publishes = contractsView(page).locator('[data-group="publishes"]');
  const reads = contractsView(page).locator('[data-group="reads"]');

  await expect(publishes).toContainText('OrderCreated @ orders');
  await expect(publishes).not.toContainText('PaymentFailed');
  await expect(reads).toContainText('PaymentFailed @ payments');
  await expect(reads).not.toContainText('OrderCreated');
});

test('path 2: a reader takes a message from the queue messages', async ({ page }) => {
  await openQueueEdge(page);
  await newMessage(page);
  await fillOrderCreated(page);
  await addReadMessage(page);
  const pick = await openPickOnBilling(page);

  await expect(pick).toContainText('OrderCreated');
  await expect(pick).not.toContainText('Order Service'); // The pick list does not name participants.
  await takeOrderCreated(page, pick);
  await expect(radio(page, READ)).toBeChecked();
  await expect(editor(page)).toContainText(/используется на 2 связях этой очереди/);
  await addTotal(page);
  await expect(contractsView(page)).not.toContainText('Order Service'); // The view of an edge names only its two ends.
  // Another message of the same queue must not come along.
  await expect(contractsView(page)).not.toContainText('PaymentFailed');
});

test("path 2: description of a shared message: the reader's fields show at the publisher", async ({
  page,
}) => {
  await buildSharedMessage(page);

  // The description is shared, so the publisher sees the fields added by the reader.
  await toEdge(page, 'e_oq');
  await rows(page).filter({ hasText: 'OrderCreated' }).locator('[data-row-key]').click();

  const art = page.getByRole('article');

  await expect(art).toContainText('orderId');
  await expect(art).toContainText('total');
});

test('path 2: an empty message with the same channel and name is joined', async ({ page }) => {
  await buildSharedMessage(page);
  await toEdge(page, 'e_iq');
  await newMessage(page);
  await expect(radio(page, PUBLISH_EDGE)).toBeChecked();
  await fillMessage(page, { channel: 'orders', name: 'OrderCreated' });

  await expect(editor(page)).toContainText('Найдено сообщение очереди, описание подставлено');
  await expect(box(editor(page), 'Поле').first()).toHaveValue('orderId');
  await expect(box(editor(page), 'Поле').nth(1)).toHaveValue('total');
});

async function saveThreeParticipants(page: Page): Promise<ContractsFile> {
  const contractsPath = await buildSharedMessage(page);

  await joinFromInventory(page);
  await page.getByRole('button', { name: 'К списку' }).click();
  expect(await fileText(page, contractsPath), 'nothing is written before Ctrl+S').toBeNull();
  await saveNow(page);

  return readContracts(page, contractsPath);
}

function orderCreatedOn(contractsFile: ContractsFile, edgeId: string): UnknownRecord {
  return contractsFile.edges[edgeId]!.find((schemaEdge) => schemaEdge.name === 'OrderCreated')!;
}

test('path 2: saving: OrderCreated on three edges, arrows and the neighbour message in the file', async ({
  page,
}) => {
  const contractsFile = await saveThreeParticipants(page);

  for (const edgeId of ['e_oq', 'e_qb', 'e_iq']) {
    expect(orderCreatedOn(contractsFile, edgeId), `OrderCreated on ${edgeId}`).toMatchObject({
      channel: 'orders',
      form: 'async',
    });
    expect(
      names(orderCreatedOn(contractsFile, edgeId).payload),
      `OrderCreated fields on ${edgeId}`,
    ).toEqual(['orderId', 'total']);
  }

  // The arrow gives the role: publishers point into the queue, the reader points out of it.
  expect(
    ['e_oq', 'e_iq', 'e_qb'].map((edgeId) => orderCreatedOn(contractsFile, edgeId).direction),
  ).toEqual(['forward', 'forward', 'forward']);
  const paymentFailed = contractsFile.edges.e_oq!.find(
    (message) => message.name === 'PaymentFailed',
  )!;

  expect(paymentFailed).toMatchObject({ channel: 'payments', direction: 'backward' });
  expect(contractsFile.edges.e_qb).toHaveLength(1);
  expect(contractsFile.edges.e_iq).toHaveLength(1);
});

interface QueueSpec {
  markdown: string;
  contracts: string;
  queue: string;
}

async function exportQueueSpec(page: Page): Promise<QueueSpec> {
  await saveThreeParticipants(page);
  await page.getByRole('button', { name: 'К схеме' }).click();
  const markdown = await exportMarkdown(page);
  const contracts = sectionOf(markdown, /^Контракты$/);
  const queue = sectionOf(contracts, /^Очередь Orders Queue$/);

  return { markdown, contracts, queue };
}

test('path 2: the spec describes the message once, in the queue subsection', async ({ page }) => {
  const { contracts, queue } = await exportQueueSpec(page);

  expect(contracts, 'the "Contracts" section').not.toBe('');
  expect(queue, 'the "Queue Orders Queue" subsection').not.toBe('');
  const heads = queue.split('\n').filter((line) => /^#+ .*OrderCreated/.test(line));

  expect(heads, 'OrderCreated is described once').toHaveLength(1);
  expectParticipants(sectionOf(queue, /OrderCreated/));
});

function expectParticipants(created: string): void {
  const publishLine = created.split('\n').find((line) => /Публикуют/.test(line)) ?? '';
  const readLine = created.split('\n').find((line) => /Читают/.test(line)) ?? '';

  expect(publishLine).toContain('Order Service');
  expect(publishLine).toContain('Inventory');
  expect(publishLine).not.toContain('Billing');
  expect(readLine).toContain('Billing');
  expect(readLine).not.toContain('Order Service');
}

test('path 2: spec: one field table, the edge subsection links to the description', async ({
  page,
}) => {
  const { markdown, contracts, queue } = await exportQueueSpec(page);

  expect(
    markdown.match(/^\|\s*orderId\s*\|/gm),
    'the field table appears once in the whole spec',
  ).toHaveLength(1);
  expect(markdown.match(/^\|\s*total\s*\|/gm)).toHaveLength(1);
  const edge = sectionOf(contracts, /^Order Service → Orders Queue/);
  const link = /\[[^\]]*OrderCreated[^\]]*\]\(#([^)]+)\)/.exec(edge);

  expect(link, 'a link to the message description').not.toBeNull();
  expect(queue).toContain(`id="${link![1]}"`);
});

interface QueueMessage {
  name: string;
  channel: string;
  direction: 'forward' | 'backward';
}

function messageContract(id: string, { name, channel, direction }: QueueMessage) {
  return { id, form: 'async', name, channel, direction };
}

/** The messages of "Orders Queue" per participant, as docs/contracts/requirements.md describes the starting state. */
const CHAIN: World = {
  nodes: [
    { id: 'n_o', type: 'service', name: 'Order Service', x: 60, y: 80 },
    { id: 'n_q', type: 'queue', name: 'Orders Queue', x: 420, y: 80 },
    { id: 'n_b', type: 'service', name: 'Billing', x: 780, y: 80 },
    { id: 'n_i', type: 'service', name: 'Inventory', x: 60, y: 420 },
    { id: 'n_an', type: 'service', name: 'Analytics', x: 420, y: 420 },
    { id: 'n_au', type: 'queue', name: 'Audit Queue', x: 780, y: 420 },
  ],
  edges: [
    { id: 'e_oq', type: 'async', from: 'n_o', to: 'n_q' },
    { id: 'e_qb', type: 'async', from: 'n_q', to: 'n_b' },
    { id: 'e_iq', type: 'async', from: 'n_i', to: 'n_q' },
    { id: 'e_qa', type: 'async', from: 'n_q', to: 'n_an' },
    { id: 'e_bau', type: 'async', from: 'n_b', to: 'n_au' },
  ],
  contracts: {
    // On an edge into the queue "forward" publishes and "backward" reads.
    e_oq: [
      messageContract('a1', { name: 'OrderCreated', channel: 'orders', direction: 'forward' }),
      messageContract('a2', { name: 'RefundIssued', channel: 'refunds', direction: 'backward' }),
      messageContract('a3', { name: 'OrderShipped', channel: 'orders', direction: 'forward' }),
      messageContract('a4', { name: 'Heartbeat', channel: 'health', direction: 'forward' }),
      messageContract('a5', { name: 'Replay', channel: 'orders', direction: 'backward' }),
    ],
    // On an edge out of the queue "forward" reads and "backward" publishes.
    e_qb: [
      messageContract('b1', { name: 'OrderCreated', channel: 'orders', direction: 'forward' }),
      messageContract('b2', { name: 'RefundIssued', channel: 'refunds', direction: 'backward' }),
      messageContract('b3', { name: 'StockReserved', channel: 'stock', direction: 'forward' }),
      messageContract('b4', { name: 'Heartbeat', channel: 'health', direction: 'backward' }),
      messageContract('b5', { name: 'Replay', channel: 'orders', direction: 'forward' }),
    ],
    e_iq: [
      messageContract('c1', { name: 'StockReserved', channel: 'stock', direction: 'forward' }),
    ],
    e_qa: [
      messageContract('d1', { name: 'OrderCreated', channel: 'orders', direction: 'forward' }),
      messageContract('d2', { name: 'OrderShipped', channel: 'orders', direction: 'forward' }),
    ],
  },
};

async function centerX(locator: Locator): Promise<number> {
  const bounds = await locator.boundingBox();

  expect(bounds, 'the element is on screen').not.toBeNull();

  return bounds!.x + bounds!.width / 2;
}

const OTHERS = ['StockReserved', 'OrderShipped', 'Heartbeat', 'Replay', 'Inventory', 'Analytics'];

async function selectChain(page: Page): Promise<Locator> {
  await openWorld(page, CHAIN, { schemaName: 'Overview' });
  // Two async edges through a queue offer the chain in the right panel.
  await clickEdge(page, 'e_oq');
  await clickEdge(page, 'e_qb', 'Shift');

  return byTestId(page, 'contracts-entry');
}

async function openChain(page: Page): Promise<Locator> {
  const entry = await selectChain(page);

  await entry.click();
  await expect(contractsView(page)).toBeVisible();

  return entry;
}

function chainRow(page: Page, address: string): Locator {
  return rows(page).filter({ hasText: address });
}

const CHAIN_NAME = 'Контракты Order Service ⇄ Billing через Orders Queue';

test('path 3: chain Order Service ⇄ Billing via Orders Queue: only shared messages', async ({
  page,
}) => {
  const entry = await selectChain(page);

  await expect(entry).toHaveCount(1);
  await expect(entry).toHaveAccessibleName(CHAIN_NAME);
  await entry.click();
  await expect(contractsView(page)).toBeVisible();
  await expect(rows(page)).toHaveCount(2);
  await expect(chainRow(page, 'OrderCreated @ orders')).toHaveCount(1);
  await expect(chainRow(page, 'RefundIssued @ refunds')).toHaveCount(1);

  for (const bad of OTHERS) {
    await expect(contractsView(page)).not.toContainText(bad);
  }

  // The chain view is read-only.
  await expect(page.getByRole('button', { name: 'Добавить контракт' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Добавить сообщение' })).toHaveCount(0);
});

function stepX(row: Locator, kind: 'publish' | 'read'): Promise<number> {
  return centerX(row.locator(`[data-step="${kind}"]`));
}

test('path 3: direction by participant names: steps on their own side of the queue', async ({
  page,
}) => {
  await openChain(page);
  // The text of a row has no names: the direction shows by where each step stands relative to the queue column
  // (docs/contracts/ux.md).
  const sides = byTestId(page, 'contracts-sides');

  await expect(sides).toContainText(/Order Service[\s\S]*Orders Queue[\s\S]*Billing/);
  const serviceX = await centerX(sides.getByText('Order Service', { exact: true }));
  const queueX = await centerX(sides.getByText('Orders Queue', { exact: true }));
  const billingX = await centerX(sides.getByText('Billing', { exact: true }));
  const created = chainRow(page, 'OrderCreated @ orders');
  const refund = chainRow(page, 'RefundIssued @ refunds');

  expect(serviceX).toBeLessThan(queueX);
  expect(queueX).toBeLessThan(billingX);
  expect(await stepX(created, 'publish')).toBeLessThan(queueX);
  expect(await stepX(created, 'read')).toBeGreaterThan(queueX);
  expect(await stepX(refund, 'publish')).toBeGreaterThan(queueX);
  expect(await stepX(refund, 'read')).toBeLessThan(queueX);
});

async function selectedEdgeIds(selected: Locator): Promise<(string | null)[]> {
  const ids = await selected.evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('data-edge-id')),
  );

  return ids.sort();
}

test('path 3: "Back to schema": both edges of the chain are selected and only them', async ({
  page,
}) => {
  const entry = await openChain(page);

  await page.getByRole('button', { name: 'К схеме' }).click();
  await expect(byTestId(page, 'canvas')).toBeVisible();

  const selected = page.locator('[data-testid=canvas-edge][data-selected=true]');

  await expect(selected).toHaveCount(2);
  expect(await selectedEdgeIds(selected)).toEqual(['e_oq', 'e_qb']);
  // Control of the same query: the other edge is found but not selected.
  await expect(page.locator('[data-testid=canvas-edge][data-edge-id="e_iq"]')).toHaveCount(1);
  await expect(entry).toHaveAccessibleName(CHAIN_NAME);
});

test('path 3: from the chain detail to the edge', async ({ page }) => {
  const entry = await openChain(page);

  await page.getByRole('button', { name: 'К схеме' }).click();
  await entry.click();
  await chainRow(page, 'OrderCreated @ orders').locator('[data-row-key]').click();
  await expect(page.getByRole('button', { name: 'Изменить' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Открыть на связи Order Service — Orders Queue' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Открыть на связи Orders Queue — Billing' }).click();

  await expect(
    page.getByRole('heading', { name: 'OrderCreated @ orders', level: 2 }),
  ).toBeVisible();
  const path = page.getByRole('navigation').filter({ hasText: '·' }).first();

  // The top bar starts with the project "Chat" and ends with the edge of the message.
  await expect(path).toContainText(/^\/\s*Overview\s*\/\s*Orders Queue → Billing · Async\s*\//);
  await expect(path.locator('xpath=../..')).toContainText(
    /Chat[\s\S]*Overview[\s\S]*Orders Queue → Billing · Async/,
  );
  // A single edge offers editing, unlike the chain view.
  await expect(page.getByRole('button', { name: 'Изменить' })).toBeVisible();
});
