/// <reference lib="dom" />
// While Z is being created the person takes up something else; it must survive and Z waits in the list. Here: the
// field, the letters and the question about Z stay in place. Closing the window: held-window.spec.ts; the queue by
// events: tests/editor/held.
import { expect, test, type Page } from '@playwright/test';
import { anyDialog, diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import { reloadToProjects, schemaItem, setDelay, byTestId } from '@tests/e2e/save/support';
import { pause, start, DIAGRAM_ONE, DIAGRAM_THREE } from '@tests/e2e/save/gesture-support';
import {
  OTHER_DIAGRAM_ONE,
  answerDelete,
  calls,
  fileOf,
  focusAt,
  focusInDialog,
  hold,
  namesEver,
  onDisk,
  openBroken,
  openOrNone,
  openSecond,
  openWhileRead,
  pencil,
  plusEnter,
  release,
  settled,
  shownNames,
  slow,
  trash,
  waitParked,
  watch,
  writesOf,
  DIAGRAM_X,
} from '@tests/e2e/save/held-support';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import { plusOpen, always, expectFieldHeld } from './creation-steps';

test.use({ locale: 'en-US' });
holdDiskWithoutErrors();

async function expectFieldOf(page: Page, row: string): Promise<void> {
  await expect(diagramNameField(page)).toHaveCount(1);
  await expect(diagramNameField(page)).toBeFocused();
  await expect(diagramNameField(page)).toHaveValue(row);
}

interface Renaming {
  list: string[];
  file: string;
}

async function expectWrittenOnce(page: Page, { list, file }: Renaming): Promise<void> {
  await settled(page, list);
  await expect(diagramNameField(page)).toHaveCount(0);
  expect(await writesOf(page, file)).toBe(1);
  expect(await namesEver(page)).not.toContain('Новое');
}

interface Stayed {
  open: string;
  list: string[];
}

async function expectStayed(page: Page, { open, list }: Stayed): Promise<void> {
  await expect.poll(() => openOrNone(page)).toBe(open);
  await pause(page, 400);
  expect(await openOrNone(page)).toBe(open);
  expect(await shownNames(page)).toEqual(list);
  await expect(alertOf(page)).toHaveCount(0);
}

async function openScreen(page: Page, screen: string): Promise<void> {
  if (screen === 'A is still being read') {
    await openWhileRead(page);
  } else {
    await (screen === 'X is open' ? openSecond : openBroken)(page);
  }
}

/** The letters typed before and after the list of diagrams changes end up in one name. */
async function expectTypedThrough(page: Page): Promise<void> {
  await page.keyboard.type('Новое', { delay: 120 });
  await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
  await expect(schemaItem(page, DIAGRAM_THREE)).toBeVisible();
  await page.keyboard.type(' имя', { delay: 60 });
  await expect(diagramNameField(page)).toHaveValue('Новое имя');
}

async function expectListAfterReload(page: Page, list: string[]): Promise<void> {
  await setDelay(page, 0);
  await reloadToProjects(page);
  await byTestId(page, 'project-row').first().click();
  await expect.poll(() => shownNames(page)).toEqual(list);
}

for (const row of [
  {
    screen: 'X is open',
    disk: 'no delay',
    by: 'by click',
    who: OTHER_DIAGRAM_ONE,
    then: DIAGRAM_X,
  },
  { screen: 'X is open', disk: 'slow', by: 'by click', who: OTHER_DIAGRAM_ONE, then: DIAGRAM_X },
  { screen: 'X is open', disk: 'slow', by: 'Enter', who: OTHER_DIAGRAM_ONE, then: DIAGRAM_X },
  {
    screen: 'A is still being read',
    disk: 'slow',
    by: 'by click',
    who: DIAGRAM_X,
    then: OTHER_DIAGRAM_ONE,
  },
  { screen: 'file A is damaged', disk: 'slow', by: 'Enter', who: DIAGRAM_X, then: '' },
]) {
  test(`${row.screen}, ${row.disk}, started ${row.by}: the field and letters are in place`, async ({
    page,
  }) => {
    const isReading = row.screen === 'A is still being read';

    await openScreen(page, row.screen);

    const before = await openOrNone(page);
    const file = await fileOf(page, row.who);
    const first = `readText .*/${await fileOf(page, OTHER_DIAGRAM_ONE)}$`;

    if (row.disk === 'no delay') {
      await slow(page, 0);
    } else if (!isReading) {
      await hold(page);
    }

    if (row.by === 'Enter') {
      await plusEnter(page);
    } else {
      await plusOpen(page);
    }

    await pencil(page, row.who);
    await expectFieldOf(page, row.who);
    const seen = await watch(page);

    if (row.disk === 'slow' && !isReading) {
      await waitParked(page);
      expect(await onDisk(page)).toEqual([OTHER_DIAGRAM_ONE, DIAGRAM_X]);
      await release(page);
    }

    await expectTypedThrough(page);
    const frames = await seen();

    expectFieldHeld(frames, before);
    expect(new Set(frames.map((frame) => frame.top)).size).toBe(1);

    if (isReading) {
      expect(await calls(page)).toContainEqual(expect.stringMatching(first));
    }

    await page.keyboard.press('Enter');
    const list = [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE].map((name) =>
      name === row.who ? 'Новое имя' : name,
    );

    await expectWrittenOnce(page, { list, file });

    if (isReading) {
      await release(page);
    }

    await expectStayed(page, { open: row.then, list });
    await expectListAfterReload(page, list);
  });
}

test('the long list is scrolled: the column below the field did not move', async ({ page }) => {
  await start(page, { total: 28 });
  await hold(page);
  await plusEnter(page);
  await schemaItem(page, 'Flow 14').scrollIntoViewIfNeeded();
  await pencil(page, 'Flow 14');
  await page.keyboard.type('Нов');
  const seen = await watch(page);

  await release(page);
  await expect.poll(async () => (await onDisk(page)).length).toBe(29);
  await pause(page, 400);
  const frames = await seen();

  expect(frames).toEqual([
    { value: 'Нов', isFocused: true, open: DIAGRAM_ONE, window: '', top: frames[0]!.top },
  ]);
  expect(frames[0]!.top).toBeGreaterThan(50);
});

async function expectQuestionAbout(page: Page, row: string): Promise<void> {
  await expect(anyDialog(page)).toHaveCount(1);
  await expect(anyDialog(page)).toContainText(row);
}

for (const speed of ['no delay', 'slow']) {
  for (const row of [
    {
      screen: 'X is open',
      who: OTHER_DIAGRAM_ONE,
      say: 'Cancel',
      list: [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE],
      open: DIAGRAM_X,
    },
    {
      screen: 'X is open',
      who: OTHER_DIAGRAM_ONE,
      say: 'Delete',
      list: [DIAGRAM_X, DIAGRAM_THREE],
      open: DIAGRAM_X,
    },
    {
      screen: 'X is open',
      who: DIAGRAM_X,
      say: 'Delete',
      list: [OTHER_DIAGRAM_ONE, DIAGRAM_THREE],
      open: DIAGRAM_THREE,
    },
    {
      screen: 'A is still being read',
      who: DIAGRAM_X,
      say: 'Cancel',
      list: [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE],
      open: OTHER_DIAGRAM_ONE,
    },
    {
      screen: 'file A is damaged',
      who: OTHER_DIAGRAM_ONE,
      say: 'Delete',
      list: [DIAGRAM_X, DIAGRAM_THREE],
      open: '',
    },
  ] as const) {
    test(`${row.screen}, the trash button of ${row.who}, ${row.say}, ${speed}`, async ({
      page,
    }) => {
      const isReading = row.screen === 'A is still being read';

      if (isReading) {
        await openWhileRead(page);
      } else {
        await (row.screen === 'X is open' ? openSecond : openBroken)(page);
      }

      const before = await openOrNone(page);

      if (!isReading) {
        await (speed === 'slow' ? hold(page) : slow(page, 0));
      }

      await plusOpen(page);
      await trash(page, row.who);
      await expectQuestionAbout(page, row.who);
      const seen = await watch(page);

      if (speed === 'slow' && !isReading) {
        await waitParked(page);
        await release(page);
      }

      await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
      await pause(page, 300);
      expect(await focusInDialog(page)).toBe(true);
      const frames = await seen();

      expect(new Set(frames.map((frame) => frame.window)).size).toBe(1);
      always(frames, before);
      expect(await shownNames(page)).toEqual([OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
      await answerDelete(page, row.say);
      await expect(anyDialog(page)).toHaveCount(0);
      await settled(page, [...row.list]);

      if (isReading) {
        await release(page);
      }

      await expect.poll(() => openOrNone(page)).toBe(row.open);
      await pause(page, 300);
      expect(await openOrNone(page)).toBe(row.open);
      expect(await shownNames(page)).toEqual(row.list);
      await expect(alertOf(page)).toHaveCount(0);

      // The deletion moves the focus to the neighbouring row, as without «+»
      if (row.say === 'Delete') {
        await expect.poll(() => focusAt(page)).toMatch(/^row /);
      }
    });
  }
}
