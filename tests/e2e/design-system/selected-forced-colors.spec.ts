/// <reference lib="dom" />
// Selected items and the link target in forced colours; system colours come from a specimen in the same container, the
// fill under letters from screenshot pixels. See docs/code/testing.md, "tests/e2e/design-system".
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openEmptySheet, place, selectNode, byTestId } from '@tests/e2e/editor/support';
import type { ThemeChoice, ScreenRect, RgbColor } from '@tests/e2e/shared/types';
import { THEMES, forceColors, item, openGallery, tabTo } from './support';

const SCALE = 2;

test.use({ locale: 'en-US', deviceScaleFactor: SCALE });

type System = 'Highlight' | 'HighlightText' | 'Canvas' | 'CanvasText' | 'GrayText';

/** `Highlight` is translucent and differs inside the sheet, so the specimen is put next to the element. */
function sys(near: Locator, name: System): Promise<string> {
  return near.evaluate((node, color) => {
    const one = document.createElement('i');

    one.style.cssText = 'position:absolute;forced-color-adjust:none';
    one.style.backgroundColor = color;
    node.parentElement!.append(one);
    const got = getComputedStyle(one).backgroundColor;

    one.remove();

    return got;
  }, name);
}

function styleOf(element: Locator, pseudo?: string) {
  return element.evaluate((node, pseudoElement) => {
    const style = getComputedStyle(node, pseudoElement);

    return {
      color: style.color,
      background: style.backgroundColor,
      border: style.borderTopColor,
      borderWidth: style.borderTopWidth,
      outline:
        style.outlineStyle === 'none' ? 'none' : `${style.outlineStyle} ${style.outlineWidth}`,
      outlineColor: style.outlineColor,
      outlineOffset: style.outlineOffset,
      shadow: style.boxShadow,
      opacity: style.opacity,
    };
  }, pseudo);
}

async function boxOf(element: Locator): Promise<ScreenRect> {
  return (await element.boundingBox())!;
}

