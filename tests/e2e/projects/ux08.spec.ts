// UX-08 (SSD-348), проверка SSD-361: экран проектов — порядок «недавние сверху», повтор имени, открытие после
// создания (A-12), пустое имя, пустое состояние, заметка про смену папки, загрузка, фокус.
// Ожидания написаны по спецификации docs/ux-review/2026-12-12-ux-epic.md, раздел UX-08, критерии 3–10.
import { expect, test, type Page } from '@playwright/test';
import {
  backToProjects,
  createProject,
  gotoProjects,
  openSheet,
  PERSIST_URL,
  place,
  rows,
  row,
  byTestId,
} from './support';

const SNAPSHOT_KEY = 'ssd.web-storage.v1';

/** Кладёт файлы (путь → текст) в снимок веб-хранилища до загрузки страницы; перезагрузка снимок не затирает. */
async function seedFiles(page: Page, files: Record<string, string>): Promise<void> {
  await page.addInitScript(
    ([key, entries]) => {
      if (sessionStorage.getItem(key as string)) {
        return;
      }

      const b64 = (text: string) => {
        let bin = '';

        for (const byte of new TextEncoder().encode(text)) {
          bin += String.fromCharCode(byte);
        }

        return btoa(bin);
      };

      const dirs = new Set<string>();
      const nodes: { path: string; kind: string; data?: string }[] = [];

      for (const [filePath, text] of Object.entries(entries as Record<string, string>)) {
        const parts = filePath.split('/');

        for (let i = 2; i < parts.length; i++) {
          dirs.add(parts.slice(0, i).join('/'));
        }

        nodes.push({ path: filePath, kind: 'file', data: b64(text) });
      }

      const all = [...[...dirs].map((folder) => ({ path: folder, kind: 'dir' })), ...nodes];

      sessionStorage.setItem(key as string, JSON.stringify({ version: 1, nodes: all }));
    },
    [SNAPSHOT_KEY, files] as const,
  );
}

function manifest(name: string, updatedAt: string) {
  return JSON.stringify({
    formatVersion: 1,
    id: `prj_${name.length}${updatedAt.slice(5, 7)}`,
    name,
    createdAt: updatedAt,
    updatedAt,
    schemas: [],
  });
}

async function rowNames(page: Page): Promise<string[]> {
  return (await rows(page).allTextContents()).map((text) => text.replace(/\s+/g, ' ').trim());
}

/** Порядок строк списка как имена из `names` (строка начинается с имени проекта, дальше счётчик схем). */
async function order(page: Page, names: string[]): Promise<(string | undefined)[]> {
  return (await rowNames(page)).map((text) => names.find((name) => text.startsWith(name)));
}

const C3 = ['Аналитика', 'Авторизация', 'Биллинг', 'CRM'];

async function openCreateDialog(page: Page) {
  await byTestId(page, 'create-project').click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toBeVisible();

  return dialog;
}

test.describe('UX-08: порядок «недавние сверху»', () => {
  test('C3: четыре проекта подряд — последний сверху; после правки «Аналитика» сверху; после перезагрузки тоже', async ({
    page,
  }) => {
    await gotoProjects(page, PERSIST_URL);

    for (const name of C3) {
      await createProject(page, name);
      await backToProjects(page);
    }

    await expect(rows(page)).toHaveCount(4);
    // порядок по папкам (analitika, avtorizatsiya, billing, crm) был бы ровно обратным
    expect(await order(page, C3)).toEqual(['CRM', 'Биллинг', 'Авторизация', 'Аналитика']);

    await row(page, 'Аналитика').click();
    await openSheet(page);
    await place(page, { type: 'service', name: 'Edit-1', x: 300, y: 200 });
    await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
    await backToProjects(page);
    await expect.poll(async () => (await order(page, C3))[0]).toBe('Аналитика');
    expect(await order(page, C3)).toEqual(['Аналитика', 'CRM', 'Биллинг', 'Авторизация']);

    await page.reload();
    await expect(rows(page)).toHaveCount(4);
    expect(await order(page, C3)).toEqual(['Аналитика', 'CRM', 'Биллинг', 'Авторизация']);
  });

  test('C1/C3-: сломанный проект и проект новой версии видны и стоят в конце, даже если их папки по имени первые', async ({
    page,
  }) => {
    await seedFiles(page, {
      '/projects/0-broken/project.json': '{ not json',
      '/projects/1-newer/project.json': '{ "formatVersion": 99 }',
      '/projects/zeta/project.json': manifest('Zeta', '2026-01-01T00:00:00.000Z'),
      '/projects/omega/project.json': manifest('Omega', '2026-05-01T00:00:00.000Z'),
    });
    await gotoProjects(page, PERSIST_URL);
    await expect(rows(page)).toHaveCount(4);
    const texts = await rowNames(page);

    expect(texts[0]).toContain('Omega');
    expect(texts[1]).toContain('Zeta');
    expect(texts[2]).toContain('0-broken');
    expect(texts[3]).toContain('1-newer');
    await expect(rows(page).nth(2)).toBeDisabled();
    await expect(rows(page).nth(3)).toBeDisabled();
  });
});

