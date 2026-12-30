/// <reference lib="dom" />
// The page of the window died and is loaded again, with the built app and a fake Tauri. See docs/code/testing.md,
// "tests/e2e/platform". Here: the list of projects the new page starts with.
import { expect, test, type Page } from '@playwright/test';
import { schemaText, type World } from '@tests/e2e/contracts/support/world';
import { dropNode, nodeByName, nodes, byTestId } from '@tests/e2e/editor/support';
import { addSelectedNode, expectState, setAutosave } from '@tests/e2e/save/support';
import type { FileTexts } from '@/storage/testing/file-texts';
import { alertOf } from '@tests/e2e/shared/locators';
import {
  diskFiles,
  expectFakeComplete,
  holdWrites,
  requestClose,
  buildAppFirst,
} from '@tests/e2e/platform/support';
import { SETTINGS_FILE, restart, destroyed, closeListeners, question } from './disk';
import { type Language, expectMessageAndBack, expectClosesAtOnce, reopen } from './fall-message';
import { openApp } from './app';

test.use({ locale: 'en-US', colorScheme: 'light' });

buildAppFirst();

/** The list of projects, the message of the fall answered; the window has not been closed by itself. */
async function expectFreshList(page: Page, language: Language = 'en'): Promise<void> {
  await expect(byTestId(page, 'project-row').filter({ hasText: 'Chat' })).toHaveCount(1);
  await expect(byTestId(page, 'title-block')).toHaveCount(0);
  await expectMessageAndBack(page, language);
  await expect(byTestId(page, 'title-block')).toHaveCount(0);
  await expect(alertOf(page)).toHaveCount(0);
  expect(await closeListeners(page), 'one listener of the close request').toBe(1);
  expect(await destroyed(page), 'the window is not closed without a request').toBe(0);
}

test.describe('the list of projects in the theme and the language of the settings', () => {
  for (const { theme, language, title } of <{ theme: string; language: Language; title: string }[]>[
    { theme: 'dark', language: 'uk', title: 'Проєкти' },
    { theme: 'light', language: 'ru', title: 'Проекты' },
  ]) {
    test(`${theme}, ${language}`, async ({ page }) => {
      await openApp(page, { theme, language });
      await dropNode(page, 'service', { x: 200, y: 200 });
      await expectState(page, 'saved');
      const before = await diskFiles(page);

      await restart(page);

      await expectFreshList(page, language);
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect(await diskFiles(page), 'the start writes nothing').toEqual(before);
      await expectClosesAtOnce(page);
      await expectFakeComplete(page);
    });
  }
});

async function expectOnlySavedReopened(page: Page): Promise<void> {
  await expect(nodes(page)).toHaveCount(1);
  await expect(nodeByName(page, 'Kept')).toHaveCount(1);
  await expect(byTestId(page, 'autosave-switch')).toHaveAttribute('aria-checked', 'false');
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();
  await expectState(page, 'saved');
}