/** The letters themselves, which are smaller than the box of the element. */
function textBox(element: Locator): Promise<ScreenRect> {
  return element.evaluate((node) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode();

    while (text && !text.textContent!.trim()) {
      text = walker.nextNode();
    }

    const range = document.createRange();

    range.selectNodeContents(text!);
    const rect = range.getBoundingClientRect();

    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
}

interface Shot {
  main(rect: ScreenRect): Promise<RgbColor>;
  /** In page px */
  at(x: number, y: number): Promise<RgbColor>;
}

async function shoot(page: Page): Promise<Shot> {
  const png = (await page.screenshot({ animations: 'disabled', caret: 'hide' })).toString('base64');
  const read = (rect: ScreenRect) =>
    page.evaluate(
      async ([data, box, scale]) => {
        const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const canvas = document.createElement('canvas');

        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d', { willReadFrequently: true })!;

        context.drawImage(image, 0, 0);
        const width = Math.max(1, Math.floor(box.width * scale));
        const height = Math.max(1, Math.floor(box.height * scale));
        const px = context.getImageData(
          Math.floor(box.x * scale),
          Math.floor(box.y * scale),
          width,
          height,
        ).data;
        const count = new Map<string, number>();

        for (let i = 0; i < px.length; i += 4) {
          const key = `${px[i]},${px[i + 1]},${px[i + 2]}`;

          count.set(key, (count.get(key) ?? 0) + 1);
        }

        const [top] = [...count].sort((left, right) => right[1] - left[1])[0]!;

        return top.split(',').map(Number) as [number, number, number];
      },
      [png, rect, SCALE] as const,
    );

  return {
    main: read,
    at: (x, y) => read({ x, y, width: 1 / SCALE, height: 1 / SCALE }),
  };
}

function near(left: RgbColor, right: RgbColor) {
  return left.every((channel, i) => Math.abs(channel - right[i]!) <= 8);
}

function rgbOf(css: string) {
  return css
    .match(/\d+(\.\d+)?/g)!
    .slice(0, 3)
    .map(Number) as RgbColor;
}

/**
 * The same fill must be behind the letters as on the whole element: a window-coloured backplate under them is not
 * allowed.
 */
async function expectFilled(page: Page, box: Locator, texts: Locator[]) {
  const [fill, ink, window] = await Promise.all([
    sys(box, 'Highlight'),
    sys(box, 'HighlightText'),
    sys(box, 'Canvas'),
  ]);

  await expect.poll(async () => (await styleOf(box)).background).toBe(fill);

  for (const text of texts) {
    await expect.poll(async () => (await styleOf(text)).color).toBe(ink);
  }

  const shot = await shoot(page);
  const whole = await shot.main(await boxOf(box));

  expect(
    near(whole, rgbOf(window)),
    `the element is filled with a colour other than the window's: ${whole}`,
  ).toBe(false);

  for (const text of texts) {
    const under = await shot.main(await textBox(text));

    expect(near(under, whole), `fill behind the letters: ${under} against ${whole}`).toBe(true);
  }
}

async function expectRing(box: Locator, color: System) {
  const want = await sys(box, color);

  await expect
    .poll(async () => {
      const style = await styleOf(box);

      return [style.outline, style.outlineColor];
    })
    .toEqual(['solid 2px', want]);
}

async function away(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

function wrapperOf(page: Page, node: Locator) {
  return page.locator('.react-flow__node').filter({ has: node });
}

async function openExport(page: Page, theme: ThemeChoice) {
  await openEmptySheet(page);
  await forceColors(page, theme);
  await byTestId(page, 'btn-export').click();
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
}

function chosenSegment(page: Page) {
  return byTestId(page, 'export-scope').locator('[aria-checked=true]');
}

function otherSegment(page: Page) {
  return byTestId(page, 'export-scope').locator('[aria-checked=false]');
}

function circleOf(control: Locator) {
  return control.locator(':scope > span').first();
}

function dotOf(control: Locator) {
  return circleOf(control).locator('span');
}

async function openRow(page: Page, theme: ThemeChoice) {
  await openEmptySheet(page);
  await forceColors(page, theme);
  const wrap = byTestId(page, 'schema-item').and(page.locator('[data-active=true]'));
  const row = wrap.locator('button[aria-current=true]');

  return {
    row,
    name: row.locator('span[title]'),
    icon: row.locator('svg'),
    rename: wrap.getByRole('button', { name: 'Rename' }),
    remove: wrap.getByRole('button', { name: /delete/i }),
  };
}

type Row = Awaited<ReturnType<typeof openRow>>;

async function expectRow(page: Page, row: Row, buttons: Locator[] = [row.rename, row.remove]) {
  await expectFilled(page, row.row, [row.name]);
  const ink = await sys(row.row, 'HighlightText');

  expect((await styleOf(row.icon)).color, 'sheet icon').toBe(ink);
  const shot = await shoot(page);
  const fill = await shot.main(await boxOf(row.row));

  for (const button of buttons) {
    await expect.poll(async () => (await styleOf(button)).color).toBe(ink);
    const style = await styleOf(button);

    expect(style.border, 'button border').toBe(ink);
    expect(style.opacity).toBe('1');
    const under = await shot.main(await boxOf(button));

    expect(near(under, fill), `fill under the button icon: ${under} against ${fill}`).toBe(true);
  }
}

/** Tailwind writes `shadow-none` as transparent layers of zero size. */
function noShadow(css: string) {
  return css.replaceAll('rgba(0, 0, 0, 0) 0px 0px 0px 0px', '').replace(/[,\s]|none/g, '') === '';
}

function textsOf(node: Locator, isNote: boolean): Locator[] {
  if (isNote) {
    return [node.locator(':scope > span').first()];
  }

  return [
    node.getByTestId('canvas-node-name'),
    node.locator(':scope > span').nth(1).locator('span').nth(1),
  ];
}

async function expectNode(page: Page, node: Locator, { isNote }: { isNote: boolean }) {
  await expectFilled(page, node, textsOf(node, isNote));
  const [fill, ink] = [await sys(node, 'Highlight'), await sys(node, 'HighlightText')];
  const style = await styleOf(node);

  expect(style.border, 'node border').toBe(fill);
  expect(noShadow(style.shadow), `there is no theme colour rim: ${style.shadow}`).toBe(true);

  if (isNote) {
    return;
  }

  const tile = node.locator(':scope > span').first();

  expect((await styleOf(tile)).color, 'type icon').toBe(ink);
  expect((await styleOf(tile)).background, 'the type tile has no background of its own').toBe(
    'rgba(0, 0, 0, 0)',
  );
  expect((await styleOf(tile.locator('svg'))).color).toBe(ink);
}

async function openNode(page: Page, theme: ThemeChoice, type: 'service' | 'external' | 'note') {
  await openEmptySheet(page);
  const node = await place(page, { type, name: 'Alpha', x: 400, y: 250 });

  await forceColors(page, theme);
  await selectNode(page, node);
  await away(page);

  return node;
}

interface HeldTarget {
  isCard: boolean;
  isChecked: boolean;
}

interface LinkEnds {
  source: Locator;
  goal: Locator;
}

function heldTarget(page: Page, { isCard, isChecked }: HeldTarget): Locator {
  if (isCard) {
    return byTestId(page, 'export-dialog')
      .locator(`[role=radio][aria-checked=${isChecked}][data-testid^=export-format]`)
      .first();
  }

  if (isChecked) {
    return chosenSegment(page);
  }

  return otherSegment(page);
}

async function expectGrayCard(target: Locator, gray: string): Promise<void> {
  await expect.poll(async () => (await styleOf(target)).opacity).toBe('1');
  const style = await styleOf(target);

  expect([style.border, style.borderWidth]).toEqual([gray, '2px']);
  expect((await styleOf(circleOf(target))).border).toBe(gray);
  expect((await styleOf(dotOf(target))).background).toBe(gray);
}

async function expectDimmedCard(
  target: Locator,
  { before, fill }: { before: Awaited<ReturnType<typeof styleOf>>; fill: string },
): Promise<void> {
  await expect(dotOf(target)).toHaveCount(0);
  await expect.poll(async () => (await styleOf(target)).opacity).toBe('0.5');
  const style = await styleOf(target);

  expect([style.borderWidth, style.outline]).toEqual([before.borderWidth, 'none']);
  expect(style.border).not.toBe(fill);
}

async function expectGrayOutlinedSegment(
  page: Page,
  target: Locator,
  { gray, fill }: { gray: string; fill: string },
): Promise<void> {
  await expect.poll(async () => (await styleOf(target)).opacity).toBe('1');
  const style = await styleOf(target);

  expect([style.outline, style.outlineColor]).toEqual(['solid 1px', gray]);
  expect(style.outlineOffset).toBe('-1px');
  expect(style.background).not.toBe(fill);
  const box = await boxOf(target);
  const shot = await shoot(page);

  expect(near(await shot.main(box), rgbOf(await sys(target, 'Canvas'))), 'there is no fill').toBe(
    true,
  );
  const edge: RgbColor[] = [];

  for (const offset of [0, 0.5, 1]) {
    edge.push(await shot.at(box.x + box.width / 2, box.y + offset));
  }

  expect(
    edge.some((color) => near(color, rgbOf(gray))),
    `border along the side: ${edge.join(' / ')} against ${gray}`,
  ).toBe(true);
}

async function expectDimmedSegment(target: Locator): Promise<void> {
  await expect.poll(async () => (await styleOf(target)).opacity).toBe('0.5');
  expect((await styleOf(target)).outline).toBe('none');
}

async function placeLinkNodes(page: Page) {
  await openEmptySheet(page);
  const picked = await place(page, { type: 'client', name: 'Picked', x: 150, y: 100 });
  const focused = await place(page, { type: 'cache', name: 'Focused', x: 550, y: 100 });
  const goal = await place(page, { type: 'service', name: 'Goal', x: 350, y: 280 });
  const source = await place(page, { type: 'database', name: 'Source', x: 150, y: 450 });

  return { picked, focused, goal, source };
}

// Pressing a connection point takes the focus off the node, so the focus frame is checked before this step.
async function startLinkDrag(page: Page, { source, goal }: LinkEnds): Promise<ScreenRect> {
  await source.hover();
  const sourceBox = await boxOf(source.locator('.react-flow__handle-right'));
  const goalBox = await boxOf(goal);

  expect(goalBox.width, 'zoom 100 %').toBe(
    await goal.evaluate((element) => (element as HTMLElement).offsetWidth),
  );
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
  await page.mouse.down();
  // The pointer is over the node, away from its name
  await page.mouse.move(goalBox.x + goalBox.width - 24, goalBox.y + goalBox.height - 10, {
    steps: 10,
  });

  return goalBox;
}

async function expectTargetFrame(goal: Locator, fill: string): Promise<void> {
  await expect.poll(async () => (await styleOf(goal, '::before')).borderWidth).toBe('4px');
  expect((await styleOf(goal, '::before')).border).toBe(fill);

  for (const locator of await goal.locator('.react-flow__handle').all()) {
    await expect.poll(async () => (await styleOf(locator)).opacity).toBe('1');
  }
}

// The frame is painted with `Highlight` over the window colour.
function paintOver(fill: string, windowColor: RgbColor): RgbColor {
  const alpha = Number(fill.match(/\d+(\.\d+)?/g)![3] ?? 1);

  return rgbOf(fill).map((channel, i) =>
    Math.round(channel * alpha + windowColor[i]! * (1 - alpha)),
  ) as RgbColor;
}

async function expectInnerFrame(
  shot: Shot,
  goalBox: ScreenRect,
  { windowColor, lit }: { windowColor: RgbColor; lit: RgbColor },
): Promise<void> {
  // A quarter of a side, away from the connection point
  const x = goalBox.x + goalBox.width / 4;
  const y = goalBox.y + goalBox.height / 4;

  for (const [side, fromX, fromY, dx, dy] of [
    ['on top', x, goalBox.y, 0, 1],
    ['at the bottom', x, goalBox.y + goalBox.height - 0.5, 0, -1],
    ['on the left', goalBox.x, y, 1, 0],
    ['on the right', goalBox.x + goalBox.width - 0.5, y, -1, 0],
  ] as const) {
    for (const offset of [1, 2.5]) {
      expect(
        near(await shot.at(fromX + dx * offset, fromY + dy * offset), lit),
        `${side}: expected the frame ${offset} px inwards to be ${lit}, got ${await shot.at(fromX + dx * offset, fromY + dy * offset)}; node ${JSON.stringify(goalBox)}`,
      ).toBe(true);
    }

    expect(
      near(await shot.at(fromX + dx * 6, fromY + dy * 6), windowColor),
      `${side}: beyond 4 px is the window`,
    ).toBe(true);
    expect(
      near(await shot.at(fromX - dx * 2, fromY - dy * 2), lit),
      `${side}: there is no frame outside`,
    ).toBe(false);
  }
}

async function expectHandleRings(
  shot: Shot,
  goal: Locator,
  { windowColor, lineColor }: { windowColor: RgbColor; lineColor: RgbColor },
): Promise<void> {
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const box = await boxOf(goal.locator(`.react-flow__handle-${side}`));
    const [centerX, centerY] = [box.x + box.width / 2, box.y + box.height / 2];

    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      expect(
        near(await shot.at(centerX + dx * 5, centerY + dy * 5), lineColor),
        `${side}: outline ${dx},${dy}`,
      ).toBe(true);
      expect(
        near(await shot.at(centerX + dx * 2, centerY + dy * 2), windowColor),
        `${side}: inside ${dx},${dy}`,
      ).toBe(true);
    }
  }
}

