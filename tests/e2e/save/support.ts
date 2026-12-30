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

// The web build at this address keeps its storage across `page.reload()`.
export const PERSIST_URL = '/?storage=session';

export const PROJECT = 'Chat';
// The interface creates the first schema of a project itself, under this name in English.
export const FIRST_SCHEMA = 'Diagram 1';

interface TestHandle {
  failNextWrite(): void;
  setDelay(ms: number): void;
}

declare global {
  interface Window {
    __MAPS__?: Set<Map<unknown, unknown>>;
  }
}

// The test handle of the page cannot delete a file, so the maps that hold the files are caught by a script set up
// before the application loads; a file is then taken away from the map itself.
export async function catchStorageMaps(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__MAPS__ = new Set();
    const maps = window.__MAPS__;
    const set = Map.prototype.set;

    Map.prototype.set = function (key: unknown, value: unknown) {
      if (typeof key === 'string' && key.startsWith('/projects')) {
        maps.add(this);
      }

      return set.call(this, key, value);
    };
  });
}

// The file as the application sees it: only its own writes refresh the snapshot.
export function isFileLive(page: Page, path: string): Promise<boolean> {
  return page.evaluate((filePath) => {
    if (window.__MAPS__ === undefined) {
      throw new Error('catchStorageMaps was not called before the page loaded');
    }

    return [...window.__MAPS__].some((map) => map.has(filePath));
  }, path);
}

// Runs "Export" of the current diagram from the open window and returns the text of every exported file.
export async function exported(page: Page): Promise<string> {
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  await byTestId(page, 'export-scope').getByText('Current diagram', { exact: true }).click();
  await byTestId(page, 'export-format-markdown').click();
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 15_000 });

  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1') ?? 'null') as {
      nodes: { path: string; data?: string }[];
    };

    return snap.nodes
      .filter((node) => node.path.includes('/export/') && node.data !== undefined)
      .map((node) =>
        new TextDecoder().decode(
          Uint8Array.from(atob(node.data ?? ''), (character) => character.charCodeAt(0)),
        ),
      )
      .join('\n');
  });
}

export function status(page: Page): Locator {
  return byTestId(page, 'save-status');
}

export function autosaveSwitch(page: Page): Locator {
  return byTestId(page, 'autosave-switch');
}

export function saveButton(page: Page): Locator {
  return byTestId(page, 'btn-save');
}

export function leaveDialog(page: Page): Locator {
  return byTestId(page, 'leave-dialog');
}

export function back(page: Page): Locator {
  return page.getByRole('button', { name: /Back to projects/ });
}

export function projectRow(page: Page): Locator {
  return byTestId(page, 'project-row').filter({ hasText: PROJECT });
}

export function alerts(page: Page): Locator {
  return page.getByRole('alert');
}

export function schemaItem(page: Page, name: string): Locator {
  return byTestId(page, 'schema-item').filter({ hasText: name });
}

// `timeout` is for slowed writes: one save is several storage operations, each delayed.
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

// Waits until the write of the setting has gone through.
export async function setAutosave(page: Page, { isOn }: { isOn: boolean }): Promise<void> {
  const switchControl = autosaveSwitch(page);

  const checked = await switchControl.getAttribute('aria-checked');

  if (checked !== String(isOn)) {
    await switchControl.click();
  }

  await expect(switchControl).toHaveAttribute('aria-checked', String(isOn));
}

export async function startPersistent(
  page: Page,
  { isAutosaveOn }: { isAutosaveOn: boolean },
): Promise<void> {
  await openEmptySheet(page, { project: PROJECT, url: PERSIST_URL });
  await setAutosave(page, { isOn: isAutosaveOn });
  await expectState(page, 'saved');
}

// Accepting is required: with no handler Playwright dismisses `beforeunload` and `reload` hangs.
export function recordDialogs(page: Page): string[] {
  const seen: string[] = [];

  page.on('dialog', (dialog) => {
    seen.push(dialog.type());
    void dialog.accept();
  });

  return seen;
}

// The storage survives the reload, and the application starts at the project list.
export async function reloadToProjects(page: Page): Promise<void> {
  await page.reload();
  await expect(byTestId(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
}

export async function reopen(page: Page, schema = FIRST_SCHEMA): Promise<void> {
  await byTestId(page, 'project-row').filter({ hasText: PROJECT }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  const item = schemaItem(page, schema);

  await expect(item).toHaveCount(1);

  const dataActive = await item.getAttribute('data-active');

  if (dataActive !== 'true') {
    await item.click();
  }

  await expect(item).toHaveAttribute('data-active', 'true');
}

export async function reloadAndReopen(page: Page, schema = FIRST_SCHEMA): Promise<void> {
  await reloadToProjects(page);
  await reopen(page, schema);
}

// The node stays selected, so the next edit can be made at once.
export async function addSelectedNode(
  page: Page,
  name: string,
  { x = 160, y = 160 }: { x?: number; y?: number } = {},
): Promise<Locator> {
  const node = await dropNode(page, 'service', { x, y });

  await selectNode(page, node);
  await setName(page, name);
  const named = nodeByName(page, name);

  await expect(named).toHaveCount(1);

  return named;
}

export async function createSchema(page: Page, name: string): Promise<void> {
  await byTestId(page, 'create-schema').click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill(name);
  await page.keyboard.press('Enter');
  await expect(schemaItem(page, name)).toHaveAttribute('data-active', 'true');
}

// One message on the link e_oq (Order Service to Orders Queue); `hasTwo` puts the same one on e_qb too.
const MESSAGE = {
  id: 'm1',
  form: 'async',
  name: 'Order created',
  channel: 'orders',
  direction: 'forward',
};

// Autosave is off and the reversed link is not written anywhere yet.
export async function openReversed(
  page: Page,
  hasTwo = false,
): Promise<{ contractsPath: string; schemaPath: string }> {
  const contracts: Record<string, (typeof MESSAGE)[]> = { e_oq: [MESSAGE] };

  if (hasTwo) {
    contracts.e_qb = [{ ...MESSAGE, id: 'm3' }];
  }

  const { contractsPath } = await openWorld(page, { ...QUEUE_WORLD, contracts });

  await setAutosave(page, { isOn: false });
  await clickEdge(page, 'e_oq');
  await byTestId(page, 'inspector-reverse').click();
  await expectState(page, 'dirty');

  return { contractsPath, schemaPath: contractsPath.replace(/\.contracts\.json$/, '.json') };
}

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
