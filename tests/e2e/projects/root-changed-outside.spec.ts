// SSD-860 (tester), S-3: another program gives the open project a new name in project.json. The window shows the old
// name until its first save, then the new one everywhere: the header, the stamp, the exports, the list of projects.
// The sheet, the selection and the history go on as if nothing had happened. Expectations come from the ticket.
import { expect, test, type Page } from '@playwright/test';
import { nodeByName, selectEdgeVia } from '@tests/e2e/editor/support';
import {
  asText,
  openSeeded,
  parseXml,
  runExport,
  schemaText,
  seedProjects,
  byTestId,
  writtenFiles,
} from '@tests/e2e/export/support';

test.use({ locale: 'ru-RU' });

const PATH = '/projects/chat/project.json';
const NODES = [
  { id: 'n_1', type: 'client', name: 'Alpha' },
  { id: 'n_2', type: 'service', name: 'Beta' },
];
const EDGES = [{ id: 'e_1', type: 'http', from: 'n_1', to: 'n_2' }];

async function onDisk(page: Page): Promise<Record<string, unknown>> {
  const found = await writtenFiles(page, PATH);

  expect(found).toHaveLength(1);

  return JSON.parse(asText(found[0]!)) as Record<string, unknown>;
}

/** Another program writes the file: past the queue and the memory of the window. */
async function renameOutside(page: Page): Promise<void> {
  const text = JSON.stringify({
    ...(await onDisk(page)),
    name: 'Chat 2',
    updatedAt: '2030-01-01T00:00:00.000Z',
    team: 'new',
  });

  await page.evaluate(
    ([path, content]) => window.__SSD_TEST__!.putBytes(path!, new TextEncoder().encode(content!)),
    [PATH, text],
  );
  expect(await onDisk(page)).toMatchObject({ name: 'Chat 2', team: 'new' });
}

/** The name in the header (and its hint), in the heading for a screen reader and in the stamp. */
async function shows(page: Page, name: string): Promise<void> {
  const label = byTestId(page, 'btn-back').locator('[title]');

  await expect(label).toHaveText(name);
  await expect(label).toHaveAttribute('title', name);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(name);
  await expect(byTestId(page, 'title-block-project')).toHaveText(new RegExp(`${name}$`));
}

async function boxOf(page: Page, name: string) {
  return (await nodeByName(page, name).boundingBox())!;
}

async function drag(page: Page, name: string): Promise<void> {
  const from = await boxOf(page, name);
  const at = { x: from.x + from.width / 2, y: from.y + from.height / 2 };

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 160, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await boxOf(page, name)).y - from.y).toBeGreaterThan(100);
}

/** The project Chat is open, its node is selected, the sheet element is marked, then the name changes outside. */
async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];

  page.on('console', (message) =>
    message.type() === 'error' ? errors.push(message.text()) : undefined,
  );
  page.on('pageerror', (error) => errors.push(error.message));
  await seedProjects(page, [
    {
      folder: 'chat',
      id: 'prj_chat',
      name: 'Chat',
      schemas: [
        {
          id: 'sch_x',
          file: 'schemas/x.json',
          name: 'Обзор',
          text: schemaText({ id: 'sch_x', name: 'Обзор', nodes: NODES, edges: EDGES }),
        },
      ],
    },
  ]);
  await openSeeded(page, 'Chat', 'Обзор');
  await nodeByName(page, 'Alpha').click();
  await expect(nodeByName(page, 'Alpha')).toHaveAttribute('data-selected', 'true');
  await byTestId(page, 'canvas').evaluate((element) => element.setAttribute('data-first', 'yes'));
  await shows(page, 'Chat');
  await renameOutside(page);
  await shows(page, 'Chat');

  return errors;
}

/** The node is moved and the autosave has written it. */
async function moveAndSave(page: Page): Promise<void> {
  await drag(page, 'Alpha');
  await expect(async () => expect((await onDisk(page)).updatedAt).not.toMatch(/^2030/)).toPass();
  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
}

test('S-3 the new name is seen in the header, the stamp and the export after the first save', async ({
  page,
}) => {
  const errors = await open(page);

  await moveAndSave(page);
  await shows(page, 'Chat 2');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(nodeByName(page, 'Alpha')).toHaveAttribute('data-selected', 'true');
  await expect(byTestId(page, 'canvas')).toHaveAttribute('data-first', 'yes');
  expect(await onDisk(page)).toMatchObject({ name: 'Chat 2', team: 'new' });

  const names = await runExport(page, 'Весь проект', 'markdown');

  expect(names.map((path) => path.split('/').pop()).sort()).toEqual(['index.md', 'x.md']);
  const index = asText((await writtenFiles(page, '/index.md'))[0]!);

  expect(index.split('\n')[0]).toBe('# Chat 2');

  await page.reload();
  await expect(byTestId(page, 'project-row')).toHaveCount(1);
  await expect(byTestId(page, 'project-row').locator('[title="Chat 2"]')).toHaveText('Chat 2');
  expect(errors).toEqual([]);
});

test('the history, the contracts view, the picture and the list of projects after the new name', async ({
  page,
}) => {
  const errors = await open(page);
  const start = await boxOf(page, 'Alpha');

  await moveAndSave(page);
  await shows(page, 'Chat 2');

  // one step was made and one step is taken back: the change of the name is not a step
  await byTestId(page, 'btn-undo').click();
  await expect.poll(async () => Math.abs((await boxOf(page, 'Alpha')).y - start.y)).toBeLessThan(2);
  await expect(byTestId(page, 'btn-undo')).toHaveAttribute('aria-disabled', 'true');
  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
  await shows(page, 'Chat 2');
  expect(await onDisk(page)).toMatchObject({ name: 'Chat 2', team: 'new' });

  const [svg] = await runExport(page, 'Текущая схема', 'svg');

  expect(svg).toMatch(/(^|\/)x\.svg$/);
  const written = await writtenFiles(page, '.svg');

  expect(written.map((file) => file.path)).toEqual(['/projects/chat/export/x.svg']);
  expect((await parseXml(page, asText(written[0]!))).stamp).toContain('Chat 2');

  await selectEdgeVia(page, nodeByName(page, 'Alpha'), 'Beta');
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'title-block')).toHaveCount(0);
  await expect(byTestId(page, 'btn-back').locator('[title]')).toHaveText('Chat 2');

  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row')).toHaveCount(1);
  await expect(byTestId(page, 'project-row').locator('[title="Chat 2"]')).toHaveText('Chat 2');
  expect(errors).toEqual([]);
});
