/// <reference lib="dom" />
// The switch in forced colours: expected colours come from a specimen of the same system colour, drawing is read from
// screenshot pixels. See docs/code/testing.md, "tests/e2e/design-system".
import { expect, test, type Locator, type Page } from '@playwright/test';
import { CONTROLS, openPlace, type Place } from './input-frame-support';
import { THEMES, captionOf, item, forceColors, openGallery, tabTo } from './support';

// Four screenshot pixels per px: a 1 px line does not blend into the smoothed edge.
const SCALE = 4;

test.use({ locale: 'en-US', deviceScaleFactor: SCALE });

const SYSTEM = ['ButtonText', 'Canvas', 'Highlight', 'HighlightText', 'GrayText'] as const;

type System = (typeof SYSTEM)[number];

interface Paint {
  frame: System;
  track: System;
  thumb: System;
}

const ON: Paint = { frame: 'Highlight', track: 'Highlight', thumb: 'HighlightText' };
const OFF: Paint = { frame: 'ButtonText', track: 'Canvas', thumb: 'ButtonText' };
const DISABLED: Paint = { frame: 'GrayText', track: 'Canvas', thumb: 'GrayText' };

const SIZES = [
  { size: 'regular', infix: '', width: 36, height: 20, on: 18 },
  { size: 'small', infix: 'small / ', width: 30, height: 16, on: 16 },
] as const;

type Size = (typeof SIZES)[number];

interface SwitchCase {
  isChecked: boolean;
  state: 'normal' | 'disabled';
}

function labelOf(size: Size, { isChecked, state }: SwitchCase) {
  return `Switch / ${isChecked ? 'включён' : 'выключен'} / ${size.infix}${state}`;
}

function switchIn(page: Page, label: string) {
  return item(page, label).getByRole('switch');
}

async function specimens(page: Page): Promise<Record<System, string>> {
  const got = await page.evaluate((names) => {
    const box = document.createElement('div');

    box.style.cssText = 'position:fixed;left:0;top:0;forced-color-adjust:none';
    document.body.append(box);
    const entries = names.map((name) => {
      const one = document.createElement('i');

      one.style.backgroundColor = name;
      box.append(one);

      return [name, getComputedStyle(one).backgroundColor] as const;
    });

    box.remove();

    return Object.fromEntries(entries);
  }, SYSTEM);

  // Specimens that look alike would make every equality below empty.
  expect(new Set([got['Canvas'], got['ButtonText'], got['Highlight'], got['GrayText']]).size).toBe(
    4,
  );
  expect(got['HighlightText']).not.toBe(got['Highlight']);

  return got as Record<System, string>;
}

function paintOf(autosaveSwitch: Locator) {
  return autosaveSwitch.evaluate((node) => {
    const own = getComputedStyle(node);
    const frame = getComputedStyle(node, '::before');

    return {
      frame: `${frame.outlineStyle} ${frame.outlineWidth} ${frame.outlineColor}`,
      track: own.backgroundColor,
      thumb: getComputedStyle(node.firstElementChild!).backgroundColor,
      opacity: own.opacity,
    };
  });
}

function geometryOf(autosaveSwitch: Locator) {
  return autosaveSwitch.evaluate((node) => {
    const round = (value: number) => Math.round(value * 100) / 100;
    const track = node.getBoundingClientRect();
    const thumb = node.firstElementChild!.getBoundingClientRect();

    return {
      track: [round(track.width), round(track.height)],
      thumb: [
        round(thumb.x - track.x),
        round(thumb.y - track.y),
        round(thumb.width),
        round(thumb.height),
      ],
    };
  });
}

type Point = [x: number, y: number];

/** The browser snaps rectangles to whole px, so a fractional corner (266.72 in the gallery) is rounded the same way. */
async function pixels(
  page: Page,
  autosaveSwitch: Locator,
  points: readonly Point[],
): Promise<string[]> {
  const box = (await autosaveSwitch.boundingBox())!;
  const shot = await page.screenshot({ animations: 'disabled' });

  return page.evaluate(
    async ([png, at]) => {
      const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = document.createElement('canvas');

      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;

      context.drawImage(image, 0, 0);

      return at.map(([x, y]) =>
        [...context.getImageData(Math.floor(x), Math.floor(y), 1, 1).data].slice(0, 3).join(','),
      );
    },
    [
      shot.toString('base64'),
      points.map(([x, y]): Point => [
        (Math.round(box.x) + x) * SCALE,
        (Math.round(box.y) + y) * SCALE,
      ]),
    ] as const,
  );
}

interface ExpectedPaint {
  size: Size;
  isChecked: boolean;
  want: Paint;
}