test.describe('UX-08: повтор имени', () => {
  test('C4: «интернет-магазин » при «Интернет-магазин» — предупреждение, «Create» активна, создание удаётся; уникальное имя и имя сломанного — без предупреждения', async ({
    page,
  }) => {
    await seedFiles(page, {
      '/projects/broken-one/project.json': '{ nope',
      '/projects/internet-magazin/project.json': manifest(
        'Интернет-магазин',
        '2026-01-01T00:00:00.000Z',
      ),
    });
    await gotoProjects(page, PERSIST_URL);
    await expect(rows(page)).toHaveCount(2);
    const dialog = await openCreateDialog(page);
    const field = dialog.locator('input');
    const warning = dialog.getByText(
      'A project with this name already exists. Another one will be created.',
    );
    const create = dialog.getByRole('button', { name: 'Create' });

    await field.fill('Уникальный');
    await expect(create).toBeEnabled(); // контроль: поле принято, окно живое
    await expect(warning).toHaveCount(0);
    await field.fill('broken-one');
    await expect(warning).toHaveCount(0);
    await field.fill('интернет-магазин ');
    await expect(warning).toBeVisible();
    await expect(create).toBeEnabled();
    await create.click();
    await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
    await backToProjects(page);
    await expect(row(page, 'Интернет-магазин')).toHaveCount(2);
  });
});

