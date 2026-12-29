// SSD-346 (UX-06) / проверка SSD-392: длинные имена, критерии 1-4, 6, 7.
import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  runExport,
  seedProjects,
  tid,
  writtenFiles,
  asText,
  type SeedProject,
} from '@tests/e2e/export/support';
import { selectEdgeVia } from './support';

test.use({ locale: 'en-US' });

const OUT = process.env.LN_OUT ?? '/tmp';
const SP80 = 'Проект с очень длинным названием для проверки обрезки '.repeat(2).slice(0, 80);
const NS80 = 'Д'.repeat(80);
const SCH80 =
  'Схема архитектуры платёжного сервиса с длинным названием для проверки обрезки в шапке'.slice(
    0,
    80,
  );
const NODE60 = 'Мобильное приложение для клиентов банка с длинным названием'.slice(0, 60);
const NODE60NS = 'Z'.repeat(60);
const EDGE60 = 'Синхронный вызов платёжного шлюза с повтором при ошибке сети'.slice(0, 60);

function schemaJson(id: string, name: string, withEdge = true): string {
  const nodes = [
    { id: 'n1', type: 'client', name: NODE60 },
    { id: 'n2', type: 'service', name: NODE60NS },
    { id: 'n3', type: 'database', name: 'Short' },
  ];

  return JSON.stringify({
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes,
    edges: withEdge
      ? [
          { id: 'e1', type: 'http', name: EDGE60, from: { node: 'n1' }, to: { node: 'n3' } },
          { id: 'e2', type: 'http', name: 'x', from: { node: 'n2' }, to: { node: 'n3' } },
        ]
      : [],
    layout: {
      nodes: { n1: { x: 20, y: 60 }, n2: { x: 330, y: 60 }, n3: { x: 640, y: 300 } },
      edges: { e1: { waypoints: [] }, e2: { waypoints: [] } },
    },
  });
}

const projectOf = (name: string, schema: string): SeedProject => ({
  folder: 'p1',
  id: 'prj_ln00001',
  name,
  schemas: [
    {
      id: 'sch_ln00001',
      file: 'schemas/main.json',
      name: schema,
      text: schemaJson('sch_ln00001', schema),
    },
  ],
});

async function open(
  page: Page,
  project: string,
  schema: string,
  vp = { width: 1280, height: 720 },
) {
  await seedProjects(page, [projectOf(project, schema)]);
  await page.setViewportSize(vp);
  await page.goto('/?storage=session');
  await tid(page, 'project-row').first().click();
  await tid(page, 'schema-item').first().click();
  await expect(tid(page, 'canvas')).toBeVisible();
  await expect(tid(page, 'canvas-node')).toHaveCount(3);
}

for (const [label, p, s] of [
  ['с пробелами', SP80, SCH80],
  ['без пробелов', NS80, NS80],
] as const) {
  test(`кр.1: шапка в 1280x720 в одну строку, имена 80 (${label})`, async ({ page }) => {
    expect(p.length).toBe(80);
    expect(s.length).toBe(80);
    await open(page, p, s);
    const header = page.locator('header').first();

    await expect(header.getByTestId('btn-export')).toBeVisible();
    const hb = (await header.boundingBox())!;

    expect(hb.height, 'высота шапки').toBeLessThanOrEqual(48);
    const st = (await tid(page, 'btn-settings').boundingBox())!;
    const ex = (await tid(page, 'btn-export').boundingBox())!;

    expect(Math.abs(st.y - ex.y), 'Настройки и Экспорт на одной строке').toBeLessThanOrEqual(2);
    // кнопки справа в окне
    expect(st.x + st.width).toBeLessThanOrEqual(1280);
    // контроль: обрезка реальна — имя проекта обрезано (scrollWidth > clientWidth) хотя бы у одного из имён
    const cut = await header.evaluate((h) =>
      [...h.querySelectorAll('span[title]')].some((e) => e.scrollWidth > e.clientWidth),
    );

    expect(cut, 'контроль: имя обрезано многоточием').toBe(true);
    await page.screenshot({
      path: `${OUT}/header-${label === 'с пробелами' ? 'sp' : 'ns'}.png`,
      clip: { x: 0, y: 0, width: 1280, height: 120 },
    });
  });
}

