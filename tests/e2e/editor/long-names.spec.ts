// Long names of projects, diagrams, nodes and links: the header, the sheet, the lists and the export stay readable.
import { writeFileSync } from 'node:fs';
import { expect, test, type Page, type Locator } from '@playwright/test';
import {
  runExport,
  seedProjects,
  byTestId,
  writtenFiles,
  asText,
  type SeedProject,
} from '@tests/e2e/export/support';
import { selectEdgeVia, isOverlapping } from './support';

test.use({ locale: 'en-US' });

const OUT = process.env.LN_OUT ?? '/tmp';
const SPACED_NAME_80 = 'Проект с очень длинным названием для проверки обрезки '
  .repeat(2)
  .slice(0, 80);
const UNSPACED_NAME_80 = 'Д'.repeat(80);
const SCHEMA_NAME_80 =
  'Схема архитектуры платёжного сервиса с длинным названием для проверки обрезки в шапке'.slice(
    0,
    80,
  );
const NODE60 = 'Мобильное приложение для клиентов банка с длинным названием'.slice(0, 60);
const UNSPACED_NODE_NAME_60 = 'Z'.repeat(60);
const EDGE60 = 'Синхронный вызов платёжного шлюза с повтором при ошибке сети'.slice(0, 60);

function schemaJson(id: string, name: string): string {
  const nodes = [
    { id: 'n1', type: 'client', name: NODE60 },
    { id: 'n2', type: 'service', name: UNSPACED_NODE_NAME_60 },
    { id: 'n3', type: 'database', name: 'Short' },
  ];

  return JSON.stringify({
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes,
    edges: [
      { id: 'e1', type: 'http', name: EDGE60, from: { node: 'n1' }, to: { node: 'n3' } },
      { id: 'e2', type: 'http', name: 'x', from: { node: 'n2' }, to: { node: 'n3' } },
    ],
    layout: {
      nodes: { n1: { x: 20, y: 60 }, n2: { x: 330, y: 60 }, n3: { x: 640, y: 300 } },
      edges: { e1: { waypoints: [] }, e2: { waypoints: [] } },
    },
  });
}

function projectOf(name: string, schema: string): SeedProject {
  return {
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
  };
}

interface Opened {
  project: string;
  schema: string;
  viewportSize?: { width: number; height: number };
}

async function open(
  page: Page,
  { project, schema, viewportSize = { width: 1280, height: 720 } }: Opened,
) {
  await seedProjects(page, [projectOf(project, schema)]);
  await page.setViewportSize(viewportSize);
  await page.goto('/?storage=session');
  await byTestId(page, 'project-row').first().click();
  await byTestId(page, 'schema-item').first().click();
  await expect(byTestId(page, 'canvas')).toBeVisible();
  await expect(byTestId(page, 'canvas-node')).toHaveCount(3);
}

async function isAnyTitleCut(header: Locator): Promise<boolean> {
  return header.evaluate((target) =>
    [...target.querySelectorAll('span[title]')].some(
      (target) => target.scrollWidth > target.clientWidth,
    ),
  );
}

async function measureLines(nameElement: Locator) {
  return nameElement.evaluate((element) => {
    const lineHeight = parseFloat(getComputedStyle(element).lineHeight);

    return {
      lineHeight,
      height: element.getBoundingClientRect().height,
      sh: element.scrollHeight,
    };
  });
}

function lineCountOfShortName(nodes: Locator): Promise<number> {
  return nodes
    .filter({ hasText: 'Short' })
    .getByTestId('canvas-node-name')
    .evaluate(
      (element) =>
        element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight),
    );
}

/** Puts the SVG on the page and reads where its nodes, names and labels stand inside the frame. */
function measureInSvg(page: Page, svgText: string) {
  return page.evaluate((source) => {
    const host = document.createElement('div');

    host.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#fff';
    host.innerHTML = source;
    document.body.appendChild(host);
    const svgElement = host.querySelector('svg')!;
    const frameRect = svgElement.getBoundingClientRect();
    const out: {
      id: string;
      x: number;
      y: number;
      rightGap: number;
      bottomGap: number;
      height: number;
      lineHeight: number;
    }[] = [];

    for (const element of host.querySelectorAll(
      '[data-testid=canvas-node] .text-title,[data-testid=canvas-edge-label],[data-testid=canvas-node]',
    )) {
      const rect = element.getBoundingClientRect();
      const testId = element.getAttribute('data-testid') ?? 'canvas-node-name';
      const start = (element.textContent ?? '').slice(0, 12);

      out.push({
        id: `${testId}:${start}`,
        x: rect.left - frameRect.left,
        y: rect.top - frameRect.top,
        rightGap: frameRect.right - rect.right,
        bottomGap: frameRect.bottom - rect.bottom,
        height: rect.height,
        lineHeight: parseFloat(getComputedStyle(element).lineHeight),
      });
    }

    const width = frameRect.width;
    const height = frameRect.height;

    host.remove();

    return { out, w: width, height };
  }, svgText);
}

