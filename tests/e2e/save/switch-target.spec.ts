/// <reference lib="dom" />
// The left column and the header outlive a schema, so after every way to an open schema each of their actions must
// land in it, not in the former one: the texts of all schema files are compared.
import { expect, test, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import { clickEdge } from '@tests/e2e/contracts/support/world';
import { anyDialog, diagramNameField } from '@tests/e2e/shared/locators';
import {
  disk,
  drop,
  getPaletteItem,
  openName,
  pause,
  plus,
  start,
  typesIn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from './gesture-support';
import {
  answerDelete,
  exportWindow,
  fileOf,
  openOrNone,
  pencil,
  pressPlus,
  trash,
} from './held-support';
import {
  expectState,
  reloadToProjects,
  schemaItem,
  setAutosave,
  setDelay,
  byTestId,
} from './support';

test.use({ locale: 'en-US' });
const FLOW_THREE = 'Flow 3';
const FLOW_FOUR = 'Flow 4';

let errors: string[] = [];

test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
});

test.afterEach(() => expect(errors, 'no errors on the page').toEqual([]));

async function choose(page: Page, name: string) {
  await schemaItem(page, name).getByText(name, { exact: true }).click();
  await expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe(name);
  await expect(page.locator('main [inert]')).toHaveCount(0);
}

async function texts(page: Page) {
  return (await disk(page)).texts;
}

async function changed(page: Page, act: () => Promise<unknown>, until: () => Promise<boolean>) {
  const before = await texts(page);

  await act();
  await expect.poll(until, { timeout: 10_000 }).toBe(true);
  await expectState(page, 'saved', 10_000);
  await pause(page, 250);
  const after = await texts(page);

  return {
    files: Object.keys(after).filter((name) => after[name] !== before[name]),
    gone: Object.keys(before).filter((name) => !(name in after)),
  };
}

