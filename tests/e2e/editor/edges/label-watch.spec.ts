/// <reference lib="dom" />
// The size of a label must not go stale when its link gets selected or its text or font changes: the bend ghosts of a
// selected link must not cross the label as large as it is now.
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  blank,
  connect,
  edges,
  openEmptySheet,
  place,
  byTestId,
  isOverlapping,
  type Box,
} from '@tests/e2e/editor/support';
import { ghosts } from './waypoints-support';

function labelOf(page: Page): Locator {
  return byTestId(page, 'canvas-edge-label').first();
}

const LONG =
  'Очень длинное имя связи, которое обязано перенестись на несколько строк внутри подписи, чтобы она выросла в высоту';

test.use({ locale: 'en-US' });

async function twoNodes(page: Page): Promise<void> {
  await openEmptySheet(page);
  const first = await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
  const second = await place(page, { type: 'database', name: 'Beta', x: 700, y: 520 });

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  await blank(page);
}

async function selectEdge(page: Page): Promise<void> {
  const measured = await edges(page)
    .first()
    .locator('.react-flow__edge-path')
    .first()
    .evaluate((element) => {
      const path = element as unknown as SVGPathElement;
      const matrix = path.getScreenCTM()!;
      const point = path.getPointAtLength(path.getTotalLength() * 0.2);

      return {
        x: point.x * matrix.a + point.y * matrix.c + matrix.e,
        y: point.x * matrix.b + point.y * matrix.d + matrix.f,
      };
    });

  await page.mouse.click(measured.x, measured.y);
  await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
}

async function expectGhostsClear(page: Page, what: string): Promise<Box> {
  await expect(ghosts(page)).toHaveCount(3);
  const labelBox = (await labelOf(page).boundingBox())!;

  for (let i = 0; i < 3; i++) {
    const ghostBox = (await ghosts(page).nth(i).boundingBox())!;

    expect(
      isOverlapping(ghostBox, labelBox),
      `${what}: ghost bend ${i} is not under the label ${JSON.stringify(labelBox)}`,
    ).toBe(false);
  }

  return labelBox;
}

test.describe('label size and ghost bends', () => {
  test('the name replaced, the edge deselected and selected again: ghost bends avoid the label of the new size', async ({
    page,
  }) => {
    await twoNodes(page);
    const small = await (async () => {
      await selectEdge(page);

      return expectGhostsClear(page, 'before the rename');
    })();

    await byTestId(page, 'inspector-name').fill(LONG);
    await expect(labelOf(page)).toHaveText(LONG);
    await blank(page);
    await expect(ghosts(page)).toHaveCount(0);
    await selectEdge(page);
    const big = await expectGhostsClear(page, 'after the rename and selection');

    expect(big.height, 'control: the label grew in height').toBeGreaterThan(small.height * 2);
  });

  test('the name changes outside selection (undo and redo while deselected): ghost bends follow the new size', async ({
    page,
  }) => {
    await twoNodes(page);
    await selectEdge(page);
    await byTestId(page, 'inspector-name').fill(LONG);
    await expect(labelOf(page)).toHaveText(LONG);
    await blank(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'false');
    await expect(labelOf(page)).not.toHaveText(LONG);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(labelOf(page)).toHaveText(LONG);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'false');
    await selectEdge(page);
    const big = await expectGhostsClear(page, 'the name changed without selection');

    expect(big.height, 'control: the label is multiline').toBeGreaterThan(40);
  });

  for (const when of [
    'while the edge is selected',
    'while the edge is deselected, then selected',
  ] as const) {
    test(`the label size changes without a text change (style): ${when}`, async ({ page }) => {
      await twoNodes(page);
      await selectEdge(page);
      await byTestId(page, 'inspector-name').fill(LONG);
      await expect(labelOf(page)).toHaveText(LONG);

      if (when === 'while the edge is deselected, then selected') {
        await blank(page);
      }

      const before = (await labelOf(page).boundingBox())!;

      await page.addStyleTag({
        content: '[data-testid=canvas-edge-label]{font-size:22px !important}',
      });
      await expect
        .poll(async () => (await labelOf(page).boundingBox())!.height, 'control: the label grew')
        .toBeGreaterThan(before.height * 1.3);

      if (when === 'while the edge is deselected, then selected') {
        await selectEdge(page);
      }

      // Wait some frames for the size observer to fire, then measure the ghosts
      await page.evaluate(
        () =>
          new Promise<void>((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
      );
      await expectGhostsClear(page, `style, ${when}`);
    });
  }

  test('an unobserved label (edge not selected) is resized by style, then the edge is selected: the size is fresh', async ({
    page,
  }) => {
    await twoNodes(page);
    await selectEdge(page);
    await byTestId(page, 'inspector-name').fill(LONG);
    await blank(page);
    // The name is set again while the link is not selected: the label effect runs anew with no observer
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(labelOf(page)).toHaveText(LONG);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'false');
    const before = (await labelOf(page).boundingBox())!;

    await page.addStyleTag({
      content: '[data-testid=canvas-edge-label]{font-size:22px !important}',
    });
    await expect
      .poll(async () => (await labelOf(page).boundingBox())!.height, 'control: the label grew')
      .toBeGreaterThan(before.height * 1.3);
    await selectEdge(page);
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    await expectGhostsClear(page, 'style while deselected, then selection');
  });
});
