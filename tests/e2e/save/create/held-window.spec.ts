/// <reference lib="dom" />
// The window is closed while Z is being created: it waits for the writes and the confirmed, not for an answer. Tauri is
// fake (tests/e2e/platform/support.ts): writes are held by hand, closing is a window event.
import { expect, test, type Page } from '@playwright/test';
import {
  diskFiles,
  expectFakeComplete,
  fakeTauri,
  holdWrites,
  releaseWrites,
  requestClose,
} from '@tests/e2e/platform/support';
import { createProject, openSheet } from '@tests/e2e/projects/support';
import { anyDialog, diagramNameField } from '@tests/e2e/shared/locators';
import { createSchema, setAutosave } from '@tests/e2e/save/support';
import { answer, getPaletteItem, pause } from '@tests/e2e/save/gesture-support';
import {
  answerDelete,
  exportWindow,
  pencil,
  plusEnter,
  pressPlus,
  rename,
  trash,
} from '@tests/e2e/save/held-support';
import { byTestId } from '@tests/e2e/save/support';

test.use({ locale: 'en-US' });

const DIAGRAM_ONE = 'Diagram 1';
const XRAY = 'Xray';
const DIAGRAM_THREE = 'Diagram 3';

function destroyed(page: Page) {
  return page.evaluate(
    () => (window as unknown as { __FAKE_TAURI__: { destroyed: number } }).__FAKE_TAURI__.destroyed,
  );
}

async function names(page: Page): Promise<string[]> {
  const files = await diskFiles(page);
  const root = Object.keys(files).find((key) => key.endsWith('/project.json'))!;
  const { schemas } = JSON.parse(files[root]!) as { schemas: { name: string; file: string }[] };

  for (const schema of schemas) {
    expect(JSON.parse(files[root.replace(/project\.json$/, schema.file)]!)).toMatchObject({
      name: schema.name,
    });
  }

  return schemas.map((schema) => schema.name);
}

async function open(page: Page, { isAutosaveOn = true } = {}): Promise<void> {
  await fakeTauri(page);
  await page.goto('/');
  await createProject(page, 'Chat');
  await openSheet(page);
  await createSchema(page, XRAY);
  await setAutosave(page, { isOn: isAutosaveOn });
  await expect.poll(() => names(page)).toEqual([DIAGRAM_ONE, XRAY]);
}

function guard(page: Page) {
  return byTestId(page, 'close-guard-dialog');
}

const ROWS: Record<string, { act(page: Page): Promise<unknown>; disk: string[] }> = {
  'the name field of A is open with letters': {
    act: (page) => rename(page, { from: DIAGRAM_ONE, to: 'Нов' }),
    disk: [DIAGRAM_ONE, XRAY, DIAGRAM_THREE],
  },
  'the question about deleting A is open': {
    act: (page) => trash(page, DIAGRAM_ONE),
    disk: [DIAGRAM_ONE, XRAY, DIAGRAM_THREE],
  },
  'the export dialog is open': {
    act: async (page) => {
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
    },
    disk: [DIAGRAM_ONE, XRAY, DIAGRAM_THREE],
  },
  'A is renamed, Enter': {
    act: async (page) => {
      await rename(page, { from: DIAGRAM_ONE, to: 'Нов' });
      await page.keyboard.press('Enter');
    },
    disk: ['Нов', XRAY, DIAGRAM_THREE],
  },
  'A is renamed and X deleted': {
    act: async (page) => {
      await rename(page, { from: DIAGRAM_ONE, to: 'Нов' });
      await page.keyboard.press('Enter');
      await trash(page, XRAY);
      await answerDelete(page, 'Delete');
    },
    disk: ['Нов', DIAGRAM_THREE],
  },
  'a second "+" is pressed': {
    act: (page) => pressPlus(page),
    disk: [DIAGRAM_ONE, XRAY, DIAGRAM_THREE],
  },
};

for (const [name, row] of Object.entries(ROWS)) {
  test(`${name}: the dialog closed by itself after the write`, async ({ page }) => {
    await open(page);
    await holdWrites(page);
    await plusEnter(page);
    await row.act(page);
    await requestClose(page);
    await pause(page, 500);
    expect(await destroyed(page), 'the dialog waits while Z is written').toBe(0);
    expect(await names(page)).toEqual([DIAGRAM_ONE, XRAY]);
    await releaseWrites(page);
    await expect.poll(() => destroyed(page)).toBe(1);
    await expect(guard(page)).toHaveCount(0);
    expect(await names(page)).toEqual(row.disk);
    // The window is still alive here: nothing more was written
    await pause(page, 500);
    expect(await names(page)).toEqual(row.disk);
    await expectFakeComplete(page);
  });
}

/** One question, no field under it and nothing written; the screen is alive after «Cancel». */
async function oneQuestion(page: Page, list: string[]): Promise<void> {
  await expect(guard(page)).toHaveCount(1);
  await pause(page, 600);
  expect(await names(page)).toEqual(list);
  await expect(anyDialog(page)).toHaveCount(1);
  await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
  await byTestId(page, 'close-guard-cancel').click();
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await destroyed(page)).toBe(0);
  await expect(diagramNameField(page)).toHaveCount(0);
  await pressPlus(page);
  await expect(diagramNameField(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(diagramNameField(page)).toHaveCount(0);
  expect(await names(page)).toEqual(list);
}

/** Every later write of the file of X is refused. */
async function refuseSheetWrites(page: Page): Promise<void> {
  await page.evaluate(() => {
    type Invoke = (
      command: string,
      payload: unknown,
      init?: { headers?: Record<string, string> },
    ) => Promise<unknown>;
    const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } })
      .__TAURI_INTERNALS__;
    const real = tauri.invoke;

    tauri.invoke = (command, payload, init) =>
      command === 'write_file_atomic' &&
      decodeURIComponent(init?.headers?.['path'] ?? '').endsWith('/diagram-1.json')
        ? Promise.reject(new Error('no space left'))
        : real(command, payload, init);
  });
}

