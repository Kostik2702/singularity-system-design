// SSD-89, E7f: связь узла с самим собой попадает в экспорт (Markdown и SVG) через окно экспорта.
// Веб-сборка с адресом `?storage=session` держит хранилище снимком в sessionStorage, оттуда тест
// читает записанные файлы (формат: {"version":1,"nodes":[{"path","kind":"dir"|"file","data":base64}]}).
import { expect, test, type Page } from '@playwright/test';
import { connect, edges, openEmptySheet, place, takeSnapshot, tid } from './support';

test.use({ locale: 'en-US' });

const SNAPSHOT_KEY = 'ssd.web-storage.v1';

type Written = { path: string; text: string };

async function writtenFiles(page: Page, suffix: string): Promise<Written[]> {
  return page.evaluate(
    ([key, ext]) => {
      const raw = sessionStorage.getItem(key!);

      if (!raw) {
        return [];
      }

      const snap = JSON.parse(raw) as { nodes: { path: string; kind: string; data?: string }[] };

      return snap.nodes
        .filter(
          (node) => node.kind === 'file' && node.path.endsWith(ext!) && node.data !== undefined,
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
  await tid(page, 'btn-export').click();
  await expect(tid(page, 'export-dialog')).toBeVisible();
  await tid(page, `export-format-${format}`).click();
  await tid(page, 'export-run').click();
  await expect(tid(page, 'export-result')).toBeVisible();
  await expect(tid(page, 'export-error')).toHaveCount(0);
  const names = await tid(page, 'export-result-file').allTextContents();

  await tid(page, 'export-cancel').click();
  await expect(tid(page, 'export-dialog')).toHaveCount(0);

  return names;
}

/** Числа пути `M x y L … Q … ` по порядку: пары (x, y). */
function pathPoints(pathData: string): { x: number; y: number }[] {
  const nums = (pathData.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const pts: { x: number; y: number }[] = [];

  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push({ x: nums[i]!, y: nums[i + 1]! });
  }

  return pts;
}

test.describe('Экспорт: связь узла с самим собой', () => {
  test('E7f: Markdown описывает её одним узлом на обоих концах, SVG рисует её линию снаружи узла', async ({
    page,
  }) => {
    await openEmptySheet(page, 'Chat', '/?storage=session');
    const first = await place(page, 'service', 200, 300, 'Retrier');
    const second = await place(page, 'database', 700, 300, 'Store');

    await connect(page, first, 'right', second, 'left'); // контроль: обычная связь тоже попадает в файлы
    await expect(edges(page)).toHaveCount(1);
    const ordinaryId = (await takeSnapshot(page)).edges[0]!.id;

    await connect(page, first, 'right', first, 'top');
    await expect(edges(page)).toHaveCount(2);
    const loopId = (await takeSnapshot(page)).edges.find((edge) => edge.id !== ordinaryId)!.id;

    const mdNames = await exportAs(page, 'markdown');

    expect(mdNames.some((mdName) => mdName.endsWith('.md'))).toBe(true);
    const md = await writtenFiles(page, '.md');

    expect(md).toHaveLength(1);
    const lines = md[0]!.text.split('\n');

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
    const pts = pathPoints(loop![1]!);

    expect(pts.length).toBeGreaterThanOrEqual(4);
    const start = pts[0]!;
    const end = pts[pts.length - 1]!;

    // выходит из правой стороны, уходит вправо, поднимается выше входа и входит сверху вниз
    expect(Math.max(...pts.map((point) => point.x)), 'уходит правее точки выхода').toBeGreaterThan(
      start.x + 10,
    );
    expect(Math.min(...pts.map((point) => point.y)), 'поднимается выше точки входа').toBeLessThan(
      end.y - 10,
    );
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
    await openEmptySheet(page, 'Chat', '/?storage=session');
    const first = await place(page, 'service', 200, 300, 'Retrier');
    const second = await place(page, 'database', 700, 300, 'Store');

    await connect(page, first, 'right', second, 'left');
    await expect(edges(page)).toHaveCount(1);
    await connect(page, first, 'right', first, 'top');
    await expect(edges(page)).toHaveCount(2);
    const ids = (await takeSnapshot(page)).edges.map((edge) => edge.id);

    expect(ids).toHaveLength(2);

    await exportAs(page, 'svg');
    const svg = await writtenFiles(page, '.svg');

    expect(svg).toHaveLength(1);
    // подпись читается как текстовое содержимое элемента подписи: атрибуты (aria-label) не в счёт
    const labels = await page.evaluate((src) => {
      const doc = new DOMParser().parseFromString(src, 'image/svg+xml');

      return [...doc.querySelectorAll('[data-testid=canvas-edge-label]')].map((el) => ({
        id: el.getAttribute('data-edge-id'),
        text: (el.textContent ?? '').trim(),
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