async function expectPaint(
  page: Page,
  autosaveSwitch: Locator,
  { size, isChecked, want }: ExpectedPaint,
) {
  const color = await specimens(page);

  await expect
    .poll(() => paintOf(autosaveSwitch))
    .toEqual({
      frame: `solid 1px ${color[want.frame]}`,
      track: color[want.track],
      thumb: color[want.thumb],
      opacity: '1',
    });
  await expect
    .poll(() => geometryOf(autosaveSwitch))
    .toEqual({
      track: [size.width, size.height],
      thumb: [isChecked ? size.on : 2, 2, size.height - 4, size.height - 4],
    });

  const [x, y] = [size.width / 2, size.height / 2];
  const thumbX = (isChecked ? size.on : 2) + (size.height - 4) / 2;
  // The settings window sits at a fraction of a px, so the frame is searched from -0.5 to 1.5 px across the edge.
  const across = Array.from({ length: 2 * SCALE }, (_, i) => (i + 0.5) / SCALE - 0.5);
  const [page0, thumb, track, ...dots] = await pixels(page, autosaveSwitch, [
    [x, -0.75],
    [thumbX, y],
    [size.width - thumbX, y],
    ...across.map((offset): Point => [x, offset]),
    ...across.map((offset): Point => [size.width - offset, y]),
    ...across.map((offset): Point => [x, size.height - offset]),
    ...across.map((offset): Point => [offset, y]),
  ]);
  const frames = ['on top', 'on the right', 'at the bottom', 'on the left'].map((side, i) => {
    const line = dots.slice(i * across.length, (i + 1) * across.length);
    // Two equal pixels in a row are a solid colour; a single smoothed pixel does not count
    const solid = line.find((dot, index) => dot !== page0 && dot === line[index + 1]);

    expect(solid, `the border is visible against the window background: ${side}`).toBeDefined();

    return solid;
  });

  expect(new Set(frames).size, 'the border is one colour on every side').toBe(1);
  expect(thumb, 'the thumb is visible on the track').not.toBe(track);

  if (want.track === 'Canvas') {
    expect(track, 'there is no fill').toBe(page0);
  } else {
    expect(track, 'the track is filled').not.toBe(page0);
  }
}

function outlineOf(autosaveSwitch: Locator) {
  return autosaveSwitch.evaluate((node) => {
    const style = getComputedStyle(node);

    return style.outlineStyle === 'none' ? 'none' : `${style.outlineStyle} ${style.outlineWidth}`;
  });
}

const SWITCH_STATES = [
  { title: 'on', isChecked: true, state: 'normal', want: ON },
  { title: 'off', isChecked: false, state: 'normal', want: OFF },
  { title: 'on and disabled', isChecked: true, state: 'disabled', want: DISABLED },
  { title: 'off and disabled', isChecked: false, state: 'disabled', want: DISABLED },
] as const;

for (const theme of THEMES) {
  test.describe(`high contrast, ${theme} scheme`, () => {
    test.beforeEach(async ({ page }) => {
      await openGallery(page, theme);
      await forceColors(page, theme);
    });

    for (const size of SIZES) {
      for (const { title, isChecked, state, want } of SWITCH_STATES) {
        test(`${size.size}, ${title}: frame ${want.frame}, track ${want.track}, thumb ${want.thumb}`, async ({
          page,
        }) => {
          const autosaveSwitch = switchIn(page, labelOf(size, { isChecked, state }));

          await expect(autosaveSwitch).toHaveAttribute('aria-checked', String(isChecked));
          await autosaveSwitch.scrollIntoViewIfNeeded();
          await expectPaint(page, autosaveSwitch, { size, isChecked, want });
          expect(await outlineOf(autosaveSwitch)).toBe('none');

          if (state === 'normal') {
            return;
          }

          await autosaveSwitch.hover({ force: true });
          expect(await autosaveSwitch.evaluate((element) => element.matches(':hover'))).toBe(true);
          await expectPaint(page, autosaveSwitch, { size, isChecked, want });
        });
      }

      for (const isChecked of [true, false]) {
        const name = isChecked ? 'switched on' : 'switched off';
        const want = isChecked ? ON : OFF;

        test(`${size.size}, ${name} under the mouse: same colours, no focus outline`, async ({
          page,
        }) => {
          const autosaveSwitch = switchIn(page, labelOf(size, { isChecked, state: 'normal' }));

          await autosaveSwitch.hover();
          expect(await autosaveSwitch.evaluate((element) => element.matches(':hover'))).toBe(true);
          await expectPaint(page, autosaveSwitch, { size, isChecked, want });
          expect(await outlineOf(autosaveSwitch)).toBe('none');
        });

        test(`${size.size}, ${name} focused by Tab: same colours, a 2 px outline outside the border`, async ({
          page,
        }) => {
          const label = labelOf(size, { isChecked, state: 'normal' });
          const autosaveSwitch = switchIn(page, label);

          await tabTo(page, autosaveSwitch, { from: captionOf(page, label), limit: 3 });
          expect(await outlineOf(autosaveSwitch)).toBe('solid 2px');
          // A 1 px gap stays between the frame and the focus outline: point -0.75 in expectPaint is the window behind
          await expectPaint(page, autosaveSwitch, { size, isChecked, want });
          const [gap, ring, out] = await pixels(page, autosaveSwitch, [
            [size.width / 2, -0.75],
            [size.width / 2, -2],
            [size.width / 2, -3.6],
          ]);

          expect(ring, 'the outline is visible').not.toBe(gap);
          expect(out, 'the outline ends at 3 px').toBe(gap);
          await autosaveSwitch.hover();
          await expectPaint(page, autosaveSwitch, { size, isChecked, want });
        });
      }
    }
  });
}