test.describe('UX-08: открытие после создания (A-12)', () => {
  for (const how of ['enter', 'button'] as const) {
    test(`C5: после «Create» (${how}) открыт редактор нового проекта, экрана проектов нет`, async ({
      page,
    }) => {
      await gotoProjects(page);
      const dialog = await openCreateDialog(page);

      await dialog.locator('input').fill('Fresh');

      if (how === 'enter') {
        await page.keyboard.press('Enter');
      } else {
        await dialog.getByRole('button', { name: 'Create' }).click();
      }

      await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
      await expect(page.getByRole('heading', { name: 'Projects' })).toHaveCount(0);
      await expect(byTestId(page, 'project-row')).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      // это редактор именно нового проекта: после первой схемы имя проекта в верхней панели
      await byTestId(page, 'create-first-schema').click();
      await expect(page.getByRole('button', { name: /Fresh\s+Back to projects/ })).toBeVisible();
    });
  }

  test('C5-: сбой создания — окно с ошибкой остаётся, редактор не открыт, проекта нет', async ({
    page,
  }) => {
    await gotoProjects(page);
    const dialog = await openCreateDialog(page);

    await dialog.locator('input').fill('Doomed');
    await page.evaluate(() =>
      (
        window as unknown as { __SSD_TEST__: { failNextWrite(): void } }
      ).__SSD_TEST__.failNextWrite(),
    );
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(dialog).toBeVisible();
    await expect(byTestId(page, 'editor-no-sheet')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(rows(page)).toHaveCount(0);
  });

  test('C5 гонка: двойной Enter — один проект', async ({ page }) => {
    await gotoProjects(page);
    const dialog = await openCreateDialog(page);

    await dialog.locator('input').fill('Twice');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
    await backToProjects(page);
    await expect(rows(page).first()).toBeVisible();
    await expect(row(page, 'Twice')).toHaveCount(1);
  });
});

test.describe('UX-08: пустое имя, пустое состояние, папка', () => {
  test('C6: Enter с пустым именем — «Enter a name», aria-invalid=true; символ убирает текст', async ({
    page,
  }) => {
    await gotoProjects(page);
    const dialog = await openCreateDialog(page);
    const field = dialog.locator('input');

    await expect(dialog.getByRole('button', { name: 'Create' })).toBeDisabled();
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');
    await field.fill('  ');
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('alert')).toHaveText('Enter a name');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await field.press('x');
    await expect(dialog.getByText('Enter a name')).toHaveCount(0);
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');
    await expect(rows(page)).toHaveCount(0);
  });

  test('C7: первый запуск — в main блок пустого состояния со своей кнопкой; она открывает тот же диалог', async ({
    page,
  }) => {
    await gotoProjects(page);
    const empty = byTestId(page, 'projects-empty');

    await expect(empty).toContainText('Your projects will appear here');
    await expect(empty).toContainText(
      'A project is a set of diagrams. Create your first one and start drawing.',
    );
    await expect(
      page.getByText('Each project is a folder of diagrams on your disk.'),
    ).toBeVisible();
    const main = page.locator('main');

    await expect(main.getByRole('button', { name: 'New project' })).toHaveCount(2);
    await empty.getByRole('button', { name: 'New project' }).click();
    const dialog = page.getByRole('dialog');

    await expect(dialog.getByLabel('Project name')).toBeVisible();
    await dialog.getByLabel('Project name').fill('From empty');
    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
    await backToProjects(page);
    await expect(byTestId(page, 'projects-empty')).toHaveCount(0);
    await expect(row(page, 'From empty')).toHaveCount(1);
  });

  test('C8: строка про смену папки видна под путём папки', async ({ page }) => {
    await gotoProjects(page);
    await expect(byTestId(page, 'projects-root')).toBeVisible();
    await expect(byTestId(page, 'projects-folder-note')).toHaveText(
      'Changing the folder does not move projects: the old ones stay in the previous folder and will reappear if you select it again.',
    );
  });
});

test.describe('UX-08: загрузка и фокус', () => {
  test('C9: при медленном хранилище виден «Loading projects…», блока папки нет; после загрузки он есть и не прыгает', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Slow');
    await page.evaluate(() =>
      (window as unknown as { __SSD_TEST__: { setDelay(ms: number): void } }).__SSD_TEST__.setDelay(
        1500,
      ),
    );
    await page
      .getByRole('button', { name: /Back to projects/ })
      .first()
      .click();
    await expect(page.getByText('Loading projects…')).toBeVisible();
    await expect(byTestId(page, 'projects-root')).toHaveCount(0);
    await expect(row(page, 'Slow')).toHaveCount(1, { timeout: 15_000 });
    await expect(page.getByText('Loading projects…')).toHaveCount(0);
    const first = await byTestId(page, 'projects-root').boundingBox();

    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const second = await byTestId(page, 'projects-root').boundingBox();

    expect(first).not.toBeNull();
    expect(Math.abs(first!.y - second!.y)).toBeLessThanOrEqual(4);
  });

  test('C10: после возврата из редактора фокус на первой строке (только что покинутый проект), не на body', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Older');
    await backToProjects(page);
    await createProject(page, 'Newer');
    await backToProjects(page);
    await row(page, 'Older').click();
    await openSheet(page);
    await place(page, { type: 'service', name: 'Touch', x: 300, y: 200 });
    await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
    await backToProjects(page);
    await expect(rows(page).first()).toContainText('Older');
    await expect(rows(page).first()).toBeFocused();
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
  });

  test('C10: пустой список — фокус на кнопке «New project», не на body', async ({ page }) => {
    await gotoProjects(page);
    await expect(byTestId(page, 'projects-empty')).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.textContent?.trim() ?? ''))
      .toBe('New project');
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BUTTON');
  });
});