const WAYS: Record<string, [string, (page: Page) => Promise<void>]> = {
  'Y is picked': [DIAGRAM_TWO, (page) => choose(page, DIAGRAM_TWO)],
  'the open X is deleted': [
    DIAGRAM_TWO,
    async (page) => {
      await trash(page, DIAGRAM_ONE);
      await answerDelete(page, 'Delete');
      await expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe(DIAGRAM_TWO);
    },
  ],
  'Y is picked, a deletion answered "Cancel"': [
    DIAGRAM_TWO,
    async (page) => {
      await choose(page, DIAGRAM_TWO);
      await trash(page, DIAGRAM_TWO);
      await answerDelete(page, 'Cancel');
    },
  ],
  'Z is created': [
    'New',
    async (page) => {
      await pressPlus(page);
      await page.keyboard.type('New');
      await page.keyboard.press('Enter');
      await expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe('New');
    },
  ],
  'three switches in a row': [
    DIAGRAM_TWO,
    async (page) => {
      for (const name of [DIAGRAM_TWO, FLOW_FOUR, DIAGRAM_TWO]) {
        await choose(page, name);
      }
    },
  ],
  'three switches without waiting': [
    DIAGRAM_TWO,
    async (page) => {
      for (const name of [FLOW_FOUR, FLOW_THREE, DIAGRAM_TWO]) {
        await schemaItem(page, name).getByText(name, { exact: true }).click();
      }

      await pause(page, 1500);

      const stayed = await openOrNone(page);

      if (stayed !== DIAGRAM_TWO) {
        await choose(page, DIAGRAM_TWO);
      }
    },
  ],
  '"Contracts" and back': [
    DIAGRAM_ONE,
    async (page) => {
      await clickEdge(page, 'e_1');
      await byTestId(page, 'contracts-entry').click();
      await expect(byTestId(page, 'contracts-view')).toBeVisible();
      await expect(byTestId(page, 'create-schema')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(byTestId(page, 'create-schema')).toHaveCount(1);
    },
  ],
  '"Contracts", back, Y is picked': [
    DIAGRAM_TWO,
    async (page) => {
      await clickEdge(page, 'e_1');
      await byTestId(page, 'contracts-entry').click();
      await expect(byTestId(page, 'contracts-view')).toBeVisible();
      await page.keyboard.press('Escape');
      await choose(page, DIAGRAM_TWO);
    },
  ],
};

interface WatchedSheet {
  only: { files: string[]; gone: string[] };
  has: Holds;
}

type Holds = (...types: string[]) => () => Promise<boolean>;

async function watchedSheet(page: Page, open: string): Promise<WatchedSheet> {
  const had = (await typesIn(page, open))!;

  function has(...types: string[]) {
    return async () =>
      JSON.stringify(await typesIn(page, open)) === JSON.stringify([...had, ...types].sort());
  }

  return { only: { files: [open], gone: [] }, has };
}

async function expectPaletteLandsIn(page: Page, { only, has }: WatchedSheet): Promise<void> {
  expect(await changed(page, () => getPaletteItem(page, 'queue').click(), has('queue'))).toEqual(
    only,
  );

  expect(
    await changed(
      page,
      async () => {
        await getPaletteItem(page, 'cache').focus();
        await page.keyboard.press('Enter');
      },
      has('queue', 'cache'),
    ),
  ).toEqual(only);

  expect(
    await changed(page, () => drop(page, 'service'), has('queue', 'cache', 'service')),
  ).toEqual(only);
}

// "Undo" and "Redo" of the header.
async function expectHistoryLandsIn(page: Page, { only, has }: WatchedSheet): Promise<void> {
  expect(
    await changed(page, () => byTestId(page, 'btn-undo').click(), has('queue', 'cache')),
  ).toEqual(only);
  expect(
    await changed(page, () => byTestId(page, 'btn-redo').click(), has('queue', 'cache', 'service')),
  ).toEqual(only);
}

async function expectSaveLandsIn(page: Page, { only, has }: WatchedSheet): Promise<void> {
  await setAutosave(page, { isOn: false });
  await getPaletteItem(page, 'database').click();
  await expectState(page, 'dirty');
  const isStillOld = await has('queue', 'cache', 'service')();

  expect(isStillOld).toBe(true);
  expect(
    await changed(
      page,
      () => byTestId(page, 'btn-save').click(),
      has('queue', 'cache', 'service', 'database'),
    ),
  ).toEqual(only);
  await setAutosave(page, { isOn: true });
}

async function expectExportNames(page: Page, open: string): Promise<void> {
  await byTestId(page, 'btn-export').click();
  await expect(exportWindow(page)).toBeVisible();
  const atOpening = await changed(
    page,
    async () => {},
    async () => true,
  );

  expect(atOpening.files).toEqual([]);
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  await byTestId(page, 'export-scope').getByText('Current diagram', { exact: true }).click();
  await byTestId(page, 'export-format-markdown').click();
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 15_000 });
  const written = await byTestId(page, 'export-result').innerText();

  // The exported file is named after the file of the schema.
  expect(written.trim()).toBe((await fileOf(page, open)).replace(/^schemas\/(.*)\.json$/, '$1.md'));
  await byTestId(page, 'export-cancel').click();
  await expect(anyDialog(page)).toHaveCount(0);
}

function listed(page: Page, name: string) {
  return async () => (await disk(page)).names.includes(name);
}

// The pencil of another schema, then of the open one.
async function expectRenamesLand(page: Page, open: string): Promise<void> {
  const other = open === FLOW_FOUR ? FLOW_THREE : FLOW_FOUR;
  const rename = (from: string, to: string) => async () => {
    await pencil(page, from);
    await page.keyboard.type(to);
    await page.keyboard.press('Enter');
  };

  expect(await changed(page, rename(other, 'Other'), listed(page, 'Other'))).toEqual({
    files: ['Other'],
    gone: [other],
  });
  expect(await changed(page, rename(open, 'Mine'), listed(page, 'Mine'))).toEqual({
    files: ['Mine'],
    gone: [open],
  });
  expect(await openName(page)).toBe('Mine');
}

