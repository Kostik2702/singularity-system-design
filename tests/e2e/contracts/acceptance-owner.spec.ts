// SSD-482 CT-A: приёмка владельцем — три сквозных пути в веб-сборке (?storage=session), интерфейс на русском.
// Ожидания — из сценариев docs/contracts/requirements.md (S-06.1, S-17.1, S-12.1, S-12.2, S-12.4, S-12.6, S-17.5,
// S-13.1, S-13.2, S-13.6, S-13.7) и Gherkin CT-A (docs/contracts/epic-plan.md), а не из кода: значения заданы здесь.
// Проверки — по наблюдаемому: текст и роли DOM, байты файлов в хранилище (тестовая ручка 7.7), текст экспорта.
// Окно приложения (закрытие с несохранённым, перезапуск процесса) — tests/manual/contracts-acceptance.md.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { asText, writtenFiles } from '@tests/e2e/export/support';
import { exportVia, setAutosave } from '@tests/fixtures/contracts/states';
import { clickEdge, enterContracts, fileText, openWorld, type World } from './support/world';

test.use({ locale: 'ru-RU' });
test.describe.configure({ timeout: 180_000 });

type UnknownRecord = Record<string, unknown> & { id: string };
type ContractsFile = { edges: Record<string, UnknownRecord[]> };

const SAVE = 'ControlOrMeta+s';

function view(page: Page): Locator {
  return byTestId(page, 'contracts-view');
}

function rows(page: Page): Locator {
  return byTestId(page, 'contract-row');
}

function editor(page: Page): Locator {
  return byTestId(page, 'contract-editor');
}

function box(scope: Locator, name: string): Locator {
  return scope.getByRole('textbox', { name, exact: true });
}

function blockOf(scope: Locator, label: string): Locator {
  return scope
    .locator('[data-block]')
    .filter({ has: scope.page().getByRole('heading', { name: label, exact: true }) });
}

function status(page: Page): Locator {
  return page.locator('[data-testid=save-status]:visible').first();
}

function blur(page: Page) {
  return page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** Добавляет поле в блок `label` внутри `scope`: имя, тип (по умолчанию string), обязательность. */
async function addField(
  scope: Locator,
  label: string,
  name: string,
  options: { type?: string; required?: boolean } = {},
): Promise<void> {
  await scope.getByRole('button', { name: `Добавить поле: ${label}` }).click();
  const row = blockOf(scope, label).getByRole('row').last();

  await box(row, 'Поле').fill(name);

  if (options.type) {
    await row.getByRole('combobox', { name: 'Тип' }).click();
    await scope.page().getByRole('option', { name: options.type, exact: true }).click();
  }

  if (options.required) {
    await row.getByRole('switch', { name: 'Обяз.' }).click();
  }
}

/** Ctrl+S при выключенном автосохранении: «Не сохранено» → «Сохранено». */
async function saveNow(page: Page): Promise<void> {
  await blur(page);
  await expect(status(page)).toHaveAttribute('data-state', 'dirty');
  await page.keyboard.press(SAVE);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 15_000 });
  await expect(status(page)).toHaveText(/^Сохранено/);
}

async function readContracts(page: Page, contractsPath: string): Promise<ContractsFile> {
  const text = await fileText(page, contractsPath);

  expect(text, `файл контрактов ${contractsPath} записан`).not.toBeNull();

  return JSON.parse(text!) as ContractsFile;
}

function names(list: unknown): string[] {
  return ((list ?? []) as UnknownRecord[]).map((field) => field.name as string);
}

/** «Перезапуск» веб-сборки: перезагрузка страницы, открыть проект «Chat» из списка (хранилище то же). */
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

/** Раздел Markdown от заголовка `title` (любого уровня) до следующего заголовка того же или более высокого уровня. */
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

// ——— Путь 1. Сквозной HTTP: OAuth от создания до спеки ———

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

