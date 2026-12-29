// SSD-89, E7f: связь узла с самим собой попадает в экспорт (Markdown и SVG) через окно экспорта.
// Веб-сборка с адресом `?storage=session` держит хранилище снимком в sessionStorage, оттуда тест
// читает записанные файлы (формат: {"version":1,"nodes":[{"path","kind":"dir"|"file","data":base64}]}).
import { expect, test, type Page } from '@playwright/test';
import { connect, edges, openEmptySheet, place, snapshot, tid } from './support';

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
        .filter((n) => n.kind === 'file' && n.path.endsWith(ext!) && n.data !== undefined)
        .map((n) => {
          const bytes = Uint8Array.from(atob(n.data!), (c) => c.charCodeAt(0));

          return { path: n.path, text: new TextDecoder().decode(bytes) };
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
function pathPoints(d: string): { x: number; y: number }[] {
  const nums = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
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
    const a = await place(page, 'service', 200, 300, 'Retrier');
    const b = await place(page, 'database', 700, 300, 'Store');

    await connect(page, a, 'right', b, 'left'); // контроль: обычная связь тоже попадает в файлы
    await expect(edges(page)).toHaveCount(1);
    const ordinaryId = (await snapshot(page)).edges[0]!.id;

    await connect(page, a, 'right', a, 'top');
    await expect(edges(page)).toHaveCount(2);
    const loopId = (await snapshot(page)).edges.find((e) => e.id !== ordinaryId)!.id;

    const mdNames = await exportAs(page, 'markdown');

    expect(mdNames.some((n) => n.endsWith('.md'))).toBe(true);
    const md = await writtenFiles(page, '.md');

    expect(md).toHaveLength(1);
    const lines = md[0]!.text.split('\n');

    expect(lines, 'обычная связь описана').toContain('- Retrier → Store, Generic.');
    expect(lines, 'связь узла с собой: один узел на обоих концах').toContain(
      '- Retrier → Retrier, Generic.',
    );
    expect(lines.filter((l) => l.startsWith('- Retrier →'))).toHaveLength(2);

    const svgNames = await exportAs(page, 'svg');

    expect(svgNames.some((n) => n.endsWith('.svg'))).toBe(true);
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
    expect(Math.max(...pts.map((p) => p.x)), 'уходит правее точки выхода').toBeGreaterThan(
      start.x + 10,
    );
    expect(Math.min(...pts.map((p) => p.y)), 'поднимается выше точки входа').toBeLessThan(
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
    const a = await place(page, 'service', 200, 300, 'Retrier');
    const b = await place(page, 'database', 700, 300, 'Store');

    await connect(page, a, 'right', b, 'left');
    await expect(edges(page)).toHaveCount(1);
    await connect(page, a, 'right', a, 'top');
    await expect(edges(page)).toHaveCount(2);
    const ids = (await snapshot(page)).edges.map((e) => e.id);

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
      expect(labels.filter((l) => l.id === id).map((l) => l.text)).toEqual(['Generic']);
    }
  });
});