async function expectTrashLands(page: Page): Promise<void> {
  expect(
    await changed(
      page,
      async () => {
        await trash(page, 'Other');
        await answerDelete(page, 'Delete');
      },
      async () => !(await listed(page, 'Other')()),
    ),
  ).toEqual({ files: [], gone: ['Other'] });

  expect(await openName(page)).toBe('Mine');
}

async function expectPlusLands(page: Page): Promise<void> {
  expect(
    await changed(
      page,
      async () => {
        await pressPlus(page);
        await page.keyboard.type('Last');
        await page.keyboard.press('Enter');
      },
      listed(page, 'Last'),
    ),
  ).toEqual({ files: ['Last'], gone: [] });

  await expect.poll(() => openOrNone(page)).toBe('Last');
  expect(await nodes(page).count()).toBe(0);
}

for (const ms of [0, 120]) {
  for (const [way, [open, go]] of Object.entries(WAYS)) {
    test(`${ms} ms, ${way}: every column and header action applies only to the open one`, async ({
      page,
    }) => {
      test.setTimeout(60_000);
      await start(page, { total: 4, hasContract: true });
      await setDelay(page, ms);
      await go(page);
      await expect(page.locator('main [inert]')).toHaveCount(0);
      await expectState(page, 'saved', 10_000);
      expect(await openName(page)).toBe(open);
      const sheet = await watchedSheet(page, open);

      await expectPaletteLandsIn(page, sheet);
      await expectHistoryLandsIn(page, sheet);
      await expectSaveLandsIn(page, sheet);
      await expectExportNames(page, open);
      await expectRenamesLand(page, open);
      await expectTrashLands(page);
      await expectPlusLands(page);
    });
  }
}

// A copy of the first project under another name.
async function addSecondProject(page: Page): Promise<void> {
  await page.evaluate(() => {
    const key = 'ssd.web-storage.v1';
    const snap = JSON.parse(sessionStorage.getItem(key)!) as {
      nodes: { path: string; data?: string }[];
    };
    const root = snap.nodes
      .find((schemaNode) => schemaNode.path.endsWith('/project.json'))!
      .path.slice(0, -13);

    for (const schemaNode of snap.nodes.filter(
      (schemaNode) => schemaNode.path === root || schemaNode.path.startsWith(`${root}/`),
    )) {
      const copy = { ...schemaNode, path: `${root}-two${schemaNode.path.slice(root.length)}` };

      if (schemaNode.path.endsWith('/project.json')) {
        const manifest = JSON.parse(atob(schemaNode.data!)) as { id: string; name: string };

        manifest.id = 'prj_two';
        manifest.name = 'Second';
        copy.data = btoa(JSON.stringify(manifest));
      }

      snap.nodes.push(copy);
    }

    sessionStorage.setItem(key, JSON.stringify(snap));
  });
}

async function leaveUnfinishedInFirst(page: Page): Promise<void> {
  await reloadToProjects(page);
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await choose(page, FLOW_THREE);
  await getPaletteItem(page, 'queue').click();
  await expectState(page, 'saved');
  await pressPlus(page);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await byTestId(page, 'btn-back').click();
}

test("the project is closed and another opened: nothing of the former one's column remains", async ({
  page,
}) => {
  await start(page, { total: 4 });
  await addSecondProject(page);
  await leaveUnfinishedInFirst(page);
  await byTestId(page, 'project-row').filter({ hasText: 'Second' }).click();

  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(diagramNameField(page)).toHaveCount(0);
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await openName(page)).toBe(DIAGRAM_ONE);
  await expect(nodes(page)).toHaveCount(2);
  await getPaletteItem(page, 'cache').click();
  await expect(nodes(page)).toHaveCount(3);
  await plus(page, 'Diagram 5');
  await page.keyboard.press('Escape');
});
