/// <reference lib="dom" />
// Several acts in a row around the creation of Z: the last one wins, and no extra schema appears.
import { expect, test, type Page } from '@playwright/test';
import { anyDialog, diagramNameField } from '@tests/e2e/shared/locators';
import { failNextWrite, schemaItem, byTestId } from '@tests/e2e/save/support';
import { openName, pause, DIAGRAM_THREE } from '@tests/e2e/save/gesture-support';
import {
  OTHER_DIAGRAM_ONE,
  choose,
  exportWindow,
  focusInDialog,
  hold,
  namesEver,
  onDisk,
  openSecond,
  pencil,
  plusEnter,
  pressPlus,
  release,
  rename,
  settled,
  shownNames,
  trash,
  waitParked,
  watch,
  DIAGRAM_X,
} from '@tests/e2e/save/held-support';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import { expectFieldHeld, DIAGRAM_FOUR, bar } from './creation-steps';

test.use({ locale: 'en-US' });
holdDiskWithoutErrors();

test('a second "+": the field opens when the first is created, "Третья" is created once', async ({
  page,
}) => {
  await openSecond(page);
  await hold(page);
  await plusEnter(page);
  await waitParked(page);
  await pressPlus(page);
  await expect(diagramNameField(page)).toBeDisabled();
  await release(page);
  await expect(diagramNameField(page)).toBeEnabled();
  await expect(diagramNameField(page)).toBeFocused();
  await expect(schemaItem(page, DIAGRAM_THREE)).toBeVisible();
  await expect(diagramNameField(page)).toHaveValue(DIAGRAM_FOUR);
  const seen = await watch(page);

  await page.keyboard.type('Третья', { delay: 80 });
  const frames = await seen();

  expectFieldHeld(frames, DIAGRAM_X);
  await expect(page.getByText('A diagram with this name already exists.')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE, 'Третья']);
  await expect.poll(() => openName(page)).toBe('Третья');
  await expect(diagramNameField(page)).toHaveCount(0);
  expect(await shownNames(page)).toEqual([OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE, 'Третья']);
  expect(await namesEver(page)).not.toContain(DIAGRAM_FOUR);
});

function oneField(page: Page) {
  return expect(diagramNameField(page)).toHaveCount(1);
}

const LAST_ACT_WINS_CASES: Record<
  string,
  {
    isRefused?: true;
    act(page: Page): Promise<unknown>;
    then(page: Page): Promise<unknown>;
    open?: string;
  }
> = {
  '"+", the trash button of A': {
    act: async (page) => {
      await pressPlus(page);
      await trash(page, OTHER_DIAGRAM_ONE);
    },
    then: async (page) => {
      await expect(anyDialog(page)).toContainText(OTHER_DIAGRAM_ONE);
      expect(await focusInDialog(page)).toBe(true);
      await expect(byTestId(page, 'schema-name-editor')).toHaveCount(0);
    },
  },
  '"+", "Export"': {
    act: async (page) => {
      await pressPlus(page);
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
    },
    then: async (page) => {
      await expect(exportWindow(page)).toBeVisible();
      await expect(byTestId(page, 'schema-name-editor')).toHaveCount(0);
    },
  },
  '"+", the pencil of A, "Нов" typed': {
    act: async (page) => {
      await pressPlus(page);
      await rename(page, { from: OTHER_DIAGRAM_ONE, to: 'Нов' });
    },
    then: async (page) => {
      await oneField(page);
      await expect(diagramNameField(page)).toHaveValue('Нов');
      await expect(diagramNameField(page)).toBeFocused();
    },
  },
  '"+", row A clicked': {
    act: async (page) => {
      await pressPlus(page);
      await choose(page, OTHER_DIAGRAM_ONE);
    },
    then: async (page) => {
      await expect.poll(() => openName(page)).toBe(OTHER_DIAGRAM_ONE);
      await expect(diagramNameField(page)).toHaveCount(0);
    },
    open: OTHER_DIAGRAM_ONE,
  },
  'creation will fail, "+"': {
    isRefused: true,
    act: (page) => pressPlus(page),
    then: async (page) => {
      await expect(bar(page)).toHaveCount(1);
      await oneField(page);
      await expect(diagramNameField(page)).toHaveValue(DIAGRAM_THREE);
      await expect(diagramNameField(page)).toBeEnabled();
    },
  },
  'creation will fail, the pencil of A, "+"': {
    isRefused: true,
    act: async (page) => {
      await pencil(page, OTHER_DIAGRAM_ONE);
      await pressPlus(page);
    },
    then: async (page) => {
      await expect(bar(page)).toHaveCount(1);
      await oneField(page);
      await expect(diagramNameField(page)).toHaveValue(DIAGRAM_THREE);
      await expect(diagramNameField(page)).toBeFocused();
    },
  },
};

for (const [name, row] of Object.entries(LAST_ACT_WINS_CASES)) {
  test(`${name}: the last one wins, no extra schema`, async ({ page }) => {
    await openSecond(page);

    if (row.isRefused) {
      await failNextWrite(page);
    }

    await hold(page);
    await plusEnter(page);
    await row.act(page);
    await release(page);
    const list = row.isRefused
      ? [OTHER_DIAGRAM_ONE, DIAGRAM_X]
      : [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE];

    if (!row.isRefused) {
      await settled(page, list);
    }

    await row.then(page);
    await pause(page, 300);
    await row.then(page);
    expect(await openName(page)).toBe(row.open ?? DIAGRAM_X);

    // After a refusal the focus stays where the click was
    if (name === 'creation will fail, "+"') {
      await diagramNameField(page).focus();
    }

    await page.keyboard.press('Escape');
    await expect(diagramNameField(page)).toHaveCount(0);
    await expect(anyDialog(page)).toHaveCount(0);
    await pause(page, 300);
    expect([await shownNames(page), await onDisk(page)]).toEqual([list, list]);
    expect(await namesEver(page)).toEqual(expect.not.arrayContaining([DIAGRAM_FOUR]));
  });
}

for (const speed of ['no delay', 'slow']) {
  test(`a double click on "+", ${speed}: one schema is created and opened`, async ({ page }) => {
    await openSecond(page);

    if (speed === 'slow') {
      await hold(page);
    }

    await byTestId(page, 'create-schema').dblclick();

    if (speed === 'slow') {
      await waitParked(page);
      await release(page);
    }

    await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
    await pause(page, 500);
    await expect.poll(() => openName(page)).toBe(DIAGRAM_THREE);
    await expect(diagramNameField(page)).toHaveCount(0);
    expect(await onDisk(page)).toEqual([OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
  });
}

test('"+" by keyboard before creation ends, then a second "+": the field opens', async ({
  page,
}) => {
  await openSecond(page);
  await hold(page);
  await byTestId(page, 'create-schema').press('Enter');
  await expect(diagramNameField(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(diagramNameField(page)).toBeDisabled();
  await byTestId(page, 'create-schema').press('Space');
  await release(page);
  await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
  await expect(diagramNameField(page)).toHaveValue(DIAGRAM_FOUR);
  await expect(diagramNameField(page)).toBeFocused();
  expect(await openName(page)).toBe(DIAGRAM_X);
});