test('X is unsaved, no autosave, a second "+", the window is closed: no extra schema', async ({
  page,
}) => {
  await open(page, { isAutosaveOn: false });
  await getPaletteItem(page, 'queue').click();
  await holdWrites(page);
  await pressPlus(page);
  await expect(diagramNameField(page)).toBeFocused();
  await pressPlus(page);
  await requestClose(page);
  await releaseWrites(page);
  await oneQuestion(page, [DIAGRAM_ONE, XRAY, DIAGRAM_THREE]);
});

test('the name of A is confirmed, a second "+", the window closes, the name write fails: no extra schema', async ({
  page,
}) => {
  await open(page);
  await holdWrites(page);
  await plusEnter(page);
  await rename(page, { from: DIAGRAM_ONE, to: 'Нов' });
  await page.keyboard.press('Enter');
  await pressPlus(page);
  await requestClose(page);
  await refuseSheetWrites(page);
  await releaseWrites(page);
  await expect(guard(page)).toHaveCount(1);
  await pause(page, 600);
  // The field keeps its letters because the write was refused
  expect(await names(page)).toEqual([DIAGRAM_ONE, XRAY, DIAGRAM_THREE]);
  await expect(anyDialog(page)).toHaveCount(1);
  await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
});

/** The text of the name field and its selection. */
function caretOf(page: Page) {
  return diagramNameField(page).evaluate((element: HTMLInputElement) => [
    element.value,
    element.selectionStart,
    element.selectionEnd,
  ]);
}

interface Closing {
  close: string;
  before: Awaited<ReturnType<typeof caretOf>>;
}

async function expectAskedAndKept(page: Page, { close, before }: Closing): Promise<void> {
  await requestClose(page);
  await expect(guard(page)).toBeVisible();
  await pause(page, 300);
  await expect(anyDialog(page), close).toHaveCount(1);
  expect(await names(page)).toEqual([DIAGRAM_ONE, XRAY]);

  if (close === 'by mouse') {
    await byTestId(page, 'close-guard-cancel').click();
  } else {
    await page.keyboard.press('Escape');
  }

  await expect(guard(page)).toHaveCount(0);
  await expect(diagramNameField(page)).toBeFocused();
  await expect.poll(() => caretOf(page)).toEqual(before);
}

for (const kind of ['new schema', 'rename']) {
  for (const text of ['with letters', 'untouched']) {
    test(`the close question over the ${kind} field, ${text}: nothing written, the cursor unchanged`, async ({
      page,
    }) => {
      await open(page, { isAutosaveOn: false });
      await getPaletteItem(page, 'queue').click();

      if (kind === 'new schema') {
        await pressPlus(page);
      } else {
        await pencil(page, DIAGRAM_ONE);
      }

      await expect(diagramNameField(page)).toBeFocused();
      // The click that opened the field is long over
      await pause(page, 300);

      if (text === 'with letters') {
        await page.keyboard.type('Новое');

        for (let i = 0; i < 2; i += 1) {
          await page.keyboard.press('ArrowLeft');
        }
      }

      const before = await caretOf(page);

      for (const close of ['by mouse', 'by key']) {
        await expectAskedAndKept(page, { close, before });
      }

      await page.keyboard.type('ю');
      // An untouched name is wholly selected, so a letter replaces it as before the question
      const name = text === 'with letters' ? 'Новюое' : 'ю';

      await expect(diagramNameField(page)).toHaveValue(name);
      await page.keyboard.press('Enter');

      if (kind === 'new schema') {
        await answer(page, 'save');
      }

      await expect
        .poll(() => names(page))
        .toEqual(kind === 'new schema' ? [DIAGRAM_ONE, XRAY, name] : [name, XRAY]);
    });
  }
}

// A press inside the field is not a press outside it, even while the question comes up under it.
for (const kind of ['new schema', 'rename']) {
  for (const when of [
    'a button held in the field of the',
    'right after the click that opened the field of the',
  ]) {
    test(`the close question, ${when} ${kind}: nothing written, the field unchanged`, async ({
      page,
    }) => {
      await open(page, { isAutosaveOn: false });
      await getPaletteItem(page, 'queue').click();
      const isHeld = when.startsWith('a button');

      if (kind === 'new schema') {
        await pressPlus(page);
      } else {
        await pencil(page, DIAGRAM_ONE);
      }

      if (isHeld) {
        await expect(diagramNameField(page)).toBeFocused();
        await page.keyboard.type('Новое');
        // The click that opened the field is long over
        await pause(page, 300);
        const box = (await diagramNameField(page).boundingBox())!;

        await page.mouse.move(box.x + 20, box.y + box.height / 2);
        await page.mouse.down();
      }

      await requestClose(page);
      await expect(guard(page)).toHaveCount(1);
      await pause(page, 400);

      if (isHeld) {
        await page.mouse.up();
      }

      await pause(page, 300);
      await expect(anyDialog(page)).toHaveCount(1);
      await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
      expect(await names(page)).toEqual([DIAGRAM_ONE, XRAY]);
      await byTestId(page, 'close-guard-cancel').click();
      await expect(diagramNameField(page)).toBeFocused();

      const valueLeft = () => {
        if (isHeld) {
          return 'Новое';
        }

        if (kind === 'new schema') {
          return DIAGRAM_THREE;
        }

        return DIAGRAM_ONE;
      };

      await expect(diagramNameField(page)).toHaveValue(valueLeft());
      expect(await names(page)).toEqual([DIAGRAM_ONE, XRAY]);
    });
  }
}
