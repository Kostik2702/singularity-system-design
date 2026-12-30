// A link label lies in a label layer above all lines (src/canvas/edge/edge-label.tsx), not inside
// the element of its link.
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Point } from '@/common/types/canvas/point';
import type { ScreenRect } from '@tests/e2e/shared/types';
import {
  EDGE_LABEL,
  blank,
  connect,
  edgeLabel,
  edges,
  openEmptySheet,
  place,
  selectNode,
  takeSnapshot,
  byTestId,
  rectOf,
} from '@tests/e2e/editor/support';

test.use({ locale: 'en-US' });

function isInside(rect: ScreenRect, point: Point): boolean {
  const isInColumn = point.x > rect.x && point.x < rect.x + rect.width;
  const isInRow = point.y > rect.y && point.y < rect.y + rect.height;

  return isInColumn && isInRow;
}

function centre(rect: ScreenRect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function edgeElement(page: Page, id: string): Locator {
  return page.locator(`[data-testid=canvas-edge][data-edge-id="${id}"]`);
}

/** Screen points of the link line: `count` points at equal steps along the path. */
async function pathPoints(page: Page, id: string, count: number): Promise<Point[]> {
  return edgeElement(page, id)
    .locator('.react-flow__edge-path')
    .first()
    .evaluate((element, otherCount) => {
      const path = element as unknown as SVGPathElement;
      const matrix = path.getScreenCTM()!;
      const total = path.getTotalLength();

      return Array.from({ length: otherCount }, (_, i) => {
        const point = path.getPointAtLength((total * (i + 0.5)) / otherCount);

        return {
          x: point.x * matrix.a + point.y * matrix.c + matrix.e,
          y: point.x * matrix.b + point.y * matrix.d + matrix.f,
        };
      });
    }, count);
}

/** The topmost element at a screen point: the link id if it is its label, else a description of the element. */
async function topAt(page: Page, point: Point): Promise<string> {
  return page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);

    if (!element) {
      return 'nothing';
    }

    const label = element.closest('[data-testid=canvas-edge-label]') as HTMLElement | null;

    if (label) {
      return `label:${label.dataset.edgeId}`;
    }

    return `other:${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''}`;
  }, point);
}

/** Two links: the vertical line of the second runs under the label of the first. */
async function twoCrossingEdges(page: Page) {
  await openEmptySheet(page);
  const client = await place(page, { type: 'client', name: 'Alpha', x: 150, y: 300 });
  const service = await place(page, { type: 'service', name: 'Beta', x: 600, y: 300 });
  const database = await place(page, { type: 'database', name: 'Gamma', x: 375, y: 80 });
  const queue = await place(page, { type: 'queue', name: 'Delta', x: 375, y: 430 });

  await connect(page, { node: client, side: 'right' }, { node: service, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  const first = (await takeSnapshot(page)).edges[0]!.id;

  await connect(page, { node: database, side: 'bottom' }, { node: queue, side: 'top' });
  await expect(edges(page)).toHaveCount(2);
  const second = (await takeSnapshot(page)).edges.find((edge) => edge.id !== first)!.id;

  await expect(edgeLabel(page, first)).toHaveText(EDGE_LABEL.generic);
  await expect(edgeLabel(page, second)).toHaveText(EDGE_LABEL.generic);
  await blank(page);

  return { first, second, database };
}

test.describe('Editor: edge labels in a layer above the lines', () => {
  test("another edge's line does not cover a label: plain, with the edge selected and with a node selected", async ({
    page,
  }) => {
    const { first, second, database } = await twoCrossingEdges(page);
    const firstLabel = edgeLabel(page, first);

    const expectLabelOnTop = async (stage: string) => {
      const box = await rectOf(firstLabel);
      // Precondition: the line of the second link passes under the label of the first, else there is nothing to check
      const crossing = (await pathPoints(page, second, 400)).filter((spot) => isInside(box, spot));

      expect(
        crossing.length,
        `${stage}: the second edge's line runs under the first one's label`,
      ).toBeGreaterThan(3);

      for (const spot of crossing) {
        expect(
          await topAt(page, spot),
          `${stage}: a point of the line (${spot.x | 0}, ${spot.y | 0})`,
        ).toBe(`label:${first}`);
      }

      expect(await topAt(page, centre(box)), `${stage}: the label centre`).toBe(`label:${first}`);
    };

    await expectLabelOnTop('nothing selected');

    // A selected link: the library raises its line above the others
    const point = (await pathPoints(page, second, 10))[1]!;

    await page.mouse.click(point.x, point.y);
    await expect(edgeElement(page, second)).toHaveAttribute('data-selected', 'true');
    await expectLabelOnTop('the second edge selected');

    // A selected node: the library raises the lines of its links
    await blank(page);
    await selectNode(page, database);
    await expect(edgeElement(page, second)).toHaveAttribute('data-selected', 'false');
    await expectLabelOnTop('a node selected');
  });

  test("a click on a label selects its edge, even where another edge's line runs under it", async ({
    page,
  }) => {
    const { first, second } = await twoCrossingEdges(page);
    const firstBox = await rectOf(edgeLabel(page, first));
    const secondBox = await rectOf(edgeLabel(page, second));

    // The label of the second link: only that link gets selected, the properties panel shows a link
    await page.mouse.click(centre(secondBox).x, centre(secondBox).y);
    await expect(edgeElement(page, second)).toHaveAttribute('data-selected', 'true');
    await expect(edgeElement(page, first)).toHaveAttribute('data-selected', 'false');
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    await expect(byTestId(page, 'inspector-type')).toHaveText(EDGE_LABEL.generic);

    // The label of the first link at a point under which the second line runs and no label of the second lies
    await blank(page);
    await expect(edgeElement(page, second)).toHaveAttribute('data-selected', 'false');
    const under = (await pathPoints(page, second, 400)).filter(
      (point) => isInside(firstBox, point) && !isInside(secondBox, point),
    );

    expect(
      under.length,
      "there is a point of the second edge's line under the first one's label",
    ).toBeGreaterThan(0);
    const spot = under[Math.floor(under.length / 2)]!;

    expect(await topAt(page, spot), "the first edge's label is on top at the point").toBe(
      `label:${first}`,
    );
    await page.mouse.click(spot.x, spot.y);
    await expect(edgeElement(page, first)).toHaveAttribute('data-selected', 'true');
    await expect(edgeElement(page, second)).toHaveAttribute('data-selected', 'false');
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
  });

  test('a click on a self-loop label selects the self-loop', async ({ page }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'client', name: 'Alpha', x: 200, y: 300 });

    await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
    await expect(edges(page)).toHaveCount(1);
    const id = (await takeSnapshot(page)).edges[0]!.id;

    await blank(page);
    await expect(edgeElement(page, id)).toHaveAttribute('data-selected', 'false');

    const point = centre(await rectOf(edgeLabel(page, id)));

    await page.mouse.click(point.x, point.y);
    await expect(edgeElement(page, id)).toHaveAttribute('data-selected', 'true');
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    await expect(byTestId(page, 'inspector-type')).toHaveText(EDGE_LABEL.generic);
  });
});
