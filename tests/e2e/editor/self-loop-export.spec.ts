// SSD-89, E7f: связь узла с самим собой попадает в экспорт (Markdown и SVG) через окно экспорта.
// Веб-сборка с адресом `?storage=session` держит хранилище снимком в sessionStorage, оттуда тест
// читает записанные файлы (формат: {"version":1,"nodes":[{"path","kind":"dir"|"file","data":base64}]}).
import { expect, test, type Page } from '@playwright/test';
import { connect, edges, openEmptySheet, place, takeSnapshot, byTestId } from './support';

test.use({ locale: 'en-US' });

const SNAPSHOT_KEY = 'ssd.web-storage.v1';

type Written = { path: string; text: string };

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

/** Числа пути `M x y L … Q … ` по порядку: пары (x, y). */
function pathPoints(pathData: string): { x: number; y: number }[] {
  const numbers = (pathData.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const points: { x: number; y: number }[] = [];

  for (let i = 0; i + 1 < numbers.length; i += 2) {
    points.push({ x: numbers[i]!, y: numbers[i + 1]! });
  }

  return points;
}

test.describe('Экспорт: связь узла с самим собой', () => {
  test('E7f: Markdown описывает её одним узлом на обоих концах, SVG рисует её линию снаружи узла', async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
    const first = await place(page, { type: 'service', name: 'Retrier', x: 200, y: 300 });
    const second = await place(page, { type: 'database', name: 'Store', x: 700, y: 300 });

    // контроль: обычная связь тоже попадает в файлы
    await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
    await expect(edges(page)).toHaveCount(1);
    const ordinaryId = (await takeSnapshot(page)).edges[0]!.id;

    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(2);
    const loopId = (await takeSnapshot(page)).edges.find((edge) => edge.id !== ordinaryId)!.id;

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

    const svgNames = await exportAs(page, 'svg');

    expect(svgNames.some((svgName) => svgName.endsWith('.svg'))).toBe(true);
    const svg = await writtenFiles(page, '.svg');

    expect(svg).toHaveLength(1);
    const text = svg[0]!.text;

    expect(text.startsWith('<svg')).toBe(true);
    const edgePaths = text.match(/<path[^>]*class="react-flow__edge-path"[^>]*>/g) ?? [];

    expect(edgePaths, 'в картинке две линии связей').toHaveLength(2);
    expect(text).toContain(`data-edge-id="${loopId}"`);
    const loop = new RegExp(`data-edge-id="${loopId}"[\\s\\S]*?<path[^>]* d="([^"]+)"`).exec(text);

    expect(loop, 'линия петли найдена в SVG').not.toBeNull();
    const points = pathPoints(loop![1]!);

    expect(points.length).toBeGreaterThanOrEqual(4);
    const start = points[0]!;
    const end = points[points.length - 1]!;

    // выходит из правой стороны, уходит вправо, поднимается выше входа и входит сверху вниз
    expect(
      Math.max(...points.map((point) => point.x)),
      'уходит правее точки выхода',
    ).toBeGreaterThan(start.x + 10);
    expect(
      Math.min(...points.map((point) => point.y)),
      'поднимается выше точки входа',
    ).toBeLessThan(end.y - 10);
    expect(end.x, 'входит левее точки выхода (в верхнюю сторону того же узла)').toBeLessThan(
      start.x,
    );
    // контроль: линия обычной связи — другая, она не поднимается выше обоих своих концов
    const ordinary = new RegExp(
      `data-edge-id="${ordinaryId}"[\\s\\S]*?<path[^>]* d="([^"]+)"`,
    ).exec(text);

    expect(ordinary![1]).not.toBe(loop![1]);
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
    // подпись читается как текстовое содержимое элемента подписи: атрибуты (aria-label) не в счёт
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
