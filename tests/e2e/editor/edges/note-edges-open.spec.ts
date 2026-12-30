import { expect, test, type Page } from '@playwright/test';
import { expectState, PERSIST_URL, recordDialogs, setAutosave } from '@tests/e2e/save/support';
import {
  blank,
  edges,
  nodeByName,
  nodes,
  openEmptySheet,
  replaceEmptySheet,
  SNAPSHOT_KEY,
  selectNode,
  setName,
  byTestId,
} from '@tests/e2e/editor/support';

// A file edited by hand may hold links at a note. Opening drops them with their layout entries and tells the number,
// and is not an edit: the file stays as it was until the first ordinary save writes it without them.

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

type EdgeSpec = [id: string, from: string, to: string];

/** Alpha (client), Beta (service), Memo and Pad (notes). */
function sheet(edgeList: EdgeSpec[]): string {
  const doc = {
    formatVersion: 1,
    kind: 'architecture',
    nodes: [
      { id: 'n_alpha', type: 'client', name: 'Alpha' },
      { id: 'n_beta', type: 'service', name: 'Beta' },
      { id: 'n_memo', type: 'note', name: 'Memo' },
      { id: 'n_pad', type: 'note', name: 'Pad' },
    ],
    edges: edgeList.map(([id, from, to]) => ({
      id,
      type: 'http',
      from: { node: from },
      to: { node: to },
    })),
    layout: {
      nodes: {
        n_alpha: { x: 40, y: 120 },
        n_beta: { x: 520, y: 120 },
        n_memo: { x: 40, y: 460 },
        n_pad: { x: 520, y: 460 },
      },
      edges: Object.fromEntries(edgeList.map(([id]) => [id, { waypoints: [] }])),
    },
  };

  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** One edge that stays, four at a note: into, out of, a loop at a note, and one between two notes. */
const WITH_NOTE_EDGES: EdgeSpec[] = [
  ['e_keep', 'n_alpha', 'n_beta'],
  ['e_in', 'n_alpha', 'n_memo'],
  ['e_out', 'n_memo', 'n_beta'],
  ['e_loop', 'n_memo', 'n_memo'],
  ['e_notes', 'n_memo', 'n_pad'],
];

function storedData(page: Page): Promise<string> {
  return page.evaluate((key) => {
    const snap = JSON.parse(sessionStorage.getItem(key)!) as {
      nodes: { path: string; kind: string; data?: string }[];
    };

    return snap.nodes.find(
      (node) => node.kind === 'file' && /\/schemas\/[^/]+\.json$/.test(node.path),
    )!.data!;
  }, SNAPSHOT_KEY);
}

function decode(data: string): {
  edges: { id: string }[];
  layout: { edges: Record<string, unknown> };
} {
  return JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
}

function project(page: Page) {
  return byTestId(page, 'project-row').filter({ hasText: 'Chat' });
}

/** Project with one schema whose file is `text`, autosave on; ends on the opened sheet. */
async function openWithFile(page: Page, text: string): Promise<string> {
  await openEmptySheet(page, { project: 'Chat', url: PERSIST_URL });
  await setAutosave(page, { isOn: true });
  await expectState(page, 'saved');
  const written = await replaceEmptySheet(page, text);

  await reopen(page);

  return written;
}

async function reopen(page: Page): Promise<void> {
  await page.reload();
  await expect(project(page)).toHaveCount(1);
  await project(page).click();
  await expect(nodes(page)).toHaveCount(4);
}

async function expectUntouched(page: Page, written: string): Promise<void> {
  await expectState(page, 'saved');
  expect(await storedData(page)).toBe(written);
}

/** The bar of the dropped links: yellow, in the area of the bars. */
function noteBar(page: Page) {
  return byTestId(page, 'warning-bars').getByRole('status');
}

test.describe('SSD-266: opening a schema with edges at a note', () => {
  test.use({ locale: 'en-US' });

  test('O1: the edges at a note are gone from the sheet, the message tells 4, the schema is not dirty, the file is untouched until the first edit', async ({
    page,
  }) => {
    const written = await openWithFile(page, sheet(WITH_NOTE_EDGES));

    // The sheet never draws a link at a note, so the model is asked too: the properties panel of Alpha lists
    // its links from the model, and only Alpha → Beta is left
    await expect(edges(page)).toHaveCount(1);
    await expect(edges(page)).toHaveAttribute('data-edge-id', 'e_keep');
    await selectNode(page, nodeByName(page, 'Alpha'));
    await expect(byTestId(page, 'inspector-edge-row')).toHaveCount(1);
    await blank(page);
    const message = noteBar(page);

    await expect(message).toHaveCount(1);
    await expect(message).toBeVisible();
    await expect(message).toContainText('Opening the diagram removed 4 edges attached to notes');
    await expectUntouched(page, written);
    await expect(byTestId(page, 'btn-undo')).toBeDisabled();

    // A second opening of the untouched file: the same message, and still no write
    await reopen(page);
    await expect(edges(page)).toHaveCount(1);
    await expect(noteBar(page)).toContainText('removed 4 edges');
    await expectUntouched(page, written);
  });

  test('O1: the first edit writes the file without the edges at a note, and the next opening has nothing to tell', async ({
    page,
  }) => {
    const written = await openWithFile(page, sheet(WITH_NOTE_EDGES));

    // The first edit: the ordinary save writes the file without the edges and their layout entries
    await selectNode(page, nodeByName(page, 'Alpha'));
    await setName(page, 'Alpha Two');
    await expect(nodeByName(page, 'Alpha Two')).toHaveCount(1);
    await expect.poll(() => storedData(page)).not.toBe(written);
    await expectState(page, 'saved');
    const onDisk = decode(await storedData(page));

    expect(onDisk.edges.map((edge) => edge.id)).toEqual(['e_keep']);
    expect(Object.keys(onDisk.layout.edges)).toEqual(['e_keep']);

    // And the next opening has nothing to tell
    await reopen(page);
    await expect(edges(page)).toHaveCount(1);
    await expect(noteBar(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('O2 (control): a file without edges at a note opens with all its edges and no message', async ({
    page,
  }) => {
    const written = await openWithFile(
      page,
      sheet([
        ['e_keep', 'n_alpha', 'n_beta'],
        ['e_back', 'n_beta', 'n_alpha'],
      ]),
    );

    await expect(edges(page)).toHaveCount(2);
    await expect(noteBar(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expectUntouched(page, written);
  });
});

test.describe('SSD-266: the message in Russian', () => {
  test.use({ locale: 'ru-RU' });

  test('O3: four edges at a note — «убраны 4 связи»', async ({ page }) => {
    // The language follows the browser locale; the sheet is prepared by the same steps as in English
    const written = await openWithFile(page, sheet(WITH_NOTE_EDGES));

    await expect(edges(page)).toHaveCount(1);
    await expect(noteBar(page)).toContainText('убраны 4 связи');
    expect(await storedData(page)).toBe(written);
  });
});