for (const size of SIZES) {
  test(`${size.size}: the mode turned on in an open page keeps the size, the thumb place and the hit area`, async ({
    page,
  }) => {
    await openGallery(page, 'dark');
    const autosaveSwitch = switchIn(page, labelOf(size, { isChecked: false, state: 'normal' }));

    await autosaveSwitch.scrollIntoViewIfNeeded();
    const knob = size.height - 4;
    const at = (x: number) => ({ track: [size.width, size.height], thumb: [x, 2, knob, knob] });
    const place = () => autosaveSwitch.boundingBox();

    await expect.poll(() => geometryOf(autosaveSwitch)).toEqual(at(2));
    const before = await place();

    await forceColors(page, 'dark');
    await expectPaint(page, autosaveSwitch, { size, isChecked: false, want: OFF });
    expect(await place()).toEqual(before);

    const state = () => autosaveSwitch.getAttribute('aria-checked');
    const grow = size.size === 'small' ? 4 : 0;

    for (const [dy, isHit] of [
      [size.height / 2, true],
      [-3.5, grow > 0],
      [size.height + 3.5, grow > 0],
      [-5.5, false],
      [size.height + 5.5, false],
    ] as const) {
      const was = await state();

      await page.mouse.click(before!.x + size.width / 2, before!.y + dy);

      if (isHit) {
        await expect.poll(state, { message: `click at ${dy} px` }).not.toBe(was);
      } else {
        expect(await state(), `click at ${dy} px`).toBe(was);
      }
    }

    const checkedAfterClicks = await state();

    if (checkedAfterClicks === 'false') {
      await autosaveSwitch.click();
    }

    await expectPaint(page, autosaveSwitch, { size, isChecked: true, want: ON });
    await page.emulateMedia({ forcedColors: 'none' });
    await expect.poll(() => geometryOf(autosaveSwitch)).toEqual(at(size.on));
    expect(await place()).toEqual(before);
  });
}

// The ancestors differ from the gallery ones, and the frame must still stay on the switch.
const PLACES: { title: string; place: Place; at: (page: Page) => Locator; size: Size }[] = [
  { title: 'status bar', place: 'sheet', at: CONTROLS.autosave.at, size: SIZES[1] },
  {
    title: 'settings',
    place: 'settings',
    at: (page) => page.getByTestId('settings-autosave'),
    size: SIZES[0],
  },
  { title: '"Req." in contract editing', place: 'edit', at: CONTROLS.required.at, size: SIZES[1] },
];

for (const { title, place, at, size } of PLACES) {
  test(`in the app, a 960 x 600 window, ${title}: both positions are visible, under the mouse too`, async ({
    page,
  }) => {
    await openPlace(page, place, 'dark');
    await page.setViewportSize({ width: 960, height: 600 });
    await forceColors(page, 'dark');
    const autosaveSwitch = at(page);

    for (let i = 0; i < 2; i++) {
      await autosaveSwitch.scrollIntoViewIfNeeded();
      const isChecked = (await autosaveSwitch.getAttribute('aria-checked')) === 'true';
      const want = isChecked ? ON : OFF;

      await page.mouse.move(0, 0);
      await expectPaint(page, autosaveSwitch, { size, isChecked, want });
      await autosaveSwitch.hover();
      await expectPaint(page, autosaveSwitch, { size, isChecked, want });
      await autosaveSwitch.click();
      await expect(autosaveSwitch).toHaveAttribute('aria-checked', String(!isChecked));
    }
  });
}