for (const theme of THEMES) {
  test.describe(`high contrast, ${theme} palette`, () => {
    for (const state of ['without mouse or focus', 'under the mouse', 'focused'] as const) {
      test(`a segment of the toggle, ${state}: filled, the name is readable`, async ({ page }) => {
        await openExport(page, theme);
        const segment = chosenSegment(page);

        await away(page);

        if (state === 'under the mouse') {
          await segment.hover();
        }

        if (state === 'focused') {
          await tabTo(page, segment);
        }

        await expectFilled(page, segment, [segment]);

        if (state === 'focused') {
          await expectRing(segment, 'Highlight');
        }
      });

      test(`the open schema row, ${state}: name, icon and both buttons on the fill`, async ({
        page,
      }) => {
        const row = await openRow(page, theme);

        await away(page);

        if (state === 'under the mouse') {
          await row.name.hover();
        }

        if (state === 'focused') {
          await tabTo(page, row.row);
        }

        await expectRow(page, row);

        if (state === 'focused') {
          await expectRing(row.row, 'Highlight');
        }
      });

      test(`a plain node, ${state}: name, key and type icon on the fill`, async ({ page }) => {
        const node = await openNode(page, theme, 'service');

        if (state === 'under the mouse') {
          await node.hover();
        }

        if (state === 'focused') {
          await tabTo(page, wrapperOf(page, node));
        }

        await expectNode(page, node, { isNote: false });

        if (state === 'focused') {
          await expectRing(node, 'Highlight');
        }
      });
    }

    test('the open schema row, mouse on the delete button: the button icon and border', async ({
      page,
    }) => {
      const row = await openRow(page, theme);

      await row.remove.hover();
      expect(await row.remove.evaluate((element) => element.matches(':hover'))).toBe(true);
      await expectRow(page, row);
    });

    test('the open schema row, the rename button focused: a 2 px focus ring', async ({ page }) => {
      const row = await openRow(page, theme);

      await away(page);
      await tabTo(page, row.rename);
      await expectRow(page, row);
      await expectRing(row.rename, 'HighlightText');
    });

    test('an external node: filled, the sheet shows in the gaps of the dashed border', async ({
      page,
    }) => {
      const node = await openNode(page, theme, 'external');

      await expectNode(page, node, { isNote: false });
      expect(await node.evaluate((element) => getComputedStyle(element).borderTopStyle)).toBe(
        'dashed',
      );
      const box = await boxOf(node);
      const shot = await shoot(page);
      const fill = await shot.main(box);
      const window = rgbOf(await sys(node, 'Canvas'));
      const seen: RgbColor[] = [];

      for (let x = box.x + 16; x < box.x + box.width - 16; x += 1) {
        seen.push(await shot.at(x, box.y + 0.25));
      }

      expect(
        seen.some((color) => near(color, fill)),
        'dashes of the fill colour',
      ).toBe(true);
      expect(
        seen.some((color) => near(color, window)),
        'gaps showing the sheet',
      ).toBe(true);
    });

    test('a note: filled, the text is readable', async ({ page }) => {
      const node = await openNode(page, theme, 'note');

      await expectNode(page, node, { isNote: true });
    });

    for (const state of [
      'without mouse or focus',
      'under the mouse',
      'focused',
      'not selected',
    ] as const) {
      const isChosen = state !== 'not selected';

      test(`a format card, ${state}: ${isChosen ? '2 px border and a Highlight dot' : '1 px border, no dot'}`, async ({
        page,
      }) => {
        await openExport(page, theme);
        const selected = byTestId(page, 'export-dialog').locator(
          '[role=radio][aria-checked=true][data-testid^=export-format]',
        );
        const others = byTestId(page, 'export-dialog').locator(
          '[role=radio][aria-checked=false][data-testid^=export-format]',
        );
        const target = isChosen ? selected : others.first();

        await away(page);

        if (state === 'under the mouse') {
          await target.hover();
        }

        if (state === 'focused') {
          await tabTo(page, target);
        }

        if (isChosen) {
          const fill = await sys(target, 'Highlight');

          await expect.poll(async () => (await styleOf(target)).border).toBe(fill);
          expect((await styleOf(target)).borderWidth).toBe('2px');
          expect((await styleOf(circleOf(target))).border, 'circle').toBe(fill);
          expect((await styleOf(dotOf(target))).background, 'dot').toBe(fill);
          const dotBox = await boxOf(dotOf(target));
          const shot = await shoot(page);

          expect(
            near(await shot.main(dotBox), rgbOf(await sys(target, 'Canvas'))),
            'the dot is drawn',
          ).toBe(false);
          const plain = await styleOf(others.first());
          const own = await styleOf(target);

          expect([own.background, own.color]).toEqual([plain.background, plain.color]);
        } else {
          expect((await styleOf(target)).borderWidth).toBe('1px');
          expect((await styleOf(target)).border).not.toBe(await sys(target, 'Highlight'));
          await expect(dotOf(target)).toHaveCount(0);
        }

        if (state === 'focused') {
          await expectRing(target, 'Highlight');
          expect((await styleOf(target)).outlineOffset).toBe('1px');
        }
      });
    }

    for (const what of [
      'selected card',
      'unselected card',
      'selected segment',
      'unselected segment',
    ]) {
      test(`a write is held, ${what}: as agreed for forced colors`, async ({ page }) => {
        await openExport(page, theme);
        const isChecked = what.startsWith('selected');
        const isCard = what.endsWith('card');
        const target = heldTarget(page, { isCard, isChecked });

        await away(page);
        const before = await styleOf(target);

        await page.evaluate(() => window.__SSD_TEST__!.setDelay(60_000));
        await byTestId(page, 'export-run').click();
        await page.mouse.move(0, 0);
        await expect(target).toBeDisabled();
        const gray = await sys(target, 'GrayText');
        const fill = await sys(target, 'Highlight');

        if (isCard && isChecked) {
          await expectGrayCard(target, gray);
        } else if (isCard) {
          await expectDimmedCard(target, { before, fill });
        } else if (isChecked) {
          await expectGrayOutlinedSegment(page, target, { gray, fill });
        } else {
          await expectDimmedSegment(target);
        }
      });
    }

    for (const action of [
      'just opened',
      'after the down arrow',
      'with the mouse over the last item',
    ]) {
      test(`an open list, ${action}: one item is filled, the check mark is on the current one`, async ({
        page,
      }) => {
        const node = await openNode(page, theme, 'service');

        await selectNode(page, node);
        await byTestId(page, 'inspector-type').focus();
        await page.keyboard.press('Enter');
        const options = page.getByRole('option');
        const current = options.filter({ hasText: /^Service$/ });

        await expect(current).toHaveAttribute('data-highlighted', '');
        let lit = current;

        if (action === 'after the down arrow') {
          await page.keyboard.press('ArrowDown');
          const names = await options.allTextContents();

          lit = options.nth(names.indexOf('Service') + 1);
        }

        if (action === 'with the mouse over the last item') {
          lit = options.last();
          await lit.hover();
        }

        await expect(lit).toHaveAttribute('data-highlighted', '');
        await expectFilled(page, lit, [lit.locator('span').first()]);
        const fill = await sys(lit, 'Highlight');
        const backgrounds = await options.evaluateAll((elements) =>
          elements.map((element) => getComputedStyle(element).backgroundColor),
        );

        expect(backgrounds.filter((background) => background === fill)).toHaveLength(1);
        await expect(page.locator('[role=option] svg')).toHaveCount(1);
        const mark = (await styleOf(current.locator('svg'))).color;

        if (action === 'just opened') {
          expect(mark).toBe(await sys(lit, 'HighlightText'));
        } else {
          expect(mark, 'list text colour').toBe((await styleOf(current)).color);
        }
      });
    }

    test('edge target: a 4 px frame inside the bounds, the dots on top; after release there is no frame', async ({
      page,
    }) => {
      const { picked, focused, goal, source } = await placeLinkNodes(page);

      await forceColors(page, theme);
      await selectNode(page, picked);
      await tabTo(page, wrapperOf(page, focused));
      await expectRing(focused, 'Highlight');
      expect((await styleOf(focused)).outlineOffset).toBe('2px');
      const goalBox = await startLinkDrag(page, { source, goal });

      await expect(goal).toHaveAttribute('data-connect-target', 'true');
      const fill = await sys(goal, 'Highlight');

      await expectTargetFrame(goal, fill);
      const windowColor = rgbOf(await sys(goal, 'Canvas'));
      const lineColor = rgbOf(await sys(goal, 'CanvasText'));
      const shot = await shoot(page);
      const lit = paintOver(fill, windowColor);

      await expectInnerFrame(shot, goalBox, { windowColor, lit });
      const name = await shot.main(await textBox(goal.getByTestId('canvas-node-name')));

      expect(near(name, windowColor), 'window colour under the text').toBe(true);
      await expectHandleRings(shot, goal, { windowColor, lineColor });
      await expectFilled(page, picked, [picked.getByTestId('canvas-node-name')]);
      const empty = { x: goalBox.x + 400, y: goalBox.y + 200 };

      await page.mouse.move(empty.x, empty.y, { steps: 8 });
      await page.mouse.up();
      await expect(page.locator('[data-connect-target=true]')).toHaveCount(0);
      const frames = await page
        .getByTestId('canvas-node')
        .evaluateAll((elements) =>
          elements.map((element) => getComputedStyle(element, '::before').content),
        );

      expect(frames).toEqual(['none', 'none', 'none', 'none']);
    });

    for (const app of THEMES) {
      test(`app theme ${app}: Highlight focus, window colour dots with a text colour stroke`, async ({
        page,
      }) => {
        await openEmptySheet(page);
        await byTestId(page, 'btn-settings').click();
        await byTestId(page, 'settings-theme')
          .getByRole('radio', { name: app === 'dark' ? 'Dark' : 'Light' })
          .click();
        await byTestId(page, 'settings-done').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', app);
        const picked = await place(page, { type: 'service', name: 'Picked', x: 200, y: 200 });
        const hovered = await place(page, { type: 'cache', name: 'Hovered', x: 550, y: 200 });

        await forceColors(page, theme);
        await selectNode(page, picked);
        await tabTo(page, wrapperOf(page, picked));
        await hovered.hover();
        await expectRing(picked, 'Highlight');

        for (const node of [picked, hovered]) {
          const [window, line] = [await sys(node, 'Canvas'), await sys(node, 'CanvasText')];
          const points = node.locator('.react-flow__handle');

          await expect(points).toHaveCount(4);

          for (const locator of await points.all()) {
            await expect
              .poll(async () => {
                const style = await styleOf(locator);

                return [style.background, style.border, style.opacity];
              })
              .toEqual([window, line, '1']);
          }
        }
      });
    }
  });
}