test('путь 1 — S-06.1, S-17.1: Web App → API, POST /oauth/token с ответами 200/400/401 — сохранение, перезапуск, экспорт Markdown', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, API_WORLD);

  await setAutosave(page, { isOn: false });
  await clickEdge(page, 'e_web_api');
  await enterContracts(page);
  await page.getByRole('button', { name: 'Добавить контракт' }).click();
  const editorElement = editor(page);

  await expect(editorElement).toBeVisible();

  // S-06.1: метод, путь, тело, ответы
  await box(editorElement, 'Название').fill('Выдача токена');
  await editorElement.getByRole('combobox', { name: 'Метод' }).click();
  await page.getByRole('option', { name: 'POST', exact: true }).click();
  await box(editorElement, 'Путь').fill('/oauth/token');
  await addField(editorElement, 'Тело запроса', 'grant_type', { required: true });
  await addField(editorElement, 'Тело запроса', 'username');
  await addField(editorElement, 'Тело запроса', 'password');
  const responses: [string, string][] = [
    ['200', ''],
    ['400', 'неверный grant_type'],
    ['401', 'неверные учётные данные'],
  ];

  for (const [code, text] of responses) {
    await editorElement.getByRole('button', { name: 'Добавить ответ' }).click();
    const group = editorElement.getByRole('group', { name: /Ответ \d/ }).last();

    await box(group, 'Код').fill(code);

    if (text) {
      await box(group, 'Описание').fill(text);
    }

    if (code === '200') {
      await addField(group, 'Тело ответа', 'access_token', { required: true });
      await addField(group, 'Тело ответа', 'expires_in', { type: 'integer', required: true });
      await box(group, 'Пример тела ответа').fill(EXAMPLE_200);
    }
  }

  // сохранение: при выключенном автосохранении до Ctrl+S файла контрактов нет, после — он с контрактом
  await blur(page);
  expect(await fileText(page, contractsPath), 'до Ctrl+S ничего не записано').toBeNull();
  await saveNow(page);
  const contractsFile = await readContracts(page, contractsPath);

  expect(contractsFile.edges.e_web_api).toHaveLength(1);
  const token = contractsFile.edges.e_web_api![0]!;

  expect(token).toMatchObject({ method: 'POST', path: '/oauth/token', title: 'Выдача токена' });
  expect(names(token.body)).toEqual(['grant_type', 'username', 'password']);
  expect((token.body as UnknownRecord[])[0]!.required).toBe(true);
  const responseList = token.responses as UnknownRecord[];

  expect(responseList.map((response) => response.status).sort()).toEqual([200, 400, 401]);
  const r200 = responseList.find((response) => response.status === 200)!;

  expect(names(r200.body)).toEqual(['access_token', 'expires_in']);
  expect((r200.body as UnknownRecord[]).map((field) => [field.type, field.required])).toEqual([
    ['string', true],
    ['integer', true],
  ]);
  expect(r200.example).toBe(EXAMPLE_200);
  expect(responseList.find((response) => response.status === 401)!.description).toBe(
    'неверные учётные данные',
  );
  expect(contractsFile.edges.e_api_bill ?? [], 'соседняя связь без контрактов').toHaveLength(0);

  // перезапуск: контракт на месте — строка списка и деталь
  await restart(page, 3);
  await clickEdge(page, 'e_web_api');
  await expect(byTestId(page, 'contracts-entry')).toHaveText(/Контракты\s*\(?1\)?$/);
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(1);
  // строка списка (S-06.1; вид строки — ux.md раздел 2.1, «Дорожки сторон», доступное имя — вариант A SSD-567)
  await expect(rows(page).first()).toContainText(/POST\s*\/oauth\/token/);
  await expect(rows(page).first()).toContainText(/200\s*400\s*401/);
  await expect(rows(page).first().locator('[data-row-key]')).toHaveAccessibleName(
    /POST \/oauth\/token, 200, 400, 401, ответы 200, ошибки 400, 401$/,
  );
  await rows(page).first().locator('[data-row-key]').click();
  const article = page.getByRole('article');

  await expect(article.getByRole('heading', { name: 'Ответы' })).toBeVisible();
  await expect(article.getByRole('heading', { name: 'Ошибки' })).toBeVisible();
  const detail = (await article.innerText()).replace(/\s+/g, ' ');
  const [okIndex, errorsIndex] = [detail.indexOf('Ответы'), detail.indexOf('Ошибки')];

  // «Ответы»: 200; «Ошибки»: 400, 401 — коды под своими заголовками
  expect(detail.indexOf('200', okIndex)).toBeGreaterThan(okIndex);
  expect(detail.indexOf('200', okIndex)).toBeLessThan(errorsIndex);
  expect(detail.slice(errorsIndex)).toMatch(/400[\s\S]*401/);
  expect(detail.slice(okIndex, errorsIndex)).not.toMatch(/\b40[01]\b/);

  for (const field of ['grant_type', 'username', 'password', 'access_token', 'expires_in']) {
    expect(detail).toContain(field);
  }

  // негатив: соседняя связь API → Billing контракта не получила
  await page.getByRole('button', { name: 'К списку' }).click();
  await page.getByRole('button', { name: 'К схеме' }).click();
  await clickEdge(page, 'e_api_bill');
  await expect(byTestId(page, 'contracts-entry')).not.toHaveText(/[1-9]/);

  // S-17.1: экспорт текущей схемы на русском — раздел «Контракты» после «Связи», с этим контрактом
  const markdown = await exportMarkdown(page);
  const links = markdown.search(/^#+ Связи$/m);
  const at = markdown.search(/^#+ Контракты$/m);

  expect(links).toBeGreaterThan(-1);
  expect(at).toBeGreaterThan(links);
  const contracts = sectionOf(markdown, /^Контракты$/);
  // текст Markdown без экранирования знаков разметки (`grant\\_type` в исходнике — «grant_type» на странице)
  const edge = unescapeMarkdown(sectionOf(contracts, /^Web App → API, HTTP/));

  expect(edge, 'подраздел связи Web App → API').not.toBe('');
  expect(edge).toMatch(/^#+ Выдача токена$/m);
  expect(edge).toContain('POST /oauth/token');
  expect(edge).toContain('| Поле | Тип | Обязательное | Описание |');

  for (const field of ['grant_type', 'username', 'password', 'access_token', 'expires_in']) {
    expect(edge).toContain(field);
  }

  expect(edge).toMatch(/\b400\b/);
  expect(edge).toMatch(/\b401\b/);
  expect(edge).toContain('неверные учётные данные');
  expect(edge).toContain('```json');
  expect(edge).toContain(EXAMPLE_200);
  expect(markdown.match(/POST \/oauth\/token/g), 'контракт в спеке один раз').toHaveLength(1);
  expect(sectionOf(contracts, /^API → Billing/), 'связь без контрактов — без подраздела').toBe('');
});

// ——— Путь 2. Участник и очередь ———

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

/** «Добавить сообщение» → «Новое сообщение» → «Добавить»: открыт редактор пустого сообщения. */
async function newMessage(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Добавить сообщение' }).first().click();
  await byTestId(page, 'pick-message-dialog')
    .getByRole('button', { name: 'Добавить', exact: true })
    .click();
  await expect(editor(page)).toBeVisible();
}

async function fillMessage(page: Page, channel: string, name: string): Promise<void> {
  await box(editor(page), 'Канал').fill(channel);
  await box(editor(page), 'Имя сообщения').fill(name);
  await page.keyboard.press('Tab'); // Д-06: имя и канал уходят в модель при уходе с поля
}

async function toEdge(page: Page, edgeId: string): Promise<void> {
  await page.getByRole('button', { name: 'К схеме' }).click();
  await clickEdge(page, edgeId);
  await enterContracts(page);
}

test('путь 2 — S-12.1, S-12.2, S-12.4, S-12.6, S-17.5: участник публикует и читает через очередь — общее сообщение, сохранение, спека с подразделом очереди', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, QUEUE);

  await setAutosave(page, { isOn: false });
  await clickEdge(page, 'e_oq');
  await enterContracts(page);

  // S-12.1: на «Order Service → Orders Queue» новое сообщение — «публикует»
  await newMessage(page);
  await expect(radio(page, PUBLISH_EDGE)).toBeChecked();
  await fillMessage(page, 'orders', 'OrderCreated');
  await addField(editor(page), 'Полезная нагрузка', 'orderId', { required: true });
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: 'К списку' }).click();
  // S-12.2: второе сообщение с ролью, изменённой на «читает»
  await newMessage(page);
  await fillMessage(page, 'payments', 'PaymentFailed');
  await radio(page, READ).click();
  await expect(radio(page, READ)).toBeChecked();
  await page.getByRole('button', { name: 'К списку' }).click();
  const publishes = view(page).locator('[data-group="publishes"]');
  const reads = view(page).locator('[data-group="reads"]');

  await expect(publishes).toContainText('OrderCreated @ orders');
  await expect(publishes).not.toContainText('PaymentFailed');
  await expect(reads).toContainText('PaymentFailed @ payments');
  await expect(reads).not.toContainText('OrderCreated');

  // S-12.1 (читает) и S-12.4: на «Orders Queue → Billing» выбрать это сообщение из сообщений очереди
  await toEdge(page, 'e_qb');
  await page.getByRole('button', { name: 'Добавить сообщение' }).first().click();
  const pick = byTestId(page, 'pick-message-dialog');

  await expect(pick).toContainText('OrderCreated');
  await expect(pick).not.toContainText('Order Service'); // участники не показываются
  await pick.getByText('OrderCreated', { exact: true }).click();
  await pick.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(editor(page)).toBeVisible();
  await expect(radio(page, READ)).toBeChecked();
  await expect(editor(page)).toContainText(/используется на 2 связях этой очереди/);
  await addField(editor(page), 'Полезная нагрузка', 'total', { type: 'number' });
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: 'К списку' }).click();
  await expect(view(page)).not.toContainText('Order Service'); // в виде связи — только её концы
  await expect(view(page)).not.toContainText('PaymentFailed'); // чужое сообщение той же очереди не пришло

  // описание общее: на «Order Service → Orders Queue» у OrderCreated поля orderId и total
  await toEdge(page, 'e_oq');
  await rows(page).filter({ hasText: 'OrderCreated' }).locator('[data-row-key]').click();
  const art = page.getByRole('article');

  await expect(art).toContainText('orderId');
  await expect(art).toContainText('total');

  // S-12.6: на «Inventory → Orders Queue» пустое сообщение с тем же каналом и именем присоединяется
  await page.getByRole('button', { name: 'К списку' }).click();
  await toEdge(page, 'e_iq');
  await newMessage(page);
  await expect(radio(page, PUBLISH_EDGE)).toBeChecked();
  await fillMessage(page, 'orders', 'OrderCreated');
  await expect(editor(page)).toContainText('Найдено сообщение очереди, описание подставлено');
  await expect(box(editor(page), 'Поле').first()).toHaveValue('orderId');
  await expect(box(editor(page), 'Поле').nth(1)).toHaveValue('total');
  await page.getByRole('button', { name: 'К списку' }).click();

  // сохранение: байты файла контрактов
  expect(await fileText(page, contractsPath), 'до Ctrl+S ничего не записано').toBeNull();
  await saveNow(page);
  const contractsFile = await readContracts(page, contractsPath);
  const operationsOf = (edge: string) =>
    contractsFile.edges[edge]!.find((schemaEdge) => schemaEdge.name === 'OrderCreated')!;

  for (const edgeId of ['e_oq', 'e_qb', 'e_iq']) {
    expect(operationsOf(edgeId), `OrderCreated на ${edgeId}`).toMatchObject({
      channel: 'orders',
      form: 'async',
    });
    expect(names(operationsOf(edgeId).payload), `поля OrderCreated на ${edgeId}`).toEqual([
      'orderId',
      'total',
    ]);
  }

  // стрелка: Order Service и Inventory публикуют (по стрелке), Billing читает (по стрелке «очередь → Billing»)
  expect([
    operationsOf('e_oq').direction,
    operationsOf('e_iq').direction,
    operationsOf('e_qb').direction,
  ]).toEqual(['forward', 'forward', 'forward']);
  const paymentFailed = contractsFile.edges.e_oq!.find(
    (message) => message.name === 'PaymentFailed',
  )!;

  expect(paymentFailed).toMatchObject({ channel: 'payments', direction: 'backward' });
  expect(contractsFile.edges.e_qb).toHaveLength(1);
  expect(contractsFile.edges.e_iq).toHaveLength(1);

  // S-17.5: спека — сообщение описано один раз в подразделе «Очередь Orders Queue»
  await page.getByRole('button', { name: 'К схеме' }).click();
  const markdown = await exportMarkdown(page);
  const contracts = sectionOf(markdown, /^Контракты$/);

  expect(contracts, 'раздел «Контракты»').not.toBe('');
  const queue = sectionOf(contracts, /^Очередь Orders Queue$/);

  expect(queue, 'подраздел «Очередь Orders Queue»').not.toBe('');
  const heads = queue.split('\n').filter((line) => /^#+ .*OrderCreated/.test(line));

  expect(heads, 'OrderCreated описано один раз').toHaveLength(1);
  const created = sectionOf(queue, /OrderCreated/);
  const publishLine = created.split('\n').find((line) => /Публикуют/.test(line)) ?? '';
  const readLine = created.split('\n').find((line) => /Читают/.test(line)) ?? '';

  expect(publishLine).toContain('Order Service');
  expect(publishLine).toContain('Inventory');
  expect(publishLine).not.toContain('Billing');
  expect(readLine).toContain('Billing');
  expect(readLine).not.toContain('Order Service');
  expect(
    markdown.match(/^\|\s*orderId\s*\|/gm),
    'таблица полей — один раз во всей спеке',
  ).toHaveLength(1);
  expect(markdown.match(/^\|\s*total\s*\|/gm)).toHaveLength(1);
  // подраздел связи ссылается на описание в подразделе очереди
  const edge = sectionOf(contracts, /^Order Service → Orders Queue/);
  const link = /\[[^\]]*OrderCreated[^\]]*\]\(#([^)]+)\)/.exec(edge);

  expect(link, 'ссылка на описание сообщения').not.toBeNull();
  expect(queue).toContain(`id="${link![1]}"`);
});

