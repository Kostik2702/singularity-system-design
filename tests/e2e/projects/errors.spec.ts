// Errors say what happened and what to do, with the path at the end. Expectations follow
// docs/ux-review/2026-12-12-ux-epic.md, not the code.
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { ThemeChoice } from '@tests/e2e/shared/types';
import { axeScan } from '@tests/e2e/design-system/support';
import { expectTheme, rows, byTestId } from './support';

const SNAPSHOT_KEY = 'ssd.web-storage.v1';
const URL = '/?storage=session';

type Seed = Record<string, string | { isDirectory: true }>;

async function seedStorage(page: Page, entries: Seed): Promise<void> {
  await page.addInitScript(
    ([key, all]) => {
      if (sessionStorage.getItem(key as string)) {
        return;
      }

      const toBase64 = (text: string) => {
        let bin = '';

        for (const byte of new TextEncoder().encode(text)) {
          bin += String.fromCharCode(byte);
        }

        return btoa(bin);
      };

      const dirs = new Set<string>();
      const nodes: { path: string; kind: string; data?: string }[] = [];

      for (const [path, value] of Object.entries(all as Seed)) {
        const parts = path.split('/');

        for (let i = 2; i < parts.length; i++) {
          dirs.add(parts.slice(0, i).join('/'));
        }

        if (typeof value === 'string') {
          nodes.push({ path, kind: 'file', data: toBase64(value) });
        } else {
          dirs.add(path);
        }
      }

      const out = [...[...dirs].map((folder) => ({ path: folder, kind: 'dir' })), ...nodes];

      sessionStorage.setItem(key as string, JSON.stringify({ version: 1, nodes: out }));
    },
    [SNAPSHOT_KEY, entries] as const,
  );
}

function settings(theme: ThemeChoice = 'dark') {
  return JSON.stringify({
    formatVersion: 1,
    language: 'ru',
    theme,
    autosave: true,
    projectsRoot: null,
  });
}

function manifest(name: string) {
  return JSON.stringify({
    formatVersion: 1,
    id: 'prj_ok1',
    name,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    schemas: [],
  });
}

function failNextWrite(page: Page) {
  return page.evaluate(() =>
    (window as unknown as { __SSD_TEST__: { failNextWrite(): void } }).__SSD_TEST__.failNextWrite(),
  );
}

async function text(locator: Locator) {
  return ((await locator.textContent()) ?? '').replace(/\s+/g, ' ').trim();
}

/** Texts of the spec appendix (ru). */
const WRITE_STEP = 'Проверьте, что папка доступна для записи, и попробуйте ещё раз.';
const CORRUPT =
  'Файл проекта повреждён. Восстановите project.json из копии или удалите папку проекта.';
const NEWER = 'Проект создан более новой версией приложения. Обновите приложение.';
const UNREADABLE = 'Не удалось прочитать проект. Проверьте доступ к папке.';
const FOLDER_UNAVAILABLE =
  'Папка проектов недоступна: /projects. Выберите другую папку или проверьте доступ к ней.';

