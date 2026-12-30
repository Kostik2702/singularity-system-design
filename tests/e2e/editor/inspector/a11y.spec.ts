// Focus ring of a node, empty "node links", a hidden ID, the breakdown of a multiple selection, the scrim under a
// dialog and contrast in both themes. Criteria: docs/ux-review/2026-12-12-ux-epic.md, the inspector section.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { chooseTheme, closeSettings, expectTheme, openSettings } from '@tests/e2e/projects/support';
import {
  blank,
  connect,
  dropNode,
  edges,
  nodes,
  openEmptySheet,
  byTestId,
} from '@tests/e2e/editor/support';

test.use({ locale: 'ru-RU' });

function inspector(page: Page) {
  return byTestId(page, 'inspector');
}

function getCount(page: Page) {
  return byTestId(page, 'inspector-count');
}

const NO_EDGES = 'У узла нет связей. Протяните линию от его точки соединения.';

/**
 * The accent token as the browser computes it (rgb): the reference colour of the ring comes from the token, not the
 * node.
 */
function accentRgb(page: Page): Promise<string> {
  return page.evaluate(() => {
    const probe = document.createElement('span');

    probe.style.color = 'var(--color-accent)';
    document.body.append(probe);
    const rgb = getComputedStyle(probe).color;

    probe.remove();

    return rgb;
  });
}

/** Computed style of the ring and the selection of `canvas-node` inside its wrapper. */
function ringOf(node: Locator) {
  return node.evaluate((element) => {
    const style = getComputedStyle(element);

    return {
      style: style.outlineStyle,
      width: style.outlineWidth,
      color: style.outlineColor,
      shadow: style.boxShadow,
      wrapperFocusVisible: element.closest('.react-flow__node')?.matches(':focus-visible') ?? false,
    };
  });
}

/** By keyboard: focus the palette, then Tab until focus lands on the node wrapper. */
async function tabToNode(page: Page): Promise<string> {
  await page.locator('[data-testid=palette-item]').first().focus();

  for (let i = 0; i < 60; i += 1) {
    await page.keyboard.press('Tab');
    const id = await page.evaluate(() => {
      const element = document.activeElement;

      return element?.classList.contains('react-flow__node')
        ? element.getAttribute('data-id')
        : null;
    });

    if (id) {
      return id;
    }
  }

  throw new Error('Tab from the palette did not reach a node in 60 presses');
}

function nodeById(page: Page, id: string) {
  return page.locator(`.react-flow__node[data-id="${id}"] [data-testid=canvas-node]`);
}

test.describe('the node focus ring', () => {
  test('Tab from the palette to a node gives a 2px ring of the accent token colour; a mouse click gives none', async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'Focus' });
    await dropNode(page, 'service', { x: 400, y: 300 });
    await blank(page);
    const accent = await accentRgb(page);

    const id = await tabToNode(page);
    const ring = await ringOf(nodeById(page, id));

    expect(ring.wrapperFocusVisible).toBe(true);
    expect(ring.style).not.toBe('none');
    expect(ring.width).toBe('2px');
    expect(ring.color).toBe(accent);

    await blank(page);
    await nodeById(page, id).click();
    await expect(nodeById(page, id)).toHaveAttribute('data-selected', 'true');
    const mouse = await ringOf(nodeById(page, id));

    // Control: the focus really is on the wrapper, only not "visible"
    expect(mouse.wrapperFocusVisible).toBe(false);
    expect(mouse.style === 'none' || mouse.width === '0px').toBe(true);
  });

  test('a node selected and focused by keyboard shows both the ring and the selection', async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'Focus' });
    await dropNode(page, 'service', { x: 400, y: 300 });
    await blank(page);
    const accent = await accentRgb(page);

    const id = await tabToNode(page);
    const before = await ringOf(nodeById(page, id));

    await page.keyboard.press('Enter');
    await expect(nodeById(page, id)).toHaveAttribute('data-selected', 'true');
    const both = await ringOf(nodeById(page, id));

    expect(both.wrapperFocusVisible).toBe(true);
    expect(both.style).not.toBe('none');
    expect(both.color).toBe(accent);
    // Selection is a box-shadow of the accent colour that was not there before
    expect(both.shadow).toContain(accent);
    expect(before.shadow).not.toContain(accent);
  });
});