// ——— Путь 3. Цепочка через очередь ———

function messageContract(
  id: string,
  name: string,
  channel: string,
  direction: 'forward' | 'backward',
) {
  return {
    id,
    form: 'async',
    name,
    channel,
    direction,
  };
}

/** Предыстория US-13 (requirements.md): шесть сообщений «Orders Queue» по участникам. */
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
    // Order Service: стрелка в очередь — forward = публикует, backward = читает
    e_oq: [
      messageContract('a1', 'OrderCreated', 'orders', 'forward'),
      messageContract('a2', 'RefundIssued', 'refunds', 'backward'),
      messageContract('a3', 'OrderShipped', 'orders', 'forward'),
      messageContract('a4', 'Heartbeat', 'health', 'forward'),
      messageContract('a5', 'Replay', 'orders', 'backward'),
    ],
    // Billing: стрелка из очереди — forward = читает, backward = публикует
    e_qb: [
      messageContract('b1', 'OrderCreated', 'orders', 'forward'),
      messageContract('b2', 'RefundIssued', 'refunds', 'backward'),
      messageContract('b3', 'StockReserved', 'stock', 'forward'),
      messageContract('b4', 'Heartbeat', 'health', 'backward'),
      messageContract('b5', 'Replay', 'orders', 'forward'),
    ],
    e_iq: [messageContract('c1', 'StockReserved', 'stock', 'forward')],
    e_qa: [
      messageContract('d1', 'OrderCreated', 'orders', 'forward'),
      messageContract('d2', 'OrderShipped', 'orders', 'forward'),
    ],
  },
};

