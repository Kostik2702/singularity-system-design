/// <reference lib="dom" />
// Answering and closing the dialog: focus, the press or held key that raised it, deletion, closing of the tab.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileText } from '@tests/e2e/contracts/support/world';
import type { SchemaFilePaths } from '@tests/e2e/shared/types';
import { buttonNamed, diagramNameField } from '@tests/e2e/shared/locators';
import {
  expectState,
  FIRST_SCHEMA,
  nodeByName,
  saveButton,
  schemaItem,
  isFileLive,
} from '@tests/e2e/save/support';
import {
  OTHER,
  apart,
  manifestOf,
  entries,
  placeOf,
  start,
  startManual,
  takeOut,
  nudge,
  comes,
  keep,
  focused,
} from './apart-steps';

// The notice for a schema removed from outside, with a real mouse, keys and focus; the session-level cases are in
// tests/editor/stale-project/apart/. Expected texts are typed by hand from the agreed mock-up, not read from code.

test.use({ locale: 'en-US' });

interface Closing {
  paths: SchemaFilePaths;
  place: string;
  how: string;
}

function focusTargetOf(page: Page, place: string): Locator {
  if (place === 'sheet') {
    return nodeByName(page, 'Order Service');
  }

  if (place === 'a schema row') {
    return schemaItem(page, FIRST_SCHEMA).getByRole('button').first();
  }

  return saveButton(page);
}

async function bringWindowFrom(page: Page, { paths, place, how }: Closing): Promise<string> {
  await takeOut(page, paths);
  await nudge(page);
  const target = focusTargetOf(page, place);

  if (place !== 'sheet') {
    await target.focus();
  }

  const was = await focused(page);

  if (how === '"Keep"') {
    await page.keyboard.press('Enter');
  }

  await comes(page);

  return was;
}

async function expectFocusTrapped(page: Page): Promise<void> {
  const inside = () =>
    page.evaluate(() => document.activeElement!.closest('[role=dialog]') !== null);

  for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    expect(await inside(), key).toBe(true);
  }
}

async function closeWindow(page: Page, how: string): Promise<void> {
  if (how === 'Esc') {
    await page.keyboard.press('Escape');
  } else if (how === '"Keep"') {
    await buttonNamed(page, 'Keep').click();
  } else {
    await page.mouse.click(5, 450);
  }
}

test.describe('closing changes nothing and returns focus', () => {
  for (const { place, how } of [
    { place: '"Save" in the header', how: '"Keep"' },
    { place: 'a schema row', how: 'Esc' },
    { place: 'sheet', how: 'a click outside the dialog' },
  ]) {
    test(`focus: ${place}, closed by: ${how}`, async ({ page }) => {
      const paths = await start(page, { isAutosaveOn: place !== '"Save" in the header' });
      const before = await placeOf(page, paths);
      const was = await bringWindowFrom(page, { paths, place, how });

      await expect(buttonNamed(page, 'Keep')).toBeFocused();
      await expectFocusTrapped(page);
      const files = [paths.schemaPath, paths.contractsPath, manifestOf(paths)];
      const read = () => Promise.all(files.map((file) => fileText(page, file)));
      const old = await read();

      await page.evaluate(() => window.__SSD_TEST__!.startLog());
      await closeWindow(page, how);

      await expect(apart(page)).toHaveCount(0);
      await expect.poll(() => focused(page)).toBe(was);
      expect(was).not.toBe('BODY');
      await page.evaluate(() => new Promise((done) => setTimeout(done, 1200)));
      const log = await page.evaluate(() => window.__SSD_TEST__!.takeLog());

      expect(log.filter((call) => /write|remove/i.test(call.op))).toEqual([]);
      expect(await read()).toEqual(old);
      await page.keyboard.press('ControlOrMeta+z');

      if (place === '"Save" in the header') {
        await page.keyboard.press('ControlOrMeta+s');
      }

      await expect.poll(() => placeOf(page, paths), { timeout: 15_000 }).toEqual(before);
    });
  }
});

test.describe('the press that raised the dialog does not close it', () => {
  for (const how of ['double click', 'Enter held down']) {
    test(how, async ({ page }) => {
      const paths = await startManual(page);

      await takeOut(page, paths);
      await nudge(page);
      const box = (await saveButton(page).boundingBox())!;

      if (how === 'double click') {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down({ clickCount: 1 });
        await page.mouse.up({ clickCount: 1 });
        await page.evaluate(() => new Promise((done) => setTimeout(done, 150)));
        await page.mouse.down({ clickCount: 2 });
        await page.mouse.up({ clickCount: 2 });
      } else {
        await saveButton(page).focus();

        // A second `down` with no `up` is what the browser sends as auto-repeat.
        for (let i = 0; i < 20; i += 1) {
          await page.keyboard.down('Enter');
          await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
        }

        await page.keyboard.up('Enter');
      }

      await comes(page);
      await page.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
      await expect(apart(page)).toHaveCount(1);
      await keep(page);
      expect(await isFileLive(page, paths.schemaPath)).toBe(true);
    });
  }
});