test.describe('the node and edge panels', () => {
  test('a node without edges has a hint; with one edge there is the edge row and no hint', async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'Edges' });
    await dropNode(page, 'service', { x: 300, y: 300 });
    const first = nodes(page).nth(0);

    await first.click();
    await expect(inspector(page)).toHaveAttribute('data-mode', 'node');
    await expect(inspector(page).getByText(NO_EDGES, { exact: true })).toBeVisible();
    await expect(byTestId(page, 'inspector-edge-row')).toHaveCount(0);

    await dropNode(page, 'database', { x: 650, y: 300 });
    await connect(page, { node: first, side: 'right' }, { node: nodes(page).nth(1), side: 'left' });
    await expect(edges(page)).toHaveCount(1);
    await blank(page);
    await nodes(page).first().click();
    await expect(byTestId(page, 'inspector-edge-row')).toHaveCount(1);
    await expect(inspector(page).getByText(NO_EDGES, { exact: true })).toHaveCount(0);
  });

  test('the node and edge panels show no "ID:", the heading carries the id in title', async ({
    page,
  }) => {
    await openEmptySheet(page, { project: 'Ids' });
    await dropNode(page, 'service', { x: 300, y: 300 });
    await dropNode(page, 'database', { x: 650, y: 300 });
    const [first, second] = [nodes(page).nth(0), nodes(page).nth(1)];

    await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
    await expect(edges(page)).toHaveCount(1);
    await blank(page);

    const nodeId = await page.locator('.react-flow__node').first().getAttribute('data-id');

    await nodes(page).first().click();
    await expect(inspector(page)).toHaveAttribute('data-mode', 'node');
    const heading = inspector(page).getByRole('heading', { level: 2 });

    await expect(heading).toHaveAttribute('title', nodeId!);
    await expect(page.getByText(/^ID:/)).toHaveCount(0);

    await byTestId(page, 'inspector-edge-row').first().click();
    await expect(inspector(page)).toHaveAttribute('data-mode', 'edge');
    const edgeId = await page.locator('.react-flow__edge').first().getAttribute('data-id');

    await expect(heading).toHaveAttribute('title', edgeId!);
    await expect(page.getByText(/^ID:/)).toHaveCount(0);

    // Control of the query: the same getByText finds a planted specimen
    await inspector(page).evaluate((panel) => {
      const element = document.createElement('span');

      element.textContent = 'ID: e_control';
      panel.append(element);
    });

    await expect(page.getByText(/^ID:/)).toHaveCount(1);
  });
});

async function connectThreeNodes(page: Page): Promise<void> {
  await openEmptySheet(page, { project: 'Multi' });
  await dropNode(page, 'service', { x: 200, y: 300 });
  await dropNode(page, 'database', { x: 500, y: 300 });
  await dropNode(page, 'cache', { x: 800, y: 300 });
  const [first, second, third] = [0, 1, 2].map((i) => nodes(page).nth(i)) as [
    Locator,
    Locator,
    Locator,
  ];

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  await connect(page, { node: second, side: 'right' }, { node: third, side: 'left' });
  await expect(edges(page)).toHaveCount(2);
  await blank(page);
}

// A link is a thin line: click the middle of its path by the SVG geometry, not the centre of the group box
async function clickEdge(page: Page, panel: Locator, { isAdding }: { isAdding: boolean }) {
  const measured = await panel.evaluate((element) => {
    const path = element.querySelector('path')!;
    const point = path.getPointAtLength(path.getTotalLength() / 2);
    const matrix = path.getScreenCTM()!;

    return {
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    };
  });

  if (isAdding) {
    await page.keyboard.down('ControlOrMeta');
  }

  await page.mouse.click(measured.x, measured.y);

  if (isAdding) {
    await page.keyboard.up('ControlOrMeta');
  }
}

function addToSelection(element: Locator) {
  return element.click({ modifiers: ['ControlOrMeta'] });
}

test.describe('the breakdown of a multiple selection (Cmd/Ctrl+click)', () => {
  test('3 nodes and 2 edges; 2 nodes; 1 node and 1 edge; 2 edges', async ({ page }) => {
    await connectThreeNodes(page);
    const [firstNode, secondNode, thirdNode] = await nodes(page).all();
    const [firstEdge, secondEdge] = await edges(page).all();

    await firstNode!.click();
    await addToSelection(secondNode!);
    await addToSelection(thirdNode!);
    await clickEdge(page, firstEdge!, { isAdding: true });
    await clickEdge(page, secondEdge!, { isAdding: true });
    await expect(inspector(page)).toHaveAttribute('data-mode', 'multiple');
    await expect(getCount(page)).toHaveText('Выбрано: 3 узла, 2 связи');

    await blank(page);
    await firstNode!.click();
    await addToSelection(secondNode!);
    await expect(getCount(page)).toHaveText('Выбрано: 2 узла');

    await blank(page);
    await firstNode!.click();
    await clickEdge(page, secondEdge!, { isAdding: true });
    await expect(getCount(page)).toHaveText('Выбрано: 1 узел, 1 связь');

    await blank(page);
    await clickEdge(page, firstEdge!, { isAdding: false });
    await clickEdge(page, secondEdge!, { isAdding: true });
    await expect(getCount(page)).toHaveText('Выбрано: 2 связи');
  });
});

