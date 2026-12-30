/// <reference lib="dom" />
// A node is written once; the schema that disappears from disk during a gesture, and "Undo" right after "+".
import { expect, test, type Page } from '@playwright/test';
import { anyDialog, diagramNameField } from '@tests/e2e/shared/locators';
import {
  expectState,
  reloadAndReopen,
  schemaItem,
  byTestId,
  catchStorageMaps,
} from '@tests/e2e/save/support';
import {
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
  pause,
  centre,
  openName,
  typesOn,
  disk,
  typesIn,
  start,
  plus,
  shiftAlpha,
  placeOf,
  drop,
  ended,
  nodesOfSheet,
  under,
  watchPress,
} from '@tests/e2e/save/gesture-support';

test.use({ locale: 'en-US' });

test.describe('a node is written once and to one file', () => {
  for (const isEdited of [false, true]) {
    test(isEdited ? 'Alpha moved right before "+"' : 'X is saved', async ({ page }) => {
      await start(page);
      const textX = (await disk(page)).texts[DIAGRAM_ONE];
      const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

      if (isEdited) {
        await shiftAlpha(page);
        await pause(page, 500);
        expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).toEqual(was);
      }

      await plus(page);
      await drop(page, 'queue');
      await ended(page, DIAGRAM_THREE);
      await nodesOfSheet(page, ['queue']);
      await expectState(page, 'saved');

      if (isEdited) {
        expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
      } else {
        expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(textX);
      }

      await reloadAndReopen(page, DIAGRAM_THREE);
      await expect.poll(() => typesOn(page)).toEqual(['queue']);
      await ended(page, DIAGRAM_THREE);
      await schemaItem(page, DIAGRAM_ONE).click();
      await expect.poll(() => typesOn(page)).toEqual(['client', 'database']);
    });
  }
});

test.describe('the schema disappears from disk during a gesture', () => {
  const BAR = 'will be gone if you leave without saving';
  /** Another program removes the diagram: its entry in project.json and its file. */
  const takeOut = (page: Page, name: string) =>
    page.evaluate(async (gone) => {
      const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
        nodes: { path: string; data?: string }[];
      };
      const at = snap.nodes.find((node) => node.path.endsWith('/project.json'))!;
      const manifest = JSON.parse(atob(at.data!)) as { schemas: { name: string; file: string }[] };
      const { file } = manifest.schemas.find((schema) => schema.name === gone)!;

      manifest.schemas = manifest.schemas.filter((schema) => schema.name !== gone);
      await window.__SSD_TEST__!.putFile(at.path, JSON.stringify(manifest));
      const path = at.path.replace(/project\.json$/, file);
      let deleted = 0;

      const maps = window.__MAPS__;

      if (maps === undefined) {
        throw new Error('catchStorageMaps was not called before the page loaded');
      }

      for (const map of maps) {
        if (map.delete(path)) {
          deleted += 1;
        }
      }

      if (deleted === 0) {
        throw new Error('there was no file');
      }
    }, name);

  test('X is removed outside, a bar over the sheet: the node is under the pointer though the bar is gone', async ({
    page,
  }) => {
    await catchStorageMaps(page);
    await start(page);
    await takeOut(page, DIAGRAM_ONE);
    // A write is what tells the window about the loss
    await schemaItem(page, DIAGRAM_TWO).getByRole('button', { name: 'Rename' }).click();
    await diagramNameField(page).fill('Payments');
    await page.keyboard.press('Enter');
    await expect(page.getByText(BAR)).toBeVisible();
    const top = (await byTestId(page, 'canvas').boundingBox())!.y;

    await byTestId(page, 'create-schema').click();
    await expect(diagramNameField(page)).toBeFocused();
    const named = await diagramNameField(page).inputValue();
    const at = await drop(page, 'queue');

    await expect.poll(() => openName(page)).toBe(named);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await expect(page.getByText(BAR)).toHaveCount(0);
    expect((await byTestId(page, 'canvas').boundingBox())!.y, 'the sheet moved up').toBeLessThan(
      top,
    );
    await under(page, 'queue', at);
    await expect(anyDialog(page)).toHaveCount(0);
    await expect.poll(() => typesIn(page, named)).toEqual(['queue']);
  });

  test('X with edits is removed outside: the dialog about it comes after creation', async ({
    page,
  }) => {
    await catchStorageMaps(page);
    await start(page);
    await takeOut(page, DIAGRAM_ONE);
    await shiftAlpha(page);
    await plus(page);
    const seen = await watchPress(page, 'queue');
    const at = await drop(page, 'queue', 1500);

    expect(await seen()).toMatchObject({ open: [DIAGRAM_ONE], questions: 0 });
    await expect(page.getByRole('dialog', { name: 'Diagram saved separately' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await expect.poll(() => openName(page)).toBe(DIAGRAM_THREE);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await under(page, 'queue', at);
    await expect
      .poll(async () => [...(await disk(page)).names].sort())
      .toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
    expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
  });

  test('the file and write of Z are erased before the first node write', async ({ page }) => {
    await catchStorageMaps(page);
    await start(page);
    await plus(page);
    const at = await drop(page, 'queue');

    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await takeOut(page, DIAGRAM_THREE);
    await under(page, 'queue', at);
    await expect.poll(() => typesIn(page, DIAGRAM_THREE), { timeout: 10_000 }).toEqual(['queue']);
    expect(await typesOn(page)).toEqual(['queue']);
  });
});

test.describe('"Undo" in the header right after "+"', () => {
  test('Alpha was moved: the step is undone, X is open', async ({ page }) => {
    await start(page);
    const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

    await shiftAlpha(page);
    await expect.poll(() => placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
    await expectState(page, 'saved');
    await plus(page);
    await byTestId(page, 'btn-undo').click();
    await ended(page, DIAGRAM_ONE);
    await expect.poll(() => placeOf(page, DIAGRAM_ONE, 'n_a')).toEqual(was);
    expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
  });

  test('nothing to undo: Z is open', async ({ page }) => {
    await start(page);
    await plus(page);
    const point = await centre(page, byTestId(page, 'btn-undo'));

    await page.mouse.click(point.x, point.y);
    await ended(page, DIAGRAM_THREE);
    expect(await typesOn(page)).toEqual([]);
  });
});