async function open(page: Page, entries: Seed, theme: ThemeChoice = 'dark'): Promise<void> {
  await seedStorage(page, { '/settings.json': settings(theme), ...entries });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(URL);
  await expect(byTestId(page, 'create-project')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Проекты', exact: true })).toBeVisible();
}

test.describe('criterion: a write failure shows a sentence, the step and the path at the end', () => {
  test('creating and renaming a schema when the write fails', async ({ page }) => {
    await open(page, { '/projects/w1/project.json': manifest('Рабочий') });
    await rows(page).filter({ hasText: 'Рабочий' }).click();
    await expect(byTestId(page, 'create-first-schema')).toBeVisible();

    await failNextWrite(page);
    await byTestId(page, 'create-first-schema').click();
    const alert = page.getByRole('alert').filter({ hasText: 'Не удалось создать схему.' });

    await expect(alert).toBeVisible();
    const created = await text(alert);

    expect(created.startsWith(`Не удалось создать схему. ${WRITE_STEP} Файл: /projects/w1/`)).toBe(
      true,
    );
    expect(created).toMatch(/ Файл: \/projects\/w1\/\S+\.json$/);
    expect(created).not.toMatch(/Не удалось.*Не удалось/);

    await byTestId(page, 'create-first-schema').click();
    await expect(byTestId(page, 'title-block')).toBeVisible();
    const item = byTestId(page, 'schema-item').first();

    await item.hover();
    await item.getByRole('button', { name: 'Переименовать' }).click();
    const box = page.getByRole('textbox').first();

    await box.fill('Новое имя');
    await failNextWrite(page);
    await page.keyboard.press('Enter');
    const renamed = page.getByRole('alert').filter({ hasText: 'Не удалось переименовать схему.' });

    await expect(renamed).toBeVisible();
    const reason = await text(renamed);

    expect(
      reason.startsWith(`Не удалось переименовать схему. ${WRITE_STEP} Файл: /projects/w1/`),
    ).toBe(true);
    expect(reason).toMatch(/ Файл: \/projects\/w1\/\S+\.json$/);
    expect(reason).not.toMatch(/Не удалось.*Не удалось/);
  });

  test('a failed write while creating a project: no project, the text names the folder and path', async ({
    page,
  }) => {
    await open(page, {});
    await byTestId(page, 'create-project').click();
    const dialog = page.getByRole('dialog');

    await dialog.locator('input').fill('Обречённый');
    await failNextWrite(page);
    await page.keyboard.press('Enter');
    const alert = dialog.getByRole('alert');

    await expect(alert).toBeVisible();
    const message = await text(alert);

    expect(
      message.startsWith(
        'Не удалось создать проект. Проверьте, что папка проектов доступна для записи, и попробуйте ещё раз.',
      ),
    ).toBe(true);
    expect(message).toMatch(/: \/projects$/); // The path comes last
    expect(message).not.toMatch(/Не удалось.*Не удалось/);
    expect(message.toLowerCase()).not.toContain('файл');
  });
});

test.describe('criterion: the projects folder is unavailable', () => {
  test('/projects is a file: the text with the step is next to "Change folder", without the word "file"', async ({
    page,
  }) => {
    await open(page, { '/projects': 'это файл, а не папка' });
    const alert = page.getByRole('alert').filter({ hasText: 'Папка проектов недоступна' });

    await expect(alert).toBeVisible();
    expect(await text(alert)).toBe(FOLDER_UNAVAILABLE);
    expect((await text(alert)).toLowerCase()).not.toContain('файл');
    const change = page.getByRole('button', { name: 'Изменить папку' });

    await expect(change).toBeVisible();
    // "side by side" means the alert and the button share the nearest block, the footer
    const isSameBlock = await alert.evaluate((element) => {
      const changeButton = [...document.querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === 'Изменить папку',
      );
      const block = element.closest('footer');

      return block !== null && changeButton !== undefined && block.contains(changeButton);
    });

    expect(isSameBlock).toBe(true);
    await expect(byTestId(page, 'create-project')).toBeEnabled();
  });

  test('creating a project with an unavailable folder: the error names the folder, not a file', async ({
    page,
  }) => {
    await open(page, { '/projects': 'это файл, а не папка' });
    await byTestId(page, 'create-project').click();
    const dialog = page.getByRole('dialog');

    await dialog.locator('input').fill('Новый');
    await page.keyboard.press('Enter');
    const alert = dialog.getByRole('alert');

    await expect(alert).toBeVisible();
    const message = await text(alert);

    expect(message.toLowerCase()).toContain('папк');
    expect(message).toContain('/projects');
    expect(message.toLowerCase()).not.toContain('файл');
  });
});

const BROKEN: Seed = {
  '/projects/a-corrupt/project.json': '{ "formatVersion": ',
  '/projects/b-newer/project.json': JSON.stringify({ formatVersion: 99 }),
  '/projects/c-io/project.json': { isDirectory: true }, // Reading a "file" that is a folder is an io error
  '/projects/d-ok/project.json': manifest('Исправный'),
};

function brokenRow(page: Page, dir: string) {
  return rows(page).filter({ hasText: dir });
}

/** A second implementation besides axe: WCAG 2.x contrast against the first opaque ancestor. */
async function contrastOf(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const parse = (color: string) => {
      const match = color.match(/[\d.]+/g)!.map(Number);

      return { r: match[0]!, g: match[1]!, b: match[2]!, a: match[3] ?? 1 };
    };

    let backgroundElement: Element | null = element;
    let background = parse('rgba(0,0,0,0)');

    while (backgroundElement) {
      background = parse(getComputedStyle(backgroundElement).backgroundColor);

      if (background.a === 1) {
        break;
      }

      backgroundElement = backgroundElement.parentElement;
    }

    const foreground = parse(getComputedStyle(element).color);
    const mix = (front: number, back: number) => front * foreground.a + back * (1 - foreground.a);
    const lum = (red: number, green: number, blue: number) => {
      const linearize = (value: number) => {
        const ratio = value / 255;

        return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
      };

      return 0.2126 * linearize(red) + 0.7152 * linearize(green) + 0.0722 * linearize(blue);
    };

    const textLuminance = lum(
      mix(foreground.r, background.r),
      mix(foreground.g, background.g),
      mix(foreground.b, background.b),
    );
    const backgroundLuminance = lum(background.r, background.g, background.b);

    return (
      (Math.max(textLuminance, backgroundLuminance) + 0.05) /
      (Math.min(textLuminance, backgroundLuminance) + 0.05)
    );
  });
}

