// Expectations: a contrast of 3:1 by WCAG against the real background, the old line colours (OLD), sizes and places as
// recorded before the change. See docs/code/testing.md, "tests/e2e/design-system".
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import type { RgbColor } from '@tests/e2e/shared/types';
import {
  CONTROLS,
  OLD,
  contrast,
  inputBoxes,
  lookOf,
  openGalleryAt,
  openPlace,
  turnOff,
  type Place,
} from './input-frame-support';
import { THEMES, item } from './support';

test.use({ locale: 'en-US' });

type Name = keyof typeof CONTROLS;
const SWITCHES: readonly Name[] = ['required', 'autosave'];

async function rest(page: Page, name: Name, theme: 'dark' | 'light'): Promise<Locator> {
  const { place, at } = CONTROLS[name];

  await openPlace(page, place, theme);
  const element = at(page);

  await expect(element).toHaveCount(1);
  await expect(element).toBeEnabled();

  if (SWITCHES.includes(name)) {
    await turnOff(page, element);
  }

  return element;
}

test('calculation control: the contrast of known pairs', () => {
  expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
  // #767676 on white is the known borderline value 4.54.
  expect(contrast([0x76, 0x76, 0x76], [255, 255, 255])).toBeCloseTo(4.54, 2);
});

const BORDERED_FIELDS: [title: string, name: Name][] = [
  ['contract editing, single-line field', 'input'],
  ['contract editing, multiline field', 'textarea'],
  ['contract editing, closed list', 'select'],
  ['contract editing, the "Req." switch off', 'required'],
  ['status bar, a switch that is off', 'autosave'],
  ['settings, segmented toggle', 'segmented'],
  ['export, an unselected card', 'card'],
  ['schema list, the rename field', 'rename'],
];
const UNCHANGED_LINES: [title: string, place: Place, at: (page: Page) => Locator][] = [
  ['a plain button', 'export', (page) => byTestId(page, 'export-choose-folder')],
  ['a palette row', 'edge', (page) => byTestId(page, 'palette-item').first()],
  ['the node button in the edge panel', 'edge', (page) => byTestId(page, 'inspector-from')],
  [
    'the fields table',
    'edit',
    (page) => page.getByRole('region', { name: 'Request body', exact: true }),
  ],
  [
    'a response card in edit mode',
    'edit',
    (page) => page.getByRole('group', { name: 'Response 1', exact: true }),
  ],
  [
    'a response card in reading mode',
    'read',
    (page) =>
      page.getByRole('article').getByText('Token issued', { exact: true }).locator('xpath=../..'),
  ],
  ['the settings dialog', 'settings', (page) => page.getByRole('dialog')],
  [
    'the "Content type" label',
    'read',
    (page) => page.getByRole('article').getByText('application/json', { exact: true }),
  ],
];
const HOVERED_FIELDS: [title: string, name: Name][] = [
  ['single-line field', 'input'],
  ['multiline field', 'textarea'],
  ['closed list', 'select'],
  ['a switch that is off', 'required'],
  ['an unselected card', 'card'],
];

test('border colour: the agreed values in each theme', async ({ page }) => {
  for (const [theme, rgb] of [
    ['dark', [0x6e, 0x7a, 0x8e]],
    ['light', [0x7f, 0x8b, 0xa1]],
  ] as const) {
    await openGalleryAt(page, theme);
    const look = await lookOf(item(page, 'Input / normal').getByRole('textbox'));

    expect(look.frame, theme).toEqual(rgb);
  }
});

