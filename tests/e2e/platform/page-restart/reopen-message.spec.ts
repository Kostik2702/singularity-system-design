/// <reference lib="dom" />
// After a fall the message offers to open the same project; when it is shown, and when there is nothing to say.
import { expect, test, type Page } from '@playwright/test';
import { dropNode, nodeByName, nodes, openEmptySheet, byTestId } from '@tests/e2e/editor/support';
import { addSelectedNode, expectState, setAutosave } from '@tests/e2e/save/support';
import { anyDialog, alertOf } from '@tests/e2e/shared/locators';
import {
  APP_URL,
  diskFiles,
  holdWrites,
  putOnDisk,
  serveBuilt,
  app,
  buildAppFirst,
} from '@tests/e2e/platform/support';
import { SETTINGS_FILE, type Restarted, fakeWithDisk, keepDisk, restart } from './disk';
import {
  TEXTS,
  record,
  answer,
  expectMessageAndBack,
  reopen,
  ROOT_DIR,
  row,
  addProject,
} from './fall-message';
import { openApp } from './app';

test.use({ locale: 'en-US', colorScheme: 'light' });

buildAppFirst();

function invoke(page: Page, commandName: string, args: unknown) {
  return page.evaluate(
    ([command, payload]) =>
      (window as unknown as Restarted).__TAURI_INTERNALS__.invoke(command as string, payload),
    [commandName, args] as const,
  );
}

async function projectDir(page: Page, name: string) {
  const path = Object.keys(await diskFiles(page)).find((filePath) =>
    filePath.endsWith(`/${name.toLowerCase()}/project.json`),
  )!;

  expect(path, 'the project is on the disk').toContain(ROOT_DIR);

  return path.slice(0, -'/project.json'.length);
}

test('"Open project" returns to the same project, without what was not saved', async ({ page }) => {
  await openApp(page, { autosave: true });
  await addSelectedNode(page, 'Kassa');
  await expectState(page, 'saved');
  await addProject(page, 'Newer');
  await byTestId(page, 'btn-back').click();
  await reopen(page);
  await setAutosave(page, { isOn: false });
  await expect
    .poll(async () => JSON.parse((await diskFiles(page))[SETTINGS_FILE]!) as unknown)
    .toMatchObject({ autosave: false });
  await addSelectedNode(page, 'Sklad', { x: 500, y: 300 });
  await expectState(page, 'dirty');

  await restart(page);
  await answer(page, TEXTS.en.open);

  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(byTestId(page, 'btn-back')).toContainText('Chat');
  await expect(nodeByName(page, 'Kassa')).toHaveCount(1);
  await expect(nodes(page)).toHaveCount(1);
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await record(page), 'the returned project is recorded again').toBe(
    await projectDir(page, 'Chat'),
  );
  await restart(page);
  await expectMessageAndBack(page, 'en');
});

test.describe('the message is shown once, however it is answered', () => {
  const ways: { name: string; act: (page: Page) => Promise<void> }[] = [
    { name: '"Back to projects"', act: (page) => answer(page, TEXTS.en.back) },
    { name: 'Esc', act: (page) => page.keyboard.press('Escape') },
    { name: 'a click outside', act: (page) => page.mouse.click(8, 8) },
    { name: 'no answer, loaded again', act: async () => {} },
  ];

  for (const { name, act } of ways) {
    test(name, async ({ page }) => {
      await openApp(page);
      await restart(page);
      await expect(anyDialog(page)).toHaveCount(1);
      await act(page);

      if (name.startsWith('no answer')) {
        await restart(page);
      }

      await expect(anyDialog(page)).toHaveCount(0);
      await expect(row(page, 'Chat')).toBeVisible();
      await expect(byTestId(page, 'title-block')).toHaveCount(0);
      await restart(page);
      await expect(anyDialog(page)).toHaveCount(0);
      await expect(row(page, 'Chat')).toBeVisible();
    });
  }
});

