// A failed write of a new project leaves no folder without project.json, and a retry gets the same name. The storage is
// read from its sessionStorage snapshot.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from './support';

const SNAPSHOT_KEY = 'ssd.web-storage.v1';
const SETTINGS = JSON.stringify({
  formatVersion: 1,
  language: 'en',
  theme: 'dark',
  autosave: true,
  projectsRoot: null,
});

async function storedPaths(page: Page): Promise<string[]> {
  return page.evaluate((key) => {
    const raw = sessionStorage.getItem(key);

    if (raw === null) {
      return [];
    }

    return (JSON.parse(raw) as { nodes: { path: string }[] }).nodes.map((node) => node.path).sort();
  }, SNAPSHOT_KEY);
}

function underProjects(paths: string[]): string[] {
  return paths.filter((path) => path.startsWith('/projects/'));
}

test('a write failure leaves no orphan folder, and a retry gives the same name', async ({
  page,
}) => {
  await page.addInitScript(
    ([key, settings]) => {
      if (sessionStorage.getItem(key)) {
        return;
      }

      const settingsBase64 = btoa(settings);

      sessionStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          nodes: [{ path: '/settings.json', kind: 'file', data: settingsBase64 }],
        }),
      );
    },
    [SNAPSHOT_KEY, SETTINGS] as const,
  );

  await page.goto('/?storage=session');
  await expect(byTestId(page, 'create-project')).toBeVisible();

  await byTestId(page, 'create-project').click();
  const dialog = page.getByRole('dialog');

  await dialog.locator('input').fill('Chat App');
  await page.evaluate(() =>
    (window as unknown as { __SSD_TEST__: { failNextWrite(): void } }).__SSD_TEST__.failNextWrite(),
  );
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toBeVisible();

  // The projects folder itself may stay
  expect(underProjects(await storedPaths(page))).toEqual([]);

  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
  const after = underProjects(await storedPaths(page));

  // Control: the same query finds the created project
  expect(after).toContain('/projects/chat-app/project.json');
  expect(after.filter((path) => path.startsWith('/projects/chat-app-2'))).toEqual([]);

  await page.reload();
  const reloaded = underProjects(await storedPaths(page));

  expect(reloaded).toContain('/projects/chat-app/project.json');
  expect(
    reloaded.filter(
      (path) => !path.startsWith('/projects/chat-app/') && path !== '/projects/chat-app',
    ),
  ).toEqual([]);
});