for (const theme of THEMES) {
  const old = OLD[theme];

  test.describe(`${theme} theme`, () => {
    for (const [title, name] of BORDERED_FIELDS) {
      test(`${title}: the border is at least 3:1`, async ({ page }) => {
        const look = await lookOf(await rest(page, name, theme));

        expect(look.opacity).toBe(1);
        expect(look.frame, 'there is a border').not.toBeNull();
        expect(
          contrast(look.frame!, look.under),
          'against the background under it',
        ).toBeGreaterThanOrEqual(3);

        // Only the background under a switch is counted for it.
        if (!SWITCHES.includes(name)) {
          expect(
            contrast(look.frame!, look.own),
            'against its own background',
          ).toBeGreaterThanOrEqual(3);
        }
      });
    }

    for (const [title, place, at] of UNCHANGED_LINES) {
      test(`${title}: the line is unchanged`, async ({ page }) => {
        await openPlace(page, place, theme);
        await expect(at(page)).toHaveCount(1);
        const look = await lookOf(at(page));

        expect([look.kind, look.frame]).toEqual(['border', old.border]);
      });
    }

    test('the line between the fields table rows is unchanged', async ({ page }) => {
      await openPlace(page, 'edit', theme);
      const row = page
        .getByRole('region', { name: 'Request body', exact: true })
        .locator('tbody tr')
        .first();
      const line = await row.evaluate((element) => {
        const style = getComputedStyle(element);

        return `${style.borderBottomWidth} ${style.borderBottomStyle} ${style.borderBottomColor}`;
      });

      expect(line).toBe(`1px solid rgb(${old.border.join(', ')})`);
    });

    test('the expanded list options: the line is unchanged', async ({ page }) => {
      await openPlace(page, 'settings', theme);
      await byTestId(page, 'settings-language').click();
      const look = await lookOf(page.getByRole('listbox'));

      expect([look.kind, look.frame]).toEqual(['border', old.border]);
    });

    for (const [title, name] of HOVERED_FIELDS) {
      test(`${title}: on hover the border is more visible`, async ({ page }) => {
        const element = await rest(page, name, theme);
        const before = await lookOf(element);

        await element.hover();
        await expect.poll(async () => (await lookOf(element)).frame).toEqual(old.edge);
        const after = await lookOf(element);

        expect(contrast(after.frame!, after.under)).toBeGreaterThan(
          before.frame ? contrast(before.frame, before.under) : 1,
        );
      });
    }

    test('segmented toggle: the border does not react to the mouse', async ({ page }) => {
      const element = await rest(page, 'segmented', theme);
      const before = await lookOf(element);
      const other = element.getByRole('radio', { checked: false }).first();
      const text = (await lookOf(other)).color;

      await other.hover();
      await expect.poll(async () => (await lookOf(other)).color).not.toEqual(text);
      expect((await lookOf(element)).frame).toEqual(before.frame);
    });

    test('a field focused from the keyboard: the outline is unchanged', async ({ page }) => {
      const inputField = await rest(page, 'input', theme);
      const outline = () =>
        inputField.evaluate((element) => {
          const style = getComputedStyle(element);

          return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineOffset} ${style.outlineColor}`;
        });

      expect(await outline()).toMatch(/^none /);
      await byTestId(page, 'contract-editor')
        .getByRole('textbox', { name: 'Path', exact: true })
        .click();
      await page.keyboard.press('Tab');
      await expect(inputField).toBeFocused();
      const expected = `solid 2px 1px rgb(${old.accent.join(', ')})`;

      expect(await outline()).toBe(expected);
      await inputField.hover();
      await expect.poll(async () => (await lookOf(inputField)).frame).toEqual(old.edge);
      expect(await outline()).toBe(expected);
    });

    test('a selected card: the border is unchanged', async ({ page }) => {
      await openPlace(page, 'export', theme);
      const card = page
        .getByRole('dialog')
        .locator('[data-testid^=export-format-]')
        .and(page.getByRole('radio', { checked: true }));

      await expect(card).toHaveCount(1);
      expect((await lookOf(card)).frame).toEqual(old.accent);
      await card.hover();
      await expect.poll(async () => (await lookOf(card)).frame).toEqual(old.accentHover);
    });

    test('a selected segment: the background and text are unchanged', async ({ page }) => {
      await openPlace(page, 'settings', theme);
      const segment = byTestId(page, 'settings-theme').getByRole('radio', { checked: true });
      const onAccent: RgbColor = theme === 'dark' ? [0x0e, 0x16, 0x22] : [255, 255, 255];
      const look = async () => {
        const { own, color } = await lookOf(segment);

        return { own, color };
      };

      expect(await look()).toEqual({ own: old.accent, color: onAccent });
      await segment.hover();
      expect(await segment.evaluate((element) => element.matches(':hover'))).toBe(true);
      expect(await look()).toEqual({ own: old.accent, color: onAccent });
    });

    test('a switch that is on: the track is unchanged, no line along its border', async ({
      page,
    }) => {
      await openPlace(page, 'edit', theme);
      const on = byTestId(page, 'contract-editor').getByRole('switch', { checked: true });

      await expect(on).toHaveCount(1);
      const look = async () => {
        const { own, kind } = await lookOf(on);

        return { own, kind };
      };

      expect(await look()).toEqual({ own: old.accent, kind: 'none' });
      await on.hover();
      await expect.poll(look).toEqual({ own: old.accentHover, kind: 'none' });
    });

    // In the application a field is disabled for a split second while it is written, so the gallery specimen is used.
    test('a disabled field: opacity 0.5, the border does not react to the mouse', async ({
      page,
    }) => {
      await openGalleryAt(page, theme);
      const inputField = item(page, 'Input / disabled').getByRole('textbox');

      await expect(inputField).toBeDisabled();
      const before = await lookOf(inputField);

      expect(before.opacity).toBe(0.5);
      await inputField.hover({ force: true });
      expect(await inputField.evaluate((element) => element.matches(':hover'))).toBe(true);
      expect(await lookOf(inputField)).toEqual(before);
    });
  });
}

const SWITCH_CASES = [
  {
    size: 'regular',
    place: 'settings',
    id: 'settings-autosave',
    width: 36,
    height: 20,
    on: 18,
    grow: 0,
  },
  { size: 'small', place: 'sheet', id: 'autosave-switch', width: 30, height: 16, on: 16, grow: 4 },
] as const;

interface SwitchShape {
  width: number;
  height: number;
}

function geometryOf(autosaveSwitch: Locator) {
  return autosaveSwitch.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const bounds = element.firstElementChild!.getBoundingClientRect();

    return [
      rect.width,
      rect.height,
      bounds.x - rect.x,
      bounds.y - rect.y,
      bounds.width,
      bounds.height,
    ];
  });
}

async function isGeometryNear(autosaveSwitch: Locator, want: number[]): Promise<boolean> {
  const got = await geometryOf(autosaveSwitch);

  return got.length === want.length && got.every((value, i) => Math.abs(value - want[i]!) <= 0.5);
}

async function expectKnobThroughFlips(
  autosaveSwitch: Locator,
  { width, height, on }: SwitchShape & { on: number },
): Promise<void> {
  const state = () => autosaveSwitch.getAttribute('aria-checked');
  const knob = height - 4;

  for (let i = 0; i < 2; i++) {
    const checkedState = await state();
    const x = checkedState === 'true' ? on : 2;

    await expect
      .poll(() => isGeometryNear(autosaveSwitch, [width, height, x, 2, knob, knob]), {
        message: `thumb at ${x} px`,
      })
      .toBe(true);
    const was = await state();

    await autosaveSwitch.click();
    await expect.poll(state).not.toBe(was);
  }
}

async function expectPressArea(
  page: Page,
  autosaveSwitch: Locator,
  { width, height, grow }: SwitchShape & { grow: number },
): Promise<void> {
  const state = () => autosaveSwitch.getAttribute('aria-checked');
  const box = (await autosaveSwitch.boundingBox())!;
  const centerX = box.x + width / 2;

  for (const [dy, isHit] of [
    [-3.5, grow > 0],
    [height + 3.5, grow > 0],
    [-5.5, false],
    [height + 5.5, false],
    [height / 2, true], // Control: a press on the track itself does switch
  ] as const) {
    const was = await state();

    await page.mouse.click(centerX, box.y + dy);

    if (isHit) {
      await expect.poll(state, { message: `press at ${dy} px` }).not.toBe(was);
    } else {
      expect(await state(), `press at ${dy} px`).toBe(was);
    }
  }
}

for (const { size, place, id, width, height, on, grow } of SWITCH_CASES) {
  test(`switch ${size}: track ${width} x ${height}, the thumb in place, hit area ${width} x ${height + 2 * grow}`, async ({
    page,
  }) => {
    await openPlace(page, place, 'dark');
    const autosaveSwitch = byTestId(page, id);

    await expectKnobThroughFlips(autosaveSwitch, { width, height, on });
    await expectPressArea(page, autosaveSwitch, { width, height, grow });
  });
}

// Window of 1440 x 900 on macOS: places depend on the width of letters and differ on other platforms.
const EXPECTED_PLACES: Record<
  'edit' | 'settings dark' | 'settings light' | 'export',
  [string, number, number, number, number][]
> = {
  edit: [
    ['combobox', 257, 373.38, 926, 32],
    ['input', 257, 442.17, 926, 32],
    ['input', 257, 510.97, 926, 32],
    ['textarea', 257, 579.77, 926, 64.56],
    ['textarea', 257, 707.31, 926, 64.56],
    ['textarea', 257, 800.67, 926, 64.56],
    ['input', 257, 932.22, 926, 32],
    ['input', 268, 1204.2, 201.75, 32],
    ['combobox', 489.75, 1204.2, 100, 32],
    ['switch', 609.75, 1212.2, 30, 16],
    ['span', 611.75, 1214.2, 12, 12],
    ['textarea', 673.75, 1204.2, 402.25, 32],
    ['input', 268, 1249.2, 201.75, 32],
    ['combobox', 489.75, 1249.2, 100, 32],
    ['switch', 609.75, 1257.2, 30, 16],
    ['span', 625.75, 1259.2, 12, 12],
    ['textarea', 673.75, 1249.2, 402.25, 32],
    ['textarea', 257, 1349, 926, 82.75],
    ['input', 268, 1541.73, 904, 32],
    ['input', 268, 1602.53, 904, 32],
    ['textarea', 268, 1768.92, 904, 82.75],
    ['switch', 138.8, 878.48, 30, 16],
    ['span', 154.8, 880.48, 12, 12],
  ],
  'settings dark': [
    ['combobox', 613, 339.7, 220, 32],
    ['radiogroup', 613, 391.7, 220, 30],
    ['radio', 616, 394.7, 52.64, 24],
    ['radio', 670.64, 394.7, 52.58, 24],
    ['radio', 725.22, 394.7, 104.78, 24],
    ['switch', 613, 441.7, 36, 20],
    ['span', 631, 443.7, 16, 16],
  ],
  'settings light': [
    ['combobox', 613, 339.7, 220, 32],
    ['radiogroup', 613, 391.7, 220.03, 30],
    ['radio', 616, 394.7, 51.3, 24],
    ['radio', 669.3, 394.7, 53.95, 24],
    ['radio', 725.25, 394.7, 104.78, 24],
    ['switch', 613, 441.7, 36, 20],
    ['span', 631, 443.7, 16, 16],
  ],
  export: [
    ['radiogroup', 437, 278.63, 235.64, 30],
    ['radio', 440, 281.63, 122.63, 24],
    ['radio', 564.63, 281.63, 105.02, 24],
    ['radiogroup', 437, 351.42, 566, 210.95],
    ['radio', 437, 351.42, 566, 64.98],
    ['radio', 437, 424.41, 566, 64.98],
    ['radio', 437, 497.39, 566, 64.98],
  ],
};

for (const theme of THEMES) {
  for (const place of ['edit', 'settings', 'export'] as const) {
    test(`input elements have not moved: ${place}, ${theme} theme`, async ({ page }) => {
      test.skip(
        process.platform !== 'darwin',
        'positions were taken on macOS, letter widths differ between platforms',
      );
      await openPlace(page, place, theme);
      // The selected segment is bold, so in the settings the widths of segments depend on the theme.
      const was = EXPECTED_PLACES[place === 'settings' ? (`settings ${theme}` as const) : place];
      const moved = async () => {
        const got = await inputBoxes(page);

        expect(got.map((measured) => measured.what)).toEqual(was.map(([what]) => what));

        return got.filter((measured, i) => {
          const [, x, y, width, height] = was[i]!;

          return [
            measured.x - x,
            measured.y - y,
            measured.width - width,
            measured.height - height,
          ].some((offset) => Math.abs(offset) > 0.5);
        });
      };

      await expect.poll(moved).toEqual([]);
    });
  }
}
