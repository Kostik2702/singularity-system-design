// SSD-466 CT-T1 (architecture 7.7): the test handle of the web build — putFile, the operation log, failNextWrite(suffix).
// The storage is observed through the sessionStorage snapshot (`?storage=session`), as in the projects specs.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/projects/support';

const KEY = 'ssd.web-storage.v1';
const SETTINGS = JSON.stringify({
  formatVersion: 1,
  language: 'en',
  theme: 'dark',
  autosave: true,
  projectsRoot: null,
});

type Handle = {
  failNextWrite(suffix?: string): void;
  putFile(path: string, text: string): Promise<void>;
  startLog(): void;
  takeLog(): { op: string; path: string }[];
};

async function open(page: Page) {
  await page.addInitScript(
    ([key, settings]) => {
      if (sessionStorage.getItem(key)) {
        return;
      }

      sessionStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          nodes: [{ path: '/settings.json', kind: 'file', data: btoa(settings!) }],
        }),
      );
    },
    [KEY, SETTINGS] as const,
  );
  await page.goto('/?storage=session');
  await expect(byTestId(page, 'create-project')).toBeVisible();
  await page.waitForFunction(
    () => (window as unknown as { __SSD_TEST__?: unknown }).__SSD_TEST__ !== undefined,
  );
}

function onHandle<Value>(page: Page, read: (handle: Handle) => Value | Promise<Value>) {
  return page.evaluate(`(${read.toString()})(window.__SSD_TEST__)`) as Promise<Value>;
}

function stored(page: Page) {
  return page.evaluate((key) => {
    const raw = sessionStorage.getItem(key);

    return raw === null
      ? []
      : (JSON.parse(raw) as { nodes: { path: string }[] }).nodes.map((node) => node.path).sort();
  }, KEY);
}

function underProjects(paths: string[]) {
  return paths.filter((path) => path.startsWith('/projects/'));
}

async function createProject(page: Page, name: string) {
  await byTestId(page, 'create-project').click();
  const dialog = page.getByRole('dialog');

  await dialog.locator('input').fill(name);

  return dialog;
}

test('H1: у ручки шесть методов', async ({ page }) => {
  await open(page);
  const kinds = await onHandle(page, (handle) =>
    Object.fromEntries(Object.entries(handle).map(([key, value]) => [key, typeof value])),
  );

  expect(kinds).toEqual({
    failNextWrite: 'function',
    setDelay: 'function',
    putFile: 'function',
    putBytes: 'function',
    startLog: 'function',
    takeLog: 'function',
  });
});

test('H2: журнал пуст, пока не включён; после startLog пишет операции; takeLog опустошает, журнал остаётся включённым', async ({
  page,
}) => {
  await open(page);
  expect(await onHandle(page, (handle) => handle.takeLog())).toEqual([]);
  const dialog = await createProject(page, 'Log One');

  await page.keyboard.press('Enter'); // log was never started: nothing recorded
  await expect(byTestId(page, 'editor-no-sheet')).toBeVisible();
  expect(await onHandle(page, (handle) => handle.takeLog())).toEqual([]);
  await expect(dialog).toBeHidden();

  await onHandle(page, (handle) => handle.startLog());
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'create-project')).toBeVisible();
  const first = await onHandle(page, (handle) => handle.takeLog());

  expect(first.length).toBeGreaterThan(0); // control: the log records what the app does after startLog
  expect(first.every((entry) => typeof entry.op === 'string' && entry.path.startsWith('/'))).toBe(
    true,
  );
  expect(await onHandle(page, (handle) => handle.takeLog())).toEqual([]); // emptied
  await createProject(page, 'Log Two');
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'editor-no-sheet')).toBeVisible();
  const second = await onHandle(page, (handle) => handle.takeLog());

  expect(
    second.some((entry) => entry.op === 'writeText' && entry.path.endsWith('/project.json')),
  ).toBe(true); // still on
});

test('H3: putFile не попадает в журнал и снимок, не гасит заданный сбой, а приложение файл видит', async ({
  page,
}) => {
  await open(page);
  await onHandle(page, (handle) => handle.startLog());
  await onHandle(page, (handle) =>
    handle.putFile(
      '/projects/chat-app/project.json',
      '{"formatVersion":1,"name":"Chat App","schemas":[]}',
    ),
  );
  expect(await onHandle(page, (handle) => handle.takeLog())).toEqual([]);
  expect(underProjects(await stored(page))).toEqual([]); // not in the snapshot
  // the app sees it: a new project with the same name gets a different folder
  await onHandle(page, (handle) => handle.failNextWrite('/other-suffix'));
  await createProject(page, 'Chat App');
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'editor-no-sheet')).toBeVisible();
  const paths = underProjects(await stored(page));

  expect(paths).toContain('/projects/chat-app-2/project.json');
  expect(paths).toContain('/projects/chat-app/project.json'); // the snapshot catches up with the file on the next operation
});

test('H4: failNextWrite(суффикс) роняет только запись с этим суффиксом; чужие записи проходят, сбой остаётся; сбой одноразовый', async ({
  page,
}) => {
  await open(page);
  // a non-matching suffix: the write goes through (control that the failure is not global)
  await onHandle(page, (handle) => handle.failNextWrite('/nothing-ends-with-this.json'));
  await createProject(page, 'Alpha');
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'editor-no-sheet')).toBeVisible();
  expect(underProjects(await stored(page))).toContain('/projects/alpha/project.json');

  // a matching suffix: the write fails, no orphan folder, one shot
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'create-project')).toBeVisible();
  await onHandle(page, (handle) => handle.failNextWrite('/project.json'));
  const dialog = await createProject(page, 'Beta');

  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toBeVisible();
  expect(
    underProjects(await stored(page)).filter((path) => path.startsWith('/projects/beta')),
  ).toEqual([]);
  await page.keyboard.press('Enter'); // repeat with no pending failure
  await expect(byTestId(page, 'editor-no-sheet')).toBeVisible();
  expect(underProjects(await stored(page))).toContain('/projects/beta/project.json');
});