// The window has no repeat guard of its own: the project screen holds it. Enter calls the save by itself, while
// Space presses a button on release, so under Space it is autosave that brings the window.
async function repeatKey(page: Page, key: string): Promise<void> {
  await page.keyboard.down(key);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 33)));
}

// The window stays away while the key repeats (the input is not quiet), so the end of the repeats brings it under a
// held key. They run until the write has restored the removed schema, which queues the window, and 15 more.
async function repeatUntilWindow(page: Page, key: string, paths: SchemaFilePaths): Promise<void> {
  let after = 0;

  for (let i = 0; i < 300 && after < 15; i += 1) {
    const windows = await apart(page).count();

    if (windows !== 0) {
      return;
    }

    await repeatKey(page, key);
    const isRestored = await isFileLive(page, paths.schemaPath);

    if (isRestored) {
      after += 1;
    }
  }
}

async function countKeyEvents(page: Page): Promise<void> {
  await page.evaluate(() => {
    const got = { repeats: 0, ups: 0 };

    Object.assign(window, { __GOT__: got });
    const keep = document.activeElement;

    window.addEventListener(
      'keydown',
      (event) => event.repeat && event.target === keep && got.repeats++,
      true,
    );
    window.addEventListener('keyup', (event) => event.target === keep && got.ups++, true);
  });
}

test.describe('a dialog that appears under a held key is not answered by it', () => {
  for (const key of ['Enter', ' '] as const) {
    test(key === ' ' ? 'Space' : key, async ({ page }) => {
      const paths = await start(page, { isAutosaveOn: key === ' ' });

      await takeOut(page, paths);
      await nudge(page);
      await saveButton(page).focus();
      await page.keyboard.down(key);
      await repeatUntilWindow(page, key, paths);

      await expect(buttonNamed(page, 'Keep')).toBeFocused();
      // Control: the repeats and the release really reach the button of the window.
      await countKeyEvents(page);

      for (let i = 0; i < 6; i += 1) {
        await repeatKey(page, key);
      }

      await page.keyboard.up(key);
      expect(await page.evaluate(() => (window as unknown as { __GOT__: object }).__GOT__)).toEqual(
        {
          repeats: 6,
          ups: 1,
        },
      );
      await page.evaluate(() => new Promise((done) => setTimeout(done, 500)));
      await expect(apart(page)).toHaveCount(1);
      await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(1);
      expect(await isFileLive(page, paths.schemaPath)).toBe(true);
      expect(await entries(page, paths)).toHaveLength(2);
      await page.keyboard.press('Enter');
      await expect(apart(page)).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(1);
    });
  }
});

interface Twin {
  id: string;
  path: string;
  text: string | null;
}

async function makeTwin(page: Page, paths: SchemaFilePaths): Promise<Twin> {
  await schemaItem(page, OTHER).getByRole('button', { name: 'Rename' }).click();
  await diagramNameField(page).fill(FIRST_SCHEMA);
  await page.keyboard.press('Enter');
  await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(2);
  const twin = (await entries(page, paths)).find(
    (entry) => !paths.schemaPath.endsWith(entry.file),
  )!;
  const path = `${manifestOf(paths).replace('project.json', '')}${twin.file}`;

  return { id: twin.id, path, text: await fileText(page, path) };
}

async function expectDeleteQuestion(page: Page): Promise<void> {
  const question = page.getByRole('dialog');

  await expect(question).toContainText(`“${FIRST_SCHEMA}”`);
  await expect(question).toContainText('2 of 2');
}

async function expectOnlyTwinLeft(page: Page, paths: SchemaFilePaths, twin: Twin): Promise<void> {
  await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(1);
  await expect.poll(() => fileText(page, paths.schemaPath)).toBeNull();
  expect((await entries(page, paths)).map((entry) => entry.id)).toEqual([twin.id]);
  expect(await fileText(page, twin.path)).toBe(twin.text);
}

test('"Delete diagram" asks and deletes exactly that one, its namesake stays', async ({ page }) => {
  const paths = await start(page);
  const twin = await makeTwin(page, paths);

  await takeOut(page, paths);
  await nudge(page);
  await comes(page);
  await apart(page).getByRole('button', { name: 'Delete diagram' }).click();

  await expect(apart(page)).toHaveCount(0);
  await expectDeleteQuestion(page);
  expect(await isFileLive(page, paths.schemaPath)).toBe(true);
  await buttonNamed(page, 'Delete').click();
  await expectOnlyTwinLeft(page, paths, twin);
  // The focus is on the row that stayed, and that schema is open
  await expect.poll(() => focused(page)).toBe('row true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the tab is being closed, the browser asks, the user stays: the dialog comes', async ({
  page,
}) => {
  const paths = await start(page);

  await takeOut(page, paths);
  await nudge(page);
  const asked: string[] = [];

  page.on('dialog', async (dialog) => {
    asked.push(dialog.type());
    await dialog.dismiss();
  });

  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked).toEqual(['beforeunload']);
  await expect(apart(page)).toHaveCount(1);
  await keep(page);
  expect(await isFileLive(page, paths.schemaPath)).toBe(true);
  await nudge(page);
  await expectState(page, 'saved', 10_000);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