test.describe('criteria: rows of broken projects', () => {
  test('three reasons by error code, not "damaged" for io; control: a healthy row', async ({
    page,
  }) => {
    await open(page, BROKEN);
    await expect(rows(page)).toHaveCount(4);
    const reason = async (dir: string) => text(brokenRow(page, dir).getByTestId('project-error'));

    expect(await reason('a-corrupt')).toBe(CORRUPT);
    expect(await reason('b-newer')).toBe(NEWER);
    expect(await reason('c-io')).toBe(UNREADABLE);
    expect(await reason('c-io')).not.toContain('повреждён');
    // Control: a healthy row has no reason
    await expect(
      rows(page).filter({ hasText: 'Исправный' }).getByTestId('project-error'),
    ).toHaveCount(0);
  });

  test('the title of the row and the small text under the reason are the file path', async ({
    page,
  }) => {
    await open(page, BROKEN);

    for (const dir of ['a-corrupt', 'b-newer', 'c-io']) {
      const row = brokenRow(page, dir);

      await expect(row).toHaveAttribute('title', `/projects/${dir}/project.json`);
      const locator = row.getByTestId('project-error-path');

      await expect(locator).toBeVisible();
      expect(await text(locator)).toBe(`/projects/${dir}/project.json`);
    }
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`${theme}: opacity 1, reason contrast ≥ 4.5 (axe and a manual calculation)`, async ({
      page,
    }) => {
      await open(page, BROKEN, theme);
      await expectTheme(page, theme);

      for (const dir of ['a-corrupt', 'b-newer', 'c-io']) {
        const row = brokenRow(page, dir);
        const opacities = await row.evaluate((element) => {
          const out: string[] = [];

          for (
            let index: Element | null = element;
            index && index !== document.body;
            index = index.parentElement
          ) {
            out.push(getComputedStyle(index).opacity);
          }

          return out;
        });

        expect(
          opacities.every((opacity) => opacity === '1'),
          opacities.join(','),
        ).toBe(true);
        const ratio = await contrastOf(row.getByTestId('project-error'));

        expect(ratio, `${dir} ${theme}`).toBeGreaterThanOrEqual(4.5);
        const pathRatio = await contrastOf(row.getByTestId('project-error-path'));

        expect(pathRatio, `${dir} path ${theme}`).toBeGreaterThanOrEqual(4.5);
      }

      const { results } = await axeScan(page);
      const colorContrast = results.violations.filter(
        (violation) => violation.id === 'color-contrast',
      );

      expect(
        colorContrast.flatMap((violation) =>
          violation.nodes.map((node) => JSON.stringify(node.target)),
        ),
      ).toEqual([]);
      // `axe` skips the contrast of text in a disabled button, so the reason is measured by hand above and `axe` only
      // checks for violations.
    });
  }

  test('long path: the reason is whole, the path truncated and full in title, the row no wider than the list', async ({
    page,
  }) => {
    const dir = `${'очень-длинное-имя-папки-проекта-'.repeat(6)}конец`;

    await open(page, { [`/projects/${dir}/project.json`]: '{ "formatVersion": ' });
    const row = rows(page).first();

    await expect(row.getByTestId('project-error')).toBeVisible();
    await expect(row).toHaveAttribute('title', `/projects/${dir}/project.json`);
    const measured = await row.evaluate((element) => {
      const reason = element.querySelector('[data-testid=project-error]') as HTMLElement;
      const path = element.querySelector('[data-testid=project-error-path]') as HTMLElement;
      const list = element.parentElement as HTMLElement;

      return {
        reasonClipped: reason.scrollWidth > reason.clientWidth,
        pathWidth: path.getBoundingClientRect().right,
        rowRight: element.getBoundingClientRect().right,
        listRight: list.getBoundingClientRect().right,
        docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    });

    expect(measured.reasonClipped).toBe(false);
    expect(measured.rowRight).toBeLessThanOrEqual(measured.listRight + 1);
    expect(measured.pathWidth).toBeLessThanOrEqual(measured.rowRight + 1);
    expect(measured.docOverflow).toBe(false);
  });
});
