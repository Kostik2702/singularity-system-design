// Helpers that more than one measuring suite of the contracts needs.
// See docs/code/testing.md, "tests/e2e/contracts: measurements".
import { expect, type CDPSession, type Page } from '@playwright/test';
import { byTestId, edges, nodes } from '@tests/e2e/editor/support';
import { busyMs, startLongTasks, stopLongTasks, type Placed } from './nfr';

/** The goal of a transition: selectors with their numbers of elements (null: at least one) and selectors to be gone. */
export interface Target {
  all: [string, number | null][];
  none?: string[];
}

/** The 95th percentile by the nearest rank: the ceil(0.95·n)-th value in ascending order. */
export function p95(xs: number[]): number {
  const sorted = [...xs].sort((left, right) => left - right);

  return sorted[Math.max(Math.ceil(0.95 * sorted.length) - 1, 0)] ?? 0;
}

/**
 * Selects the edge HOT_EDGE: the node by a click event (a node at the left side lies under the panel of the project
 * schemas, and React Flow listens to click on the node), the edge by its row in the panel.
 */
export async function hot(page: Page, placed: Placed): Promise<void> {
  const from = JSON.parse(placed.pair.schema).edges.find(
    (edge: { id: string }) => edge.id === placed.pair.hot.edgeId,
  ).from.node as string;

  await page.locator(`[data-testid=canvas-node][data-node-id="${from}"]`).dispatchEvent('click');
  await page
    .locator(`[data-testid=inspector-edge-row][data-edge-id="${placed.pair.hot.edgeId}"]`)
    .click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

/**
 * A node outside the visible part of the sheet is selected by a click event (React Flow listens to click on the node),
 * the edge by its row in the panel.
 */
export async function selectEdge(page: Page, node: string, edge: string): Promise<void> {
  await page.locator(`[data-testid=canvas-node][data-node-id="${node}"]`).dispatchEvent('click');
  await page.locator(`[data-testid=inspector-edge-row][data-edge-id="${edge}"]`).click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

/** Back to the sheet of PERF500: all 500 nodes and 700 edges are on screen again. */
export async function backToSchema(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Back to diagram' }).click();
  await expect(nodes(page)).toHaveCount(500, { timeout: 30_000 });
  await expect(edges(page)).toHaveCount(700, { timeout: 30_000 });
}

/**
 * The time from the press to the goal on screen plus two frames, taken in the page: from the click event to the frame
 * with the goal in the DOM plus two rAF, so that Playwright checks and the polling of `expect` are not in the number.
 */
export async function timeTo(
  page: Page,
  { cdp, target }: { cdp: CDPSession; target: Target },
  trigger: () => Promise<void>,
): Promise<{ ms: number; busy: number; longest: number }> {
  await page.evaluate((expected) => {
    const testWindow = window as unknown as { __nfrDone?: Promise<number> };
    const isReached = () =>
      expected.all.every(([selection, count]) => {
        const found = document.querySelectorAll(selection).length;

        return count === null ? found > 0 : found === count;
      }) && (expected.none ?? []).every((selection) => document.querySelector(selection) === null);

    testWindow.__nfrDone = new Promise<number>((resolve) => {
      const start = () => {
        const startedAt = performance.now();
        const tick = () => {
          if (isReached()) {
            requestAnimationFrame(() =>
              requestAnimationFrame(() => resolve(performance.now() - startedAt)),
            );
          } else {
            requestAnimationFrame(tick);
          }
        };

        requestAnimationFrame(tick);
      };

      document.addEventListener('click', start, { capture: true, once: true });
    });
  }, target);

  await startLongTasks(page);
  const baseline = await busyMs(cdp);

  await trigger();
  const ms = await page.evaluate(
    () => (window as unknown as { __nfrDone: Promise<number> }).__nfrDone,
  );
  const busy = (await busyMs(cdp)) - baseline;
  const longs = await stopLongTasks(page, 'keep');

  return { ms: Math.round(ms), busy, longest: longs.length === 0 ? 0 : Math.max(...longs) };
}
