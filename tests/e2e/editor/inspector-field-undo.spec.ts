// SSD-403 (проверка SSD-418): Cmd/Ctrl+Z и Cmd/Ctrl+Shift+Z в поле откатывают только своё поле.
// Стек нативных правок браузера общий на документ, и шаг undo/redo адресуется полю, где он был сделан,
// а не полю с фокусом: без правки откат в «Description» откатывал имя узла, переносил туда фокус и
// писал имя в модель. Модель проверяется по узлу на листе и после сохранения с перезагрузкой.
// Принятое владельцем следствие варианта V1: откат в поле «застревает», если сверху стека чужой шаг.
import { expect, test, type Page } from '@playwright/test';
import {
  addSelectedNode,
  expectState,
  nodeByName,
  recordDialogs,
  reloadAndReopen,
  saveButton,
  selectNode,
  startPersistent,
  byTestId,
} from '@tests/e2e/save/support';
import { blank, connect, dropNode, edgeLabel, selectEdgeVia } from './support';

test.use({ locale: 'en-US' });
test.beforeEach(({ page }) => {
  recordDialogs(page);
});

// Cmd на macOS, Ctrl на Linux и Windows
const UNDO = 'ControlOrMeta+z';
const REDO = 'ControlOrMeta+Shift+z';
const NAME = 'Named';

function name(page: Page) {
  return byTestId(page, 'inspector-name');
}

function description(page: Page) {
  return byTestId(page, 'inspector-description');
}

/** Сохранить, перезагрузить, открыть схему и выделить узел NAME: поля инспектора — с диска. */
async function saveReloadSelect(page: Page, nodeName: string): Promise<void> {
  await saveButton(page).click();
  await expectState(page, 'saved');
  await reloadAndReopen(page);
  await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
  await selectNode(page, nodeByName(page, nodeName));
}

/** Узел, имя которого набрано в поле; возвращает имя узла до набора (наблюдаемое состояние до действия). */
async function namedNode(page: Page): Promise<string> {
  await startPersistent(page, { isAutosaveOn: false });
  const node = await dropNode(page, 'service', { x: 160, y: 160 });

  await selectNode(page, node);
  const before = await name(page).inputValue();

  await name(page).fill(NAME);
  await expect(nodeByName(page, NAME)).toHaveCount(1);

  return before;
}

test('AC1 Undo в нетронутом Description: имя в поле, на листе и на диске прежнее, фокус в Description', async ({
  page,
}) => {
  await namedNode(page);
  await description(page).focus();

  // повтор — тоже без эффекта
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press(UNDO);
  }

  await expect(name(page)).toHaveValue(NAME);
  await expect(description(page)).toHaveValue('');
  await expect(description(page)).toBeFocused();
  await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await saveReloadSelect(page, NAME);
  await expect(name(page)).toHaveValue(NAME);
});

test('AC1 имя набрано с клавиатуры, Description выбран щелчком: Undo не трогает имя', async ({
  page,
}) => {
  await startPersistent(page, { isAutosaveOn: false });
  const node = await addSelectedNode(page, 'X');

  await name(page).fill('');
  await name(page).pressSequentially(NAME);
  await expect(node).toHaveCount(0); // имя на листе сменилось с 'X'
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await description(page).click();
  await page.keyboard.press(UNDO);
  await expect(name(page)).toHaveValue(NAME);
  await expect(description(page)).toBeFocused();
  await expect(nodeByName(page, NAME)).toHaveCount(1);
});

test('AC2 Undo/Redo в Description трогают только Description; модель на диске согласована', async ({
  page,
}) => {
  await namedNode(page);
  await description(page).fill('About');
  await page.keyboard.press(UNDO);
  await expect(description(page)).toHaveValue('');
  await expect(name(page)).toHaveValue(NAME);
  await page.keyboard.press(UNDO); // своего шага больше нет: имя всё равно прежнее
  await expect(name(page)).toHaveValue(NAME);
  await expect(description(page)).toBeFocused();
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await page.keyboard.press(REDO);
  await expect(description(page)).toHaveValue('About');
  await expect(name(page)).toHaveValue(NAME);
  await expect(description(page)).toBeFocused();
  await saveReloadSelect(page, NAME);
  await expect(name(page)).toHaveValue(NAME);
  await expect(description(page)).toHaveValue('About');
});