test.describe('an unfinished leaving is not a leaving', () => {
  const moments: { name: string; act: (page: Page) => Promise<void> }[] = [
    { name: 'the question about saving is open', act: async () => {} },
    {
      name: 'after "Save" the write still runs',
      act: async (page) => {
        await holdWrites(page);
        await byTestId(page, 'leave-save').click();
        await expect(byTestId(page, 'title-block')).toBeVisible();
      },
    },
    {
      name: '"Cancel", the user stayed',
      act: async (page) => {
        await byTestId(page, 'leave-cancel').click();
        await expect(anyDialog(page)).toHaveCount(0);
        await expect(byTestId(page, 'title-block')).toBeVisible();
      },
    },
  ];

  for (const { name, act } of moments) {
    test(name, async ({ page }) => {
      await openApp(page, { autosave: false });
      await dropNode(page, 'service', { x: 200, y: 200 });
      await expectState(page, 'dirty');
      await byTestId(page, 'btn-back').click();
      await expect(byTestId(page, 'leave-save')).toBeVisible();
      await act(page);
      await restart(page);
      await expectMessageAndBack(page, 'en');
      await expect(row(page, 'Chat')).toBeVisible();
    });
  }
});

/** The control of every "no message": the built app with an open project, the same locator finds it. */
async function controlFinds(page: Page): Promise<void> {
  const other = await page.context().newPage();

  await openApp(other);
  await restart(other);
  await expect(anyDialog(other)).toHaveCount(1);
  await other.close();
}

test.describe('no message when there was nothing to lose or no crash', () => {
  test('the first start of the built app', async ({ page }) => {
    await serveBuilt(page, app.built);
    await fakeWithDisk(page);
    await page.goto(APP_URL);
    await expect(byTestId(page, 'create-project')).toBeVisible();
    await expect(anyDialog(page)).toHaveCount(0);
    await controlFinds(page);
  });

  test('the user returned to the list, then the page was loaded again', async ({ page }) => {
    await openApp(page);
    expect(await record(page)).not.toBeNull();
    await byTestId(page, 'btn-back').click();
    await expect(row(page, 'Chat')).toBeVisible();
    await expect.poll(() => record(page)).toBeNull();
    await restart(page);
    await expect(row(page, 'Chat')).toBeVisible();
    await expect(anyDialog(page)).toHaveCount(0);
    await controlFinds(page);
  });

  test('development mode inside the app: nothing is written', async ({ page }) => {
    await fakeWithDisk(page);
    await openEmptySheet(page, { project: 'Chat', url: '/' });
    expect(await record(page)).toBeNull();
    await restart(page);
    await expect(row(page, 'Chat')).toBeVisible();
    await expect(anyDialog(page)).toHaveCount(0);
    await controlFinds(page);
  });

  for (const [where, url] of [
    ['the built page in a browser', APP_URL],
    ['the development server in a browser', '/?storage=session'],
  ] as const) {
    test(`${where}: nothing is written`, async ({ page }) => {
      await serveBuilt(page, app.built);
      await openEmptySheet(page, { project: 'Chat', url });
      expect(await record(page)).toBeNull();
      await page.reload();
      await expect(byTestId(page, 'create-project')).toBeVisible();
      await expect(anyDialog(page)).toHaveCount(0);
      await controlFinds(page);
    });
  }
});

test.describe('there is nowhere to return to', () => {
  for (const trouble of ['the folder is deleted', 'project.json cannot be read'] as const) {
    test(trouble, async ({ page }) => {
      await openApp(page);
      const dir = await projectDir(page, 'Chat');
      const spoil = async () => {
        if (trouble === 'the folder is deleted') {
          await invoke(page, 'remove_entry', { path: dir });
        } else {
          await putOnDisk(page, `${dir}/project.json`, '{ broken');
        }
      };

      const healthy = await diskFiles(page);

      // The ordinary opening of such a project: the row is on the screen, the disk has changed under it
      await byTestId(page, 'btn-back').click();
      await expect(row(page, 'Chat')).toBeVisible();
      await spoil();
      await row(page, 'Chat').click();
      await expect(alertOf(page)).toHaveCount(1);
      const ordinary = await alertOf(page).innerText();

      await restart(page, healthy);
      await answer(page, TEXTS.en.back);
      await reopen(page);
      await restart(page, healthy);
      await expect(anyDialog(page)).toHaveCount(1);
      await spoil();
      const before = await diskFiles(page);

      await answer(page, TEXTS.en.open);
      await expect(alertOf(page)).toHaveCount(1);
      expect(await alertOf(page).innerText()).toBe(ordinary);
      await expect(anyDialog(page)).toHaveCount(0);
      expect(await diskFiles(page), 'nothing is created').toEqual(before);

      await byTestId(page, 'btn-back').click();
      await expect(byTestId(page, 'create-project')).toBeVisible();
      await keepDisk(page, await diskFiles(page));
      await page.reload();
      await expect(byTestId(page, 'create-project')).toBeVisible();
      await expect(anyDialog(page)).toHaveCount(0);
    });
  }
});