for (const [label, path, text] of [
  ['with spaces', SPACED_NAME_80, SCHEMA_NAME_80],
  ['without spaces', UNSPACED_NAME_80, UNSPACED_NAME_80],
] as const) {
  test(`the header at 1280x720 is one line, names of 80 (${label})`, async ({ page }) => {
    expect(path.length).toBe(80);
    expect(text.length).toBe(80);
    await open(page, { project: path, schema: text });
    const header = page.locator('header').first();

    await expect(header.getByTestId('btn-export')).toBeVisible();
    const handleBox = (await header.boundingBox())!;

    expect(handleBox.height, 'header height').toBeLessThanOrEqual(48);
    const settingsBox = (await byTestId(page, 'btn-settings').boundingBox())!;
    const schemaX = (await byTestId(page, 'btn-export').boundingBox())!;

    expect(
      Math.abs(settingsBox.y - schemaX.y),
      'Settings and Export are on one line',
    ).toBeLessThanOrEqual(2);
    // The buttons on the right stay inside the window
    expect(settingsBox.x + settingsBox.width).toBeLessThanOrEqual(1280);
    // Control: the cut is real, at least one of the names is wider than its box
    const isCut = await isAnyTitleCut(header);

    expect(isCut, 'control: the name is truncated with an ellipsis').toBe(true);
    await page.screenshot({
      path: `${OUT}/header-${label === 'with spaces' ? 'sp' : 'ns'}.png`,
      clip: { x: 0, y: 0, width: 1280, height: 120 },
    });
  });
}

test('a node name takes 2 lines, the node height stays, title and aria-label', async ({ page }) => {
  await open(page, { project: 'P', schema: 'S' });
  const all = byTestId(page, 'canvas-node');
  const heights: number[] = [];

  for (let i = 0; i < 3; i++) {
    heights.push((await all.nth(i).boundingBox())!.height);
  }

  expect(new Set(heights.map((height) => Math.round(height))).size, `node heights ${heights}`).toBe(
    1,
  );

  for (const [name, full] of [
    [NODE60, NODE60],
    [UNSPACED_NODE_NAME_60, UNSPACED_NODE_NAME_60],
  ] as const) {
    const node = all.filter({ hasText: name });

    await expect(node).toHaveCount(1);
    await expect(node).toHaveAttribute('title', full);
    await expect(node.locator('xpath=ancestor::*[@aria-label][1]')).toHaveAttribute(
      'aria-label',
      `Node ${full}`,
    );
    const nameElement = node.getByTestId('canvas-node-name');
    const measured = await measureLines(nameElement);

    expect(measured.height, 'no more than two lines').toBeLessThanOrEqual(
      measured.lineHeight * 2 + 1,
    );
    expect(measured.height, 'control: exactly two lines, not one').toBeGreaterThan(
      measured.lineHeight * 1.5,
    );
  }

  // Control: a short name takes one line
  const scrollHeight = await lineCountOfShortName(all);

  expect(scrollHeight).toBeLessThan(1.5);
  await all.first().screenshot({ path: `${OUT}/node-sheet.png` });
  await byTestId(page, 'canvas').screenshot({ path: `${OUT}/sheet.png` });
});

async function zoomOutFourSteps(page: Page): Promise<void> {
  const out = page.getByRole('button', { name: 'Zoom out', exact: true });

  for (let i = 0; i < 4; i++) {
    const isClickable = await out.isEnabled();

    if (isClickable) {
      await out.click();
    }
  }
}