function rects(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((elements) =>
    elements.map((element) => {
      const of = (rect: DOMRect) =>
        [rect.x, rect.y, rect.width, rect.height].map((value) => Math.round(value * 100) / 100);
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const texts: number[][] = [];

      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const range = document.createRange();

        range.selectNodeContents(node);
        texts.push(of(range.getBoundingClientRect()));
      }

      return { box: of(element.getBoundingClientRect()), texts };
    }),
  );
}

async function expectSamePlaces(page: Page, selector: string, atLeast: number) {
  await page.emulateMedia({ forcedColors: 'none' });
  const before = await rects(page, selector);

  expect(before.length).toBeGreaterThanOrEqual(atLeast);
  await page.emulateMedia({ forcedColors: 'active' });
  expect(await rects(page, selector)).toEqual(before);
  await page.emulateMedia({ forcedColors: 'none' });
  expect(await rects(page, selector)).toEqual(before);
}

test('gallery: the rectangles are equal in the mode and outside it', async ({ page }) => {
  await openGallery(page, 'dark');
  await expect(item(page, 'RadioCard / normal')).toBeVisible();
  await expectSamePlaces(
    page,
    ['SegmentedControl', 'RadioCard', 'ListItem']
      .map((component) => `[data-gallery-item^="${component} / "] button`)
      .join(', '),
    20,
  );
});