test('what was not saved is gone, and new edits are asked about as usual', async ({ page }) => {
  await openApp(page, { autosave: true });
  await addSelectedNode(page, 'Kept');
  await expectState(page, 'saved');
  // A setting changed just before the fall
  await setAutosave(page, { isOn: false });
  await expect
    .poll(async () => JSON.parse((await diskFiles(page))[SETTINGS_FILE]!) as unknown)
    .toMatchObject({ autosave: false });
  await addSelectedNode(page, 'Lost', { x: 500, y: 300 });
  await expectState(page, 'dirty');

  await restart(page);
  await expectFreshList(page);
  await reopen(page);
  await expectOnlySavedReopened(page);

  await addSelectedNode(page, 'New', { x: 500, y: 300 });
  await expectState(page, 'dirty');
  await requestClose(page);
  await expect(question(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Close the window?');
  expect(await destroyed(page)).toBe(0);

  await byTestId(page, 'close-guard-cancel').click();
  await expect(question(page)).toHaveCount(0);
  await expect(nodeByName(page, 'New')).toHaveCount(1);
  await expectState(page, 'dirty');
  expect(await destroyed(page)).toBe(0);
  await expectFakeComplete(page);
});

test.describe('a page that falls in the middle of closing leaves no trace', () => {
  const cases: { name: string; autosave: boolean; until: (page: Page) => Promise<void> }[] = [
    {
      name: 'the question "Close the window?" is open',
      autosave: false,
      until: async (page) => {
        await requestClose(page);
        await expect(byTestId(page, 'close-guard-save')).toBeEnabled();
      },
    },
    {
      name: '"Save" is pressed, the write has not finished',
      autosave: false,
      until: async (page) => {
        await holdWrites(page);
        await requestClose(page);
        await byTestId(page, 'close-guard-save').click();
        await expect(byTestId(page, 'close-guard-save')).toBeDisabled();
      },
    },
    {
      name: 'the question about a long write is open',
      autosave: true,
      until: async (page) => {
        await requestClose(page);
        await expect(byTestId(page, 'close-guard-wait')).toBeVisible({ timeout: 10_000 });
      },
    },
  ];

  for (const { name, autosave, until } of cases) {
    test(name, async ({ page }) => {
      await openApp(page, { autosave });
      const before = await diskFiles(page);

      if (autosave) {
        await holdWrites(page);
      }

      await dropNode(page, 'service', { x: 200, y: 200 });
      await until(page);
      await expect(question(page)).toBeVisible();
      expect(await destroyed(page), 'specimen: the closing is not decided').toBe(0);

      await restart(page);

      await expectFreshList(page);
      expect(await diskFiles(page), 'the write that did not finish wrote nothing').toEqual(before);
      await expectClosesAtOnce(page);
      await expectFakeComplete(page);
    });
  }
});

test.describe('a project whose writing was cut off by the fall opens', () => {
  const OLD: World = {
    nodes: [
      { id: 'n1', type: 'client', name: 'Web', x: 120, y: 120 },
      { id: 'n2', type: 'service', name: 'Auth', x: 480, y: 120 },
    ],
    edges: [{ id: 'e1', type: 'http', from: 'n1', to: 'n2' }],
    contracts: { e1: [{ id: 'c1', form: 'http', method: 'GET', path: '/me' }] },
  };
  const NEW: World = {
    ...OLD,
    nodes: [...OLD.nodes, { id: 'n3', type: 'cache', name: 'Sessions', x: 480, y: 360 }],
    edges: [...OLD.edges, { id: 'e2', type: 'data', from: 'n2', to: 'n3' }],
    contracts: { e1: [...OLD.contracts!.e1!, { ...OLD.contracts!.e1![0]!, id: 'c2' }] },
  };
  const cases = [
    { name: 'the new diagram and the former contracts', schema: NEW, temp: false },
    { name: 'the former diagram and a temporary file next to it', schema: OLD, temp: true },
  ];

  for (const { name, schema, temp } of cases) {
    test(name, async ({ page }) => {
      await openApp(page, { autosave: false });
      const files = await diskFiles(page);
      const [path, text] = Object.entries(files).find(([, content]) =>
        /"nodes": ?\[/.test(content),
      )!;
      const { id } = JSON.parse(text) as { id: string };
      const onDisk = (world: World) => schemaText(world).replace('sch_placeholder', id);
      const contracts = path.replace(/\.json$/, '.contracts.json');
      const cut = path.replace(/([^/]+)$/, '.$1.1a2bg3cg4.tmp');
      const left: FileTexts = {
        ...files,
        [path]: onDisk(schema),
        [contracts]: JSON.stringify({ formatVersion: 1, schemaId: id, edges: OLD.contracts }),
      };

      if (temp) {
        left[cut] = onDisk(NEW).slice(0, 200);
      }

      await restart(page, left);
      await expectFreshList(page);
      expect(Object.keys(await diskFiles(page)).includes(cut), 'specimen: the leftover').toBe(temp);
      await reopen(page);
      await expect(nodes(page)).toHaveCount(schema.nodes.length);

      for (const node of schema.nodes) {
        await expect(nodeByName(page, node.name)).toHaveCount(1);
      }

      await expect(alertOf(page)).toHaveCount(0);

      await expect
        .poll(async () =>
          Object.keys(await diskFiles(page)).filter((filePath) => filePath.endsWith('.tmp')),
        )
        .toEqual([]);
      const now = await diskFiles(page);

      expect(now[path], 'the diagram is whole').toBe(left[path]);
      expect(now[contracts], 'the contracts are whole').toBe(left[contracts]);
      await expectFakeComplete(page);
    });
  }
});