test('an edge label <= 240*zoom, not past the left side, has a title, ghost bends do not cross it', async ({
  page,
}) => {
  await open(page, { project: 'P', schema: 'S' });
  const lab = page.locator('[data-testid=canvas-edge-label][data-edge-id=e1]');

  await expect(lab).toHaveAttribute('title', EDGE60);
  const sheet = (await byTestId(page, 'canvas').boundingBox())!;
  const check = async (tag: string) => {
    const box = (await lab.boundingBox())!;
    const offsetWidth = await lab.evaluate((target) => (target as HTMLElement).offsetWidth);
    const scale = box.width / offsetWidth;

    expect(offsetWidth, `${tag}: offsetWidth`).toBeLessThanOrEqual(240);
    expect(box.width, `${tag}: on-screen width`).toBeLessThanOrEqual(240 * scale + 0.5);
    expect(box.x, `${tag}: left side`).toBeGreaterThanOrEqual(sheet.x);

    return { box, ow: offsetWidth, scale };
  };

  const result = await check('100%');
  const one = (await page
    .locator('[data-testid=canvas-edge-label][data-edge-id=e2]')
    .boundingBox())!;

  expect(
    result.box.height,
    'control: the label is multiline (taller than a single line)',
  ).toBeGreaterThan(one.height * 1.5);
  const edge = page.locator('[data-testid=canvas-edge][data-edge-id=e1]');

  await selectEdgeVia(page, byTestId(page, 'canvas-node').filter({ hasText: NODE60 }), 'Short');
  await expect(edge).toBeAttached();
  const ghost = byTestId(page, 'canvas-waypoint-ghost');

  await expect(ghost.first()).toBeVisible();
  const count = await ghost.count();
  const labelBox = (await lab.boundingBox())!;

  for (let i = 0; i < count; i++) {
    const ghostBox = (await ghost.nth(i).boundingBox())!;

    expect(isOverlapping(ghostBox, labelBox), `ghost bend ${i} crosses the label`).toBe(false);
  }

  expect(count, 'control: there are ghost bends').toBeGreaterThan(0);
  await zoomOutFourSteps(page);

  const zoomedOut = await check('zoomed out');

  expect(zoomedOut.scale, 'control: the zoom changed').toBeLessThan(0.9);
});

test('truncated project and schema rows have a title', async ({ page }) => {
  await seedProjects(page, [projectOf(UNSPACED_NAME_80, SCHEMA_NAME_80)]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?storage=session');
  const row = byTestId(page, 'project-row').first();

  await row.hover();
  const label = row.locator('span[title]').first();

  await expect(label).toHaveAttribute('title', UNSPACED_NAME_80);
  expect(
    await label.evaluate((target) => target.scrollWidth > target.clientWidth),
    'control: truncated',
  ).toBe(true);
  await row.click();
  const item = byTestId(page, 'schema-item').first();

  await item.hover();
  const schemaTitle = item.locator('[title]').first();

  await expect(schemaTitle).toHaveAttribute('title', SCHEMA_NAME_80);
  expect(
    await schemaTitle.evaluate((target) => target.scrollWidth > target.clientWidth),
    'control: truncated',
  ).toBe(true);
  // The folder path on the projects screen
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row').first()).toBeVisible();
  const withTitle = await page
    .locator('[title]')
    .evaluateAll((elements) =>
      elements
        .map((target) => (target as HTMLElement).title)
        .filter((title) => title.includes('/projects')),
    );

  expect(withTitle.length, 'the folder path in title').toBeGreaterThan(0);
});

test.describe('export', () => {
  test.use({ locale: 'ru-RU' });

  test('SVG and PNG export: two lines, inside the frame', async ({ page }) => {
    await open(page, { project: 'P', schema: 'S', viewportSize: { width: 1440, height: 900 } });

    for (const format of ['svg', 'png'] as const) {
      await runExport(page, 'Текущая схема', format);
    }

    const svg = (await writtenFiles(page, '.svg'))[0]!;
    const png = (await writtenFiles(page, '.png'))[0]!;

    writeFileSync(`${OUT}/export.png`, Buffer.from(png.bytes));
    const text = asText(svg);

    writeFileSync(`${OUT}/export.svg`, text);
    const result = await measureInSvg(page, text);

    console.log('SVGBOX', JSON.stringify(result));
    expect(
      result.out.length,
      'control: the nodes and the label are found in the SVG',
    ).toBeGreaterThanOrEqual(5);

    for (const shape of result.out) {
      expect(
        Math.min(shape.x, shape.y, shape.rightGap, shape.bottomGap),
        `inside the frame: ${shape.id}`,
      ).toBeGreaterThanOrEqual(-0.5);
    }

    const nameElement = result.out.filter((shape) => shape.id.startsWith('canvas-node-name'));

    expect(nameElement.length, 'control: three node names are found').toBe(3);

    for (const shape of nameElement.filter((shape) => !shape.id.includes('Short'))) {
      expect(shape.height, `the name in the SVG: ${shape.id} is two lines`).toBeLessThanOrEqual(
        shape.lineHeight * 2 + 1,
      );
      expect(shape.height, `the name in the SVG: ${shape.id} is not one line`).toBeGreaterThan(
        shape.lineHeight * 1.5,
      );
    }
  });
});
