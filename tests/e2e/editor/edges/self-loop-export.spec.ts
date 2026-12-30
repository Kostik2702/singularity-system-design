// A link of a node to itself gets into the Markdown and the SVG export. The web build at `?storage=session` keeps the
// files in a sessionStorage snapshot, the test reads them there.
import { expect, test, type Page } from '@playwright/test';
import {
  SNAPSHOT_KEY,
  byTestId,
  connect,
  edges,
  openEmptySheet,
  place,
  takeSnapshot,
} from '@tests/e2e/editor/support';

test.use({ locale: 'en-US' });

interface Written {
  path: string;
  text: string;
}

async function writtenFiles(page: Page, suffix: string): Promise<Written[]> {
  return page.evaluate(
    ([key, extension]) => {
      const raw = sessionStorage.getItem(key!);

      if (!raw) {
        return [];
      }

      const snap = JSON.parse(raw) as { nodes: { path: string; kind: string; data?: string }[] };

      return snap.nodes
        .filter(
          (node) =>
            node.kind === 'file' && node.path.endsWith(extension!) && node.data !== undefined,
        )
        .map((node) => {
          const bytes = Uint8Array.from(atob(node.data!), (character) => character.charCodeAt(0));

          return { path: node.path, text: new TextDecoder().decode(bytes) };
        });
    },
    [SNAPSHOT_KEY, suffix],
  );
}

async function exportAs(page: Page, format: 'markdown' | 'svg'): Promise<string[]> {
  await byTestId(page, 'btn-export').click();
  await expect(byTestId(page, 'export-dialog')).toBeVisible();
  await byTestId(page, `export-format-${format}`).click();
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-result')).toBeVisible();
  await expect(byTestId(page, 'export-error')).toHaveCount(0);
  const names = await byTestId(page, 'export-result-file').allTextContents();

  await byTestId(page, 'export-cancel').click();
  await expect(byTestId(page, 'export-dialog')).toHaveCount(0);

  return names;
}

/** The numbers of the path in order, taken as (x, y) pairs. */
function pathPoints(pathData: string): { x: number; y: number }[] {
  const numbers = (pathData.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const points: { x: number; y: number }[] = [];

  for (let i = 0; i + 1 < numbers.length; i += 2) {
    points.push({ x: numbers[i]!, y: numbers[i + 1]! });
  }

  return points;
}

/** "Retrier" linked to "Store" and to itself; the ids of the two links. */
async function openSheetWithLoop(page: Page) {
  await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
  const first = await place(page, { type: 'service', name: 'Retrier', x: 200, y: 300 });
  const second = await place(page, { type: 'database', name: 'Store', x: 700, y: 300 });

  // The ordinary link is the control: it gets into the files too
  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  const ordinaryId = (await takeSnapshot(page)).edges[0]!.id;

  await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
  await expect(edges(page)).toHaveCount(2);
  const loopId = (await takeSnapshot(page)).edges.find((edge) => edge.id !== ordinaryId)!.id;

  return { ordinaryId, loopId };
}

/** Leaves by the right side, goes up above the entry and comes back into the top side of the same node. */
function expectRunsOutside(points: { x: number; y: number }[]): void {
  expect(points.length).toBeGreaterThanOrEqual(4);
  const start = points[0]!;
  const end = points[points.length - 1]!;

  expect(Math.max(...points.map((point) => point.x)), 'уходит правее точки выхода').toBeGreaterThan(
    start.x + 10,
  );
  expect(Math.min(...points.map((point) => point.y)), 'поднимается выше точки входа').toBeLessThan(
    end.y - 10,
  );
  expect(end.x, 'входит левее точки выхода (в верхнюю сторону того же узла)').toBeLessThan(start.x);
}

function linePattern(edgeId: string): RegExp {
  return new RegExp(`data-edge-id="${edgeId}"[\\s\\S]*?<path[^>]* d="([^"]+)"`);
}

test.describe('Экспорт: связь узла с самим собой', () => {
  test('E7f: Markdown описывает её одним узлом на обоих концах', async ({ page }) => {
    await openSheetWithLoop(page);

    const markdownNames = await exportAs(page, 'markdown');

    expect(markdownNames.some((markdownName) => markdownName.endsWith('.md'))).toBe(true);
    const markdownFile = await writtenFiles(page, '.md');

    expect(markdownFile).toHaveLength(1);
    const lines = markdownFile[0]!.text.split('\n');

    expect(lines, 'обычная связь описана').toContain('- Retrier → Store, Generic.');
    expect(lines, 'связь узла с собой: один узел на обоих концах').toContain(
      '- Retrier → Retrier, Generic.',
    );
    expect(lines.filter((line) => line.startsWith('- Retrier →'))).toHaveLength(2);
  });

  test('E7f: SVG рисует её линию снаружи узла', async ({ page }) => {
    const { ordinaryId, loopId } = await openSheetWithLoop(page);

    const svgNames = await exportAs(page, 'svg');

    expect(svgNames.some((svgName) => svgName.endsWith('.svg'))).toBe(true);
    const svg = await writtenFiles(page, '.svg');

    expect(svg).toHaveLength(1);
    const text = svg[0]!.text;

    expect(text.startsWith('<svg')).toBe(true);
    const edgePaths = text.match(/<path[^>]*class="react-flow__edge-path"[^>]*>/g) ?? [];

    expect(edgePaths, 'в картинке две линии связей').toHaveLength(2);
    expect(text).toContain(`data-edge-id="${loopId}"`);
    const loop = linePattern(loopId).exec(text);

    expect(loop, 'линия петли найдена в SVG').not.toBeNull();
    expectRunsOutside(pathPoints(loop![1]!));
    // Control: the line of the ordinary link is another one
    expect(linePattern(ordinaryId).exec(text)![1]).not.toBe(loop![1]);
  });

  test('E27: SVG несёт подпись каждой связи текстом, а не только в aria-label', async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
    const first = await place(page, { type: 'service', name: 'Retrier', x: 200, y: 300 });
    const second = await place(page, { type: 'database', name: 'Store', x: 700, y: 300 });

    await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
    await expect(edges(page)).toHaveCount(1);
    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(2);
    const ids = (await takeSnapshot(page)).edges.map((edge) => edge.id);

    expect(ids).toHaveLength(2);

    await exportAs(page, 'svg');
    const svg = await writtenFiles(page, '.svg');

    expect(svg).toHaveLength(1);
    // The label counts only as text content of its element: an aria-label would not be seen in the picture
    const labels = await page.evaluate((source) => {
      const doc = new DOMParser().parseFromString(source, 'image/svg+xml');

      return [...doc.querySelectorAll('[data-testid=canvas-edge-label]')].map((element) => ({
        id: element.getAttribute('data-edge-id'),
        text: (element.textContent ?? '').trim(),
      }));
    }, svg[0]!.text);

    expect(labels, 'в картинке по одной подписи на связь').toHaveLength(2);

    for (const id of ids) {
      expect(labels.filter((label) => label.id === id).map((label) => label.text)).toEqual([
        'Generic',
      ]);
    }
  });
});
