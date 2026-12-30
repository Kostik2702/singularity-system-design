// SSD-406 (проверка SSD-368): сбой записи нового проекта через окно «Создать проект» на ?storage=session не оставляет
// в хранилище папку без project.json; повтор с тем же именем получает то же имя (chat-app, не chat-app-2).
// Ожидания — по критериям SSD-368. Хранилище наблюдается через снимок sessionStorage (ssd.web-storage.v1),
// который веб-хранилище пишет после каждой операции; после перезагрузки снимок читается снова.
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

test('O1: сбой записи → нет папки-сироты → повтор даёт то же имя', async ({ page }) => {
  await page.addInitScript(
    ([key, settings]) => {
      if (sessionStorage.getItem(key)) {
        return;
      }

      const b64 = btoa(settings);

      sessionStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          nodes: [{ path: '/settings.json', kind: 'file', data: b64 }],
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

  // после сбоя: под /projects ничего (папка проектов сама может остаться)
  expect(underProjects(await storedPaths(page))).toEqual([]);

  // повтор без сбоя в том же окне
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
  const after = underProjects(await storedPaths(page));

  // контроль присутствия: тот же запрос находит созданный проект
  expect(after).toContain('/projects/chat-app/project.json');
  expect(after.filter((path) => path.startsWith('/projects/chat-app-2'))).toEqual([]);

  // состояние после перезагрузки
  await page.reload();
  const reloaded = underProjects(await storedPaths(page));

  expect(reloaded).toContain('/projects/chat-app/project.json');
  expect(
    reloaded.filter(
      (path) => !path.startsWith('/projects/chat-app/') && path !== '/projects/chat-app',
    ),
  ).toEqual([]);
});