/** Mean brightness (Rec. 709 over sRGB values, 0–255) of the screenshot pixels outside the rectangle `box`. */
async function meanLuma(
  page: Page,
  png: Buffer,
  box: { x: number; y: number; width: number; height: number },
): Promise<number> {
  return page.evaluate(
    async ({ pngBase64, box }) => {
      const image = new Image();

      image.src = `data:image/png;base64,${pngBase64}`;
      await image.decode();
      const canvas = document.createElement('canvas');

      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;

      context.drawImage(image, 0, 0);
      const ratio = image.width / window.innerWidth;
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let sum = 0;
      let count = 0;

      for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
          const isInColumn = x >= box.x * ratio && x < (box.x + box.width) * ratio;
          const isInRow = y >= box.y * ratio && y < (box.y + box.height) * ratio;

          if (isInColumn && isInRow) {
            continue;
          }

          const i = (y * image.width + x) * 4;

          sum += 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
          count += 1;
        }
      }

      return sum / count;
    },
    { pngBase64: png.toString('base64'), box },
  );
}

/** Drop of mean brightness outside the settings window: 1 - (with the window / without). */
async function scrimDrop(page: Page, theme: 'light' | 'dark'): Promise<number> {
  await openEmptySheet(page, { project: 'Scrim' });
  await dropNode(page, 'service', { x: 300, y: 300 });
  await blank(page);
  await openSettings(page, 'ru');
  await chooseTheme(page, 'ru', theme);
  await expectTheme(page, theme);
  const dialog = byTestId(page, 'settings-dialog');
  const box = (await dialog.boundingBox())!;
  // The scrim has no animation to wait for: take shots until two in a row show the same colour
  let shot = await page.screenshot({ animations: 'disabled' });

  await expect
    .poll(async () => {
      const next = await page.screenshot({ animations: 'disabled' });
      const isSame = next.equals(shot);

      shot = next;

      return isSame;
    })
    .toBe(true);

  const withDialog = await meanLuma(page, shot, box);

  await closeSettings(page);
  await expect(page.locator('[data-state=open].fixed.inset-0')).toHaveCount(0);
  const without = await meanLuma(page, await page.screenshot({ animations: 'disabled' }), box);

  test.info().annotations.push({
    type: 'luma',
    description: `${theme}: without the dialog ${without.toFixed(2)}, with it ${withDialog.toFixed(2)}, drop ${((1 - withDialog / without) * 100).toFixed(2)}%`,
  });

  return 1 - withDialog / without;
}

test.describe('dimming under the dialog', () => {
  test('light theme: brightness outside the settings dialog drops by at least 15 %', async ({
    page,
  }) => {
    const drop = await scrimDrop(page, 'light');

    expect(drop, `brightness drop ${drop}`).toBeGreaterThanOrEqual(0.15);
  });

  // The dark theme with the earlier scrim (bg-canvas/70) dropped 0.1164 by this same measure: a new scrim must not dim
  // less than that.
  const DARK_BASE_DROP = 0.1164;

  test('dark theme: the dimming is no weaker than the baseline', async ({ page }) => {
    const drop = await scrimDrop(page, 'dark');

    expect(drop).toBeGreaterThan(0);
    expect(drop, `brightness drop ${drop}`).toBeGreaterThanOrEqual(DARK_BASE_DROP);
  });
});

test.describe('contrast of the new states in both themes', () => {
  for (const theme of ['dark', 'light'] as const) {
    test(`the panel of a node without edges, ${theme} theme: no color-contrast violations`, async ({
      page,
    }) => {
      await openEmptySheet(page, { project: 'Contrast' });
      await openSettings(page, 'ru');
      await chooseTheme(page, 'ru', theme);
      await expectTheme(page, theme);
      await closeSettings(page);
      const first = await dropNode(page, 'service', { x: 300, y: 300 });

      await first.click();
      await expect(inspector(page).getByText(NO_EDGES, { exact: true })).toBeVisible();
      const result = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();

      expect(
        result.violations.map((violation) => violation.nodes.map((node) => node.target)),
      ).toEqual([]);
      // Control: the rule saw the explanation text itself, it is among the checked nodes
      const checked = [...result.passes, ...result.incomplete]
        .filter((outcome) => outcome.id === 'color-contrast')
        .flatMap((outcome) => outcome.nodes.map((node) => node.html));

      expect(
        checked.some((html) => html.includes('inspector-no-edges') || html.includes(NO_EDGES)),
      ).toBe(true);
    });
  }
});