test('export dialog: the rectangles are equal in the mode and outside it', async ({ page }) => {
  await openEmptySheet(page);
  await byTestId(page, 'btn-export').click();
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  await away(page);
  await expectSamePlaces(
    page,
    '[data-testid=export-dialog] [role=radio], [data-testid=export-folder]',
    6,
  );
});

test('a sheet with the schema list, a node selected and an edge being drawn: the rectangles are equal', async ({
  page,
}) => {
  await openEmptySheet(page);
  const picked = await place(page, { type: 'client', name: 'Picked', x: 150, y: 100 });
  const goal = await place(page, { type: 'service', name: 'Goal', x: 450, y: 280 });
  const source = await place(page, { type: 'note', name: 'Memo', x: 150, y: 450 });
  const from = await place(page, { type: 'database', name: 'Source', x: 150, y: 300 });

  await selectNode(page, picked);
  await from.hover();
  const sourceBox = await boxOf(from.locator('.react-flow__handle-right'));
  const goalBox = await boxOf(goal);

  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(goalBox.x + goalBox.width / 2, goalBox.y + goalBox.height / 2, {
    steps: 10,
  });
  await expect(goal).toHaveAttribute('data-connect-target', 'true');
  await expect(source).toBeVisible();
  await expectSamePlaces(
    page,
    '[data-testid=canvas-node], [data-testid=canvas-node] .react-flow__handle, [data-testid=schema-item] button',
    4 + 12 + 3, // A note has no connection points
  );
});

test('the open type list: the rectangles are equal', async ({ page }) => {
  await openEmptySheet(page);
  const node = await place(page, { type: 'service', name: 'Alpha', x: 400, y: 250 });

  await selectNode(page, node);
  await byTestId(page, 'inspector-type').click();
  await expect(page.getByRole('option').first()).toBeVisible();
  await expectSamePlaces(page, '[role=option], [role=listbox]', 4);
});