async function centerX(locator: Locator): Promise<number> {
  const bounds = await locator.boundingBox();

  expect(bounds, 'элемент на экране').not.toBeNull();

  return bounds!.x + bounds!.width / 2;
}

const OTHERS = ['StockReserved', 'OrderShipped', 'Heartbeat', 'Replay', 'Inventory', 'Analytics'];

test('путь 3 — S-13.1, S-13.2, S-13.7, S-13.6: цепочка Order Service ⇄ Billing через Orders Queue — только общие сообщения, возврат с обеими связями, переход к связи', async ({
  page,
}) => {
  await openWorld(page, CHAIN, { schemaName: 'Overview' });
  // S-13.1: две связи Async через очередь — действие цепочки в правой панели
  await clickEdge(page, 'e_oq');
  await clickEdge(page, 'e_qb', 'Shift');
  const entry = byTestId(page, 'contracts-entry');

  await expect(entry).toHaveCount(1);
  await expect(entry).toHaveAccessibleName('Контракты Order Service ⇄ Billing через Orders Queue');
  await entry.click();
  await expect(view(page)).toBeVisible();

  // S-13.2: ровно два общих сообщения с направлениями участников
  await expect(rows(page)).toHaveCount(2);
  const created = rows(page).filter({ hasText: 'OrderCreated @ orders' });
  const refund = rows(page).filter({ hasText: 'RefundIssued @ refunds' });

  await expect(created).toHaveCount(1);
  await expect(refund).toHaveCount(1);
  // направление именами участников (FR-77): над строками стороны «Order Service · Orders Queue · Billing»,
  // шаг «публикует» стоит между публикующим участником и очередью, «читает» — между очередью и читающим
  // (ux.md раздел 2.1, «Дорожки сторон»; в тексте строки имён нет — см. отчёт SSD-482, вопрос о направлении)
  const sides = byTestId(page, 'contracts-sides');

  await expect(sides).toContainText(/Order Service[\s\S]*Orders Queue[\s\S]*Billing/);
  const [serviceX, queueX, billingX] = [
    await centerX(sides.getByText('Order Service', { exact: true })),
    await centerX(sides.getByText('Orders Queue', { exact: true })),
    await centerX(sides.getByText('Billing', { exact: true })),
  ];

  expect(serviceX).toBeLessThan(queueX);
  expect(queueX).toBeLessThan(billingX);
  const step = (row: Locator, kind: 'publish' | 'read') =>
    centerX(row.locator(`[data-step="${kind}"]`));

  // OrderCreated: Order Service → Billing — публикует слева от очереди, читает справа
  expect(await step(created, 'publish')).toBeLessThan(queueX);
  expect(await step(created, 'read')).toBeGreaterThan(queueX);
  // RefundIssued: Billing → Order Service — наоборот
  expect(await step(refund, 'publish')).toBeGreaterThan(queueX);
  expect(await step(refund, 'read')).toBeLessThan(queueX);

  for (const bad of OTHERS) {
    await expect(view(page)).not.toContainText(bad);
  }

  // вид только для чтения: нет добавления
  await expect(page.getByRole('button', { name: 'Добавить контракт' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Добавить сообщение' })).toHaveCount(0);

  // S-13.7: «К схеме» — выделены обе связи цепочки и только они
  await page.getByRole('button', { name: 'К схеме' }).click();
  await expect(byTestId(page, 'canvas')).toBeVisible();
  const selected = page.locator('[data-testid=canvas-edge][data-selected=true]');

  await expect(selected).toHaveCount(2);
  expect(
    (
      await selected.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-edge-id')),
      )
    ).sort(),
  ).toEqual(['e_oq', 'e_qb']);
  // контроль того же запроса: невыделенная связь у запроса есть, но не выделена
  await expect(page.locator('[data-testid=canvas-edge][data-edge-id="e_iq"]')).toHaveCount(1);
  await expect(entry).toHaveAccessibleName('Контракты Order Service ⇄ Billing через Orders Queue');

  // S-13.6: снова в цепочку, деталь OrderCreated → «Открыть на связи Orders Queue — Billing»
  await entry.click();
  await created.locator('[data-row-key]').click();
  await expect(page.getByRole('button', { name: 'Изменить' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Открыть на связи Order Service — Orders Queue' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Открыть на связи Orders Queue — Billing' }).click();
  await expect(
    page.getByRole('heading', { name: 'OrderCreated @ orders', level: 2 }),
  ).toBeVisible();
  const path = page.getByRole('navigation').filter({ hasText: '·' }).first();

  // путь «<проект> / <схема> / Orders Queue → Billing · Async»: проект «Chat» — первое звено верхней панели
  await expect(path).toContainText(/^\/\s*Overview\s*\/\s*Orders Queue → Billing · Async\s*\//);
  await expect(path.locator('xpath=../..')).toContainText(
    /Chat[\s\S]*Overview[\s\S]*Orders Queue → Billing · Async/,
  );
  // на связи — её действия правки (не вид цепочки)
  await expect(page.getByRole('button', { name: 'Изменить' })).toBeVisible();
});
