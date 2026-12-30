/// <reference lib="dom" />
import { expect, type Locator, type Page } from '@playwright/test';
import {
  nodeByName,
  openEmptySheet,
  place,
  setName,
  selectNode,
  dropNode,
  byTestId,
} from '@tests/e2e/editor/support';
import { clickEdge, fileText, openWorld, QUEUE_WORLD } from '@tests/e2e/contracts/support/world';

export { nodeByName, openEmptySheet, place, setName, selectNode, dropNode, byTestId };

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

/** Адрес веб-сборки, где хранилище переживает `page.reload()` (контракт SSD-81). */
export const PERSIST_URL = '/?storage=session';

export const PROJECT = 'Chat';
/** Имя первой схемы проекта: интерфейс создаёт её сам (en). */
export const FIRST_SCHEMA = 'Diagram 1';

type TestHandle = { failNextWrite(): void; setDelay(ms: number): void };

export function status(page: Page): Locator {
  return byTestId(page, 'save-status');
}

export function autosaveSwitch(page: Page): Locator {
  return byTestId(page, 'autosave-switch');
}

export function saveButton(page: Page): Locator {
  return byTestId(page, 'btn-save');
}

export function alerts(page: Page): Locator {
  return page.getByRole('alert');
}

export function schemaItem(page: Page, name: string): Locator {
  return byTestId(page, 'schema-item').filter({ hasText: name });
}

/** `timeout` — для медленной записи: одна запись — несколько операций хранилища, каждая с задержкой. */
export async function expectState(page: Page, state: SaveState, timeout = 5000): Promise<void> {
  await expect(status(page)).toHaveAttribute('data-state', state, { timeout });
}

export async function failNextWrite(page: Page): Promise<void> {
  await page.evaluate(() =>
    (window as unknown as { __SSD_TEST__: TestHandle }).__SSD_TEST__.failNextWrite(),
  );
}

export async function setDelay(page: Page, ms: number): Promise<void> {
  await page.evaluate(
    (value) => (window as unknown as { __SSD_TEST__: TestHandle }).__SSD_TEST__.setDelay(value),
    ms,
  );
}

/** Переключатель автосохранения в нужное положение; ждёт, пока запись настройки пройдёт. */
export async function setAutosave(page: Page, on: boolean): Promise<void> {
  const switchControl = autosaveSwitch(page);

  if ((await switchControl.getAttribute('aria-checked')) !== String(on)) {
    await switchControl.click();
  }

  await expect(switchControl).toHaveAttribute('aria-checked', String(on));
}

/** Проект → схема → пустой лист на адресе с переживающим перезагрузку хранилищем. */
export async function startPersistent(page: Page, autosave: boolean): Promise<void> {
  await openEmptySheet(page, PROJECT, PERSIST_URL);
  await setAutosave(page, autosave);
  await expectState(page, 'saved');
}

/**
 * Записывает типы диалогов страницы и принимает их. Принимать обязательно: без обработчика
 * Playwright отклоняет `beforeunload`, и `reload` зависает.
 */
export function recordDialogs(page: Page): string[] {
  const seen: string[] = [];

  page.on('dialog', (dialog) => {
    seen.push(dialog.type());
    void dialog.accept();
  });

  return seen;
}

/** Перезагрузка страницы; хранилище остаётся (адрес с `?storage=session`), открывается список проектов. */
export async function reloadToProjects(page: Page): Promise<void> {
  await page.reload();
  await expect(byTestId(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
}

/** После перезагрузки: открыть проект и (по имени) схему, дождаться листа. */
export async function reopen(page: Page, schema = FIRST_SCHEMA): Promise<void> {
  await byTestId(page, 'project-row').filter({ hasText: PROJECT }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  const item = schemaItem(page, schema);

  await expect(item).toHaveCount(1);

  if ((await item.getAttribute('data-active')) !== 'true') {
    await item.click();
  }

  await expect(item).toHaveAttribute('data-active', 'true');
}

export async function reloadAndReopen(page: Page, schema = FIRST_SCHEMA): Promise<void> {
  await reloadToProjects(page);
  await reopen(page, schema);
}

/** Узел с именем: бросок, имя. Выделение остаётся, чтобы следующую правку можно было сделать сразу. */
export async function addSelectedNode(
  page: Page,
  name: string,
  x = 160,
  y = 160,
): Promise<Locator> {
  const node = await dropNode(page, 'service', x, y);

  await selectNode(page, node);
  await setName(page, name);
  const named = nodeByName(page, name);

  await expect(named).toHaveCount(1);

  return named;
}

/** Новая схема через левую панель. */
export async function createSchema(page: Page, name: string): Promise<void> {
  await byTestId(page, 'create-schema').click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill(name);
  await page.keyboard.press('Enter');
  await expect(schemaItem(page, name)).toHaveAttribute('data-active', 'true');
}

/** SSD-801: связь очереди `e_oq` (Order Service -> Orders Queue) с одним сообщением; `two` - то же сообщение и в `e_qb`. */
const MESSAGE = {
  id: 'm1',
  form: 'async',
  name: 'Order created',
  channel: 'orders',
  direction: 'forward',
};

/** Автосохранение выключено, связь `e_oq` развёрнута, ничего ещё не записано. */
export async function openReversed(
  page: Page,
  two = false,
): Promise<{ contractsPath: string; schemaPath: string }> {
  const { contractsPath } = await openWorld(page, {
    ...QUEUE_WORLD,
    contracts: { e_oq: [MESSAGE], ...(two ? { e_qb: [{ ...MESSAGE, id: 'm3' }] } : {}) },
  });

  await setAutosave(page, false);
  await clickEdge(page, 'e_oq');
  await byTestId(page, 'inspector-reverse').click();
  await expectState(page, 'dirty');

  return { contractsPath, schemaPath: contractsPath.replace(/\.contracts\.json$/, '.json') };
}

/** Что лежит в файлах: начало связи `e_oq`, сторона её сообщения, имена сообщений, место узла `n_o`, число узлов. */
export async function filesOf(page: Page, paths: { contractsPath: string; schemaPath: string }) {
  const schema = JSON.parse((await fileText(page, paths.schemaPath))!) as {
    nodes: { id: string }[];
    edges: { id: string; from: { node: string } }[];
    layout: { nodes: Record<string, { x: number; y: number }> };
  };
  const contracts = JSON.parse((await fileText(page, paths.contractsPath))!) as {
    edges: Record<string, { name: string; direction: string }[]>;
  };

  return {
    from: schema.edges.find((edge) => edge.id === 'e_oq')!.from.node,
    direction: contracts.edges.e_oq![0]!.direction,
    names: Object.values(contracts.edges).flatMap((list) => list.map((message) => message.name)),
    place: schema.layout.nodes.n_o,
    nodes: schema.nodes.length,
  };
}