test('AC3 после захода в Description Undo в Name откатывает имя (своя история поля цела)', async ({
  page,
}) => {
  const before = await namedNode(page);

  expect(before).not.toBe(NAME);
  expect(before).not.toBe('');
  await description(page).focus();
  await name(page).focus();
  await page.keyboard.press(UNDO);
  await expect(name(page)).toHaveValue(before);
  await expect(name(page)).toBeFocused();
  await expect(description(page)).toHaveValue('');
  await expect(nodeByName(page, NAME)).toHaveCount(0);
  await expect(nodeByName(page, before)).toHaveCount(1);
  await saveReloadSelect(page, before);
  await expect(name(page)).toHaveValue(before);
});

test('Redo в Description не возвращает откаченное имя; в Name своё Redo работает', async ({
  page,
}) => {
  const before = await namedNode(page);

  await page.keyboard.press(UNDO); // фокус в Name: своё имя откатилось
  await expect(name(page)).toHaveValue(before);
  await description(page).focus();
  await page.keyboard.press(REDO); // шаг redo — имени, фокус — в Description
  await expect(name(page)).toHaveValue(before);
  await expect(description(page)).toBeFocused();
  await expect(nodeByName(page, before)).toHaveCount(1);
  await name(page).focus();
  await page.keyboard.press(REDO);
  await expect(name(page)).toHaveValue(NAME);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
});

test('AC4 Undo и Redo вне поля — по-прежнему история листа', async ({ page }) => {
  await namedNode(page);
  await blank(page);
  await expect(name(page)).toHaveCount(0);
  await page.keyboard.press(UNDO); // последний шаг листа — имя
  await expect(nodeByName(page, NAME)).toHaveCount(0);
  await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
  await page.keyboard.press(UNDO); // узел убран
  await expect(byTestId(page, 'canvas-node')).toHaveCount(0);
  await page.keyboard.press(REDO);
  await page.keyboard.press(REDO);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
});

test('связь: Undo в описании связи не откатывает её имя на листе', async ({ page }) => {
  await startPersistent(page, { isAutosaveOn: false });
  const first = await addSelectedNode(page, 'Alpha', { x: 160, y: 160 });

  await addSelectedNode(page, 'Beta', { x: 520, y: 160 });
  await connect(
    page,
    { node: first, side: 'right' },
    { node: nodeByName(page, 'Beta'), side: 'left' },
  );
  await expect(byTestId(page, 'canvas-edge')).toHaveCount(1);
  await selectEdgeVia(page, first, 'Beta');
  const edgeId = await byTestId(page, 'canvas-edge').getAttribute('data-edge-id');

  expect(edgeId).not.toBeNull();
  await name(page).fill('Calls');
  await expect(byTestId(page, 'canvas-edge-label').filter({ hasText: 'Calls' })).toHaveCount(1);
  await description(page).focus();
  await page.keyboard.press(UNDO);
  await expect(name(page)).toHaveValue('Calls');
  await expect(description(page)).toBeFocused();
  await expect(byTestId(page, 'canvas-edge-label').filter({ hasText: 'Calls' })).toHaveCount(1);
  await expect(edgeLabel(page, edgeId!)).toHaveText('Calls');
});

test('переименование схемы: Undo в его поле не откатывает имя узла, своё поле откатывает', async ({
  page,
}) => {
  await namedNode(page);
  const row = byTestId(page, 'schema-item').filter({
    has: page.getByText('Diagram 1', { exact: true }),
  });

  await row.hover();
  await row.getByRole('button', { name: 'Rename' }).click();
  const field = page.getByRole('textbox', { name: 'Diagram name' });

  await expect(field).toBeFocused();
  await page.keyboard.press(UNDO); // своих шагов нет, сверху — имя узла
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Diagram 1');
  await field.fill('Renamed');
  await page.keyboard.press(UNDO); // свой шаг
  await expect(field).toHaveValue('Diagram 1');
  await expect(nodeByName(page, NAME)).toHaveCount(1);
});

test('ввод не гасится: набор, IME-композиция и вставка в Description доходят до модели', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await namedNode(page);
  await description(page).click();
  await page.keyboard.type('ab');
  const cdp = await context.newCDPSession(page);

  await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '日' });
  await expect(description(page)).toHaveValue('ab日');
  await page.evaluate(() => navigator.clipboard.writeText('P'));
  await page.keyboard.press('ControlOrMeta+v');
  await expect(description(page)).toHaveValue('ab日P');
  await expect(name(page)).toHaveValue(NAME);
  await saveReloadSelect(page, NAME);
  await expect(description(page)).toHaveValue('ab日P');
});