test('кр.2+7: имя узла в 2 строки, высота узла не меняется, title и aria-label', async ({
  page,
}) => {
  await open(page, 'P', 'S');
  const all = tid(page, 'canvas-node');
  const heights: number[] = [];

  for (let i = 0; i < 3; i++) {
    heights.push((await all.nth(i).boundingBox())!.height);
  }

  expect(new Set(heights.map((h) => Math.round(h))).size, `высоты узлов ${heights}`).toBe(1);

  for (const [name, full] of [
    [NODE60, NODE60],
    [NODE60NS, NODE60NS],
  ] as const) {
    const node = all.filter({ hasText: name });

    await expect(node).toHaveCount(1);
    await expect(node).toHaveAttribute('title', full);
    await expect(node.locator('xpath=ancestor::*[@aria-label][1]')).toHaveAttribute(
      'aria-label',
      `Node ${full}`,
    );
    const nm = node.getByTestId('canvas-node-name');
    const m = await nm.evaluate((el) => {
      const lh = parseFloat(getComputedStyle(el).lineHeight);

      return { lh, h: el.getBoundingClientRect().height, sh: el.scrollHeight };
    });

    expect(m.h, 'не более двух строк').toBeLessThanOrEqual(m.lh * 2 + 1);
    expect(m.h, 'контроль: именно две строки, не одна').toBeGreaterThan(m.lh * 1.5);
  }

  // контроль: короткое имя в одну строку
  const sh = await all
    .filter({ hasText: 'Short' })
    .getByTestId('canvas-node-name')
    .evaluate(
      (el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
    );

  expect(sh).toBeLessThan(1.5);
  await all.first().screenshot({ path: `${OUT}/node-sheet.png` });
  await tid(page, 'canvas').screenshot({ path: `${OUT}/sheet.png` });
});

test('кр.3: подпись связи <= 240*масштаб, не за левым краем, title, заготовки не пересекают подпись', async ({
  page,
}) => {
  await open(page, 'P', 'S');
  const lab = page.locator('[data-testid=canvas-edge-label][data-edge-id=e1]');

  await expect(lab).toHaveAttribute('title', EDGE60);
  const sheet = (await tid(page, 'canvas').boundingBox())!;
  const check = async (tag: string) => {
    const b = (await lab.boundingBox())!;
    const ow = await lab.evaluate((e) => (e as HTMLElement).offsetWidth);
    const scale = b.width / ow;

    expect(ow, `${tag}: offsetWidth`).toBeLessThanOrEqual(240);
    expect(b.width, `${tag}: экранная ширина`).toBeLessThanOrEqual(240 * scale + 0.5);
    expect(b.x, `${tag}: левый край`).toBeGreaterThanOrEqual(sheet.x);

    return { b, ow, scale };
  };

  const r = await check('100%');
  const one = (await page
    .locator('[data-testid=canvas-edge-label][data-edge-id=e2]')
    .boundingBox())!;

  expect(r.b.height, 'контроль: подпись многострочная (выше однострочной)').toBeGreaterThan(
    one.height * 1.5,
  );
  // выделить связь и проверить заготовки
  const edge = page.locator('[data-testid=canvas-edge][data-edge-id=e1]');

  await selectEdgeVia(page, tid(page, 'canvas-node').filter({ hasText: NODE60 }), 'Short');
  await expect(edge).toBeAttached();
  const g = tid(page, 'canvas-waypoint-ghost');

  await expect(g.first()).toBeVisible();
  const n = await g.count();
  const lb = (await lab.boundingBox())!;

  for (let i = 0; i < n; i++) {
    const gb = (await g.nth(i).boundingBox())!;
    const hit =
      gb.x < lb.x + lb.width &&
      gb.x + gb.width > lb.x &&
      gb.y < lb.y + lb.height &&
      gb.y + gb.height > lb.y;

    expect(hit, `заготовка ${i} пересекает подпись`).toBe(false);
  }

  expect(n, 'контроль: заготовки есть').toBeGreaterThan(0);
  // масштаб
  const out = page.getByRole('button', { name: 'Zoom out', exact: true });

  for (let i = 0; i < 4; i++) {
    if (await out.isEnabled()) {
      await out.click();
    }
  }

  const r2 = await check('zoomed out');

  expect(r2.scale, 'контроль: масштаб изменился').toBeLessThan(0.9);
});

test('кр.4: title у обрезанных строк проекта и схемы', async ({ page }) => {
  await seedProjects(page, [projectOf(NS80, SCH80)]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?storage=session');
  const row = tid(page, 'project-row').first();

  await row.hover();
  const t = row.locator('span[title]').first();

  await expect(t).toHaveAttribute('title', NS80);
  expect(await t.evaluate((e) => e.scrollWidth > e.clientWidth), 'контроль: обрезано').toBe(true);
  await row.click();
  const item = tid(page, 'schema-item').first();

  await item.hover();
  const t2 = item.locator('[title]').first();

  await expect(t2).toHaveAttribute('title', SCH80);
  expect(await t2.evaluate((e) => e.scrollWidth > e.clientWidth), 'контроль: обрезано').toBe(true);
  // путь папки на экране проектов
  await tid(page, 'btn-back').click();
  await expect(tid(page, 'project-row').first()).toBeVisible();
  const withTitle = await page
    .locator('[title]')
    .evaluateAll((els) =>
      els.map((e) => (e as HTMLElement).title).filter((x) => x.includes('/projects')),
    );

  expect(withTitle.length, 'путь папки в title').toBeGreaterThan(0);
});

test.describe('экспорт', () => {
  test.use({ locale: 'ru-RU' });
  test('кр.6: экспорт SVG и PNG: две строки, внутри рамки', async ({ page }) => {
    await open(page, 'P', 'S', { width: 1440, height: 900 });

    for (const format of ['svg', 'png'] as const) {
      await runExport(page, 'Текущая схема', format);
    }

    const svg = (await writtenFiles(page, '.svg'))[0]!;
    const png = (await writtenFiles(page, '.png'))[0]!;

    writeFileSync(`${OUT}/export.png`, Buffer.from(png.bytes));
    const text = asText(svg);

    writeFileSync(`${OUT}/export.svg`, text);
    const res = await page.evaluate((src) => {
      const host = document.createElement('div');

      host.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#fff';
      host.innerHTML = src;
      document.body.appendChild(host);
      const svgEl = host.querySelector('svg')!;
      const fr = svgEl.getBoundingClientRect();
      const out: {
        id: string;
        x: number;
        y: number;
        r: number;
        b: number;
        h: number;
        lh: number;
      }[] = [];

      for (const el of host.querySelectorAll(
        '[data-testid=canvas-node] .text-title,[data-testid=canvas-edge-label],[data-testid=canvas-node]',
      )) {
        const r = el.getBoundingClientRect();

        out.push({
          id:
            (el.getAttribute('data-testid') ?? 'canvas-node-name') +
            ':' +
            (el.textContent ?? '').slice(0, 12),
          x: r.left - fr.left,
          y: r.top - fr.top,
          r: fr.right - r.right,
          b: fr.bottom - r.bottom,
          h: r.height,
          lh: parseFloat(getComputedStyle(el).lineHeight),
        });
      }

      const w = fr.width,
        h = fr.height;

      host.remove();

      return { out, w, h };
    }, text);

    console.log('SVGBOX', JSON.stringify(res));
    expect(res.out.length, 'контроль: узлы и подпись найдены в SVG').toBeGreaterThanOrEqual(5);

    for (const o of res.out) {
      expect(Math.min(o.x, o.y, o.r, o.b), `внутри рамки: ${o.id}`).toBeGreaterThanOrEqual(-0.5);
    }

    const nm = res.out.filter((o) => o.id.startsWith('canvas-node-name'));

    expect(nm.length, 'контроль: три имени узлов найдены').toBe(3);

    for (const o of nm.filter((o) => !o.id.includes('Short'))) {
      expect(o.h, `имя в SVG: ${o.id} две строки`).toBeLessThanOrEqual(o.lh * 2 + 1);
      expect(o.h, `имя в SVG: ${o.id} не одна строка`).toBeGreaterThan(o.lh * 1.5);
    }
  });
});
