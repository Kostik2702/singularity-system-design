// UX-10 (SSD-350), проверка SSD-371: ошибки по-человечески — фраза и шаг, путь в конце; «Папка недоступна» с шагом
// рядом с «Изменить папку»; читаемые строки сломанных проектов с причиной по коду ошибки и путём в title.
// Ожидания написаны по спецификации docs/ux-review/2026-12-12-ux-epic.md, раздел UX-10 (критерии 3–6) и
// Приложение A (тексты ключей errors.*, projects.*), а не по коду. Язык интерфейса — русский (тексты спеки).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { axeScan, expectTheme, rows, byTestId, type Theme } from './support';

const SNAPSHOT_KEY = 'ssd.web-storage.v1';
const URL = '/?storage=session';

type Seed = Record<string, string | { dir: true }>;

/** Снимок веб-хранилища до загрузки страницы: файлы (путь → текст) и папки ({ dir: true }). */
async function seedStorage(page: Page, entries: Seed): Promise<void> {
  await page.addInitScript(
    ([key, all]) => {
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

      for (const [path, value] of Object.entries(all as Seed)) {
        const parts = path.split('/');

        for (let i = 2; i < parts.length; i++) {
          dirs.add(parts.slice(0, i).join('/'));
        }

        if (typeof value === 'string') {
          nodes.push({ path, kind: 'file', data: b64(value) });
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

function settings(theme: Theme = 'dark') {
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

/** Тексты из Приложения A спеки (ru). */
const WRITE_STEP = 'Проверьте, что папка доступна для записи, и попробуйте ещё раз.';
const CORRUPT =
  'Файл проекта повреждён. Восстановите project.json из копии или удалите папку проекта.';
const NEWER = 'Проект создан более новой версией приложения. Обновите приложение.';
const UNREADABLE = 'Не удалось прочитать проект. Проверьте доступ к папке.';
const FOLDER_UNAVAILABLE =
  'Папка проектов недоступна: /projects. Выберите другую папку или проверьте доступ к ней.';

async function open(page: Page, entries: Seed, theme: Theme = 'dark'): Promise<void> {
  await seedStorage(page, { '/settings.json': settings(theme), ...entries });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(URL);
  await expect(byTestId(page, 'create-project')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Проекты', exact: true })).toBeVisible();
}

test.describe('UX-10 критерий 3: сбой записи — фраза, шаг, путь в конце', () => {
  test('E1+E2: создание и переименование схемы при сбое записи', async ({ page }) => {
    await open(page, { '/projects/w1/project.json': manifest('Рабочий') });
    await rows(page).filter({ hasText: 'Рабочий' }).click();
    await expect(byTestId(page, 'create-first-schema')).toBeVisible();

    await failNextWrite(page);
    await byTestId(page, 'create-first-schema').click();
    const alert = page.getByRole('alert').filter({ hasText: 'Не удалось создать схему.' });

    await expect(alert).toBeVisible();
    const created = await text(alert);

    expect(
      created.startsWith('Не удалось создать схему. ' + WRITE_STEP + ' Файл: /projects/w1/'),
    ).toBe(true);
    expect(created).toMatch(/ Файл: \/projects\/w1\/\S+\.json$/);
    expect(created).not.toMatch(/Не удалось.*Не удалось/);

    // повтор без сбоя создаёт схему; затем переименование со сбоем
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
      reason.startsWith('Не удалось переименовать схему. ' + WRITE_STEP + ' Файл: /projects/w1/'),
    ).toBe(true);
    expect(reason).toMatch(/ Файл: \/projects\/w1\/\S+\.json$/);
    expect(reason).not.toMatch(/Не удалось.*Не удалось/);
  });

  test('E3: создание проекта при сбое записи — проект не создан, текст называет папку и путь', async ({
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
    expect(message).toMatch(/: \/projects$/); // путь в конце
    expect(message).not.toMatch(/Не удалось.*Не удалось/);
    expect(message.toLowerCase()).not.toContain('файл');
  });
});

test.describe('UX-10 критерий 4: папка проектов недоступна', () => {
  test('E4: /projects — файл: текст с шагом рядом с «Изменить папку», без слова «файл»', async ({
    page,
  }) => {
    await open(page, { '/projects': 'это файл, а не папка' });
    const alert = page.getByRole('alert').filter({ hasText: 'Папка проектов недоступна' });

    await expect(alert).toBeVisible();
    expect(await text(alert)).toBe(FOLDER_UNAVAILABLE);
    expect((await text(alert)).toLowerCase()).not.toContain('файл');
    const change = page.getByRole('button', { name: 'Изменить папку' });

    await expect(change).toBeVisible();
    // «рядом / в одном блоке»: у алерта и кнопки общий ближайший блок footer
    const sameBlock = await alert.evaluate((element) => {
      const changeButton = [...document.querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === 'Изменить папку',
      );
      const block = element.closest('footer');

      return block !== null && changeButton !== undefined && block.contains(changeButton);
    });

    expect(sameBlock).toBe(true);
    // «Создать проект» остаётся активной
    await expect(byTestId(page, 'create-project')).toBeEnabled();
  });

  test('E4b: создание проекта при недоступной папке — ошибка называет папку, а не файл', async ({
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
  '/projects/c-io/project.json': { dir: true }, // чтение «файла», который папка, — ошибка io
  '/projects/d-ok/project.json': manifest('Исправный'),
};

function brokenRow(page: Page, dir: string) {
  return rows(page).filter({ hasText: dir });
}

/** Контраст двух цветов rgb(a) по WCAG 2.x; фон — первый непрозрачный предок. Вторая реализация к axe. */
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

    const L1 = lum(
      mix(foreground.r, background.r),
      mix(foreground.g, background.g),
      mix(foreground.b, background.b),
    );
    const L2 = lum(background.r, background.g, background.b);

    return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
  });
}

test.describe('UX-10 критерии 5–6: строки сломанных проектов', () => {
  test('E5: три причины по коду ошибки, не «повреждён» для io; контроль — исправная строка', async ({
    page,
  }) => {
    await open(page, BROKEN);
    await expect(rows(page)).toHaveCount(4);
    const reason = async (dir: string) => text(brokenRow(page, dir).getByTestId('project-error'));

    expect(await reason('a-corrupt')).toBe(CORRUPT);
    expect(await reason('b-newer')).toBe(NEWER);
    expect(await reason('c-io')).toBe(UNREADABLE);
    expect(await reason('c-io')).not.toContain('повреждён');
    // контроль: у исправной строки нет причины
    await expect(
      rows(page).filter({ hasText: 'Исправный' }).getByTestId('project-error'),
    ).toHaveCount(0);
  });

  test('E6: title строки и мелкий текст под причиной — путь к файлу', async ({ page }) => {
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
    test(`E5 ${theme}: непрозрачность 1, контраст причины ≥ 4.5 (axe и ручной расчёт)`, async ({
      page,
    }) => {
      await open(page, BROKEN, theme);
      await expectTheme(page, theme);

      for (const dir of ['a-corrupt', 'b-newer', 'c-io']) {
        const row = brokenRow(page, dir);
        // непрозрачность самой строки и всех предков до body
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
      // axe не меряет контраст текста внутри disabled-кнопки (замер SSD-371: 0 узлов project-error в color-contrast
      // на обеих темах), поэтому оракул контраста причины — ручной расчёт выше, axe — только «нет нарушений».
    });
  }

  test('E7: длинный путь — причина не обрезана, путь обрезан, полный путь в title, строка не шире списка', async ({
    page,
  }) => {
    const dir = 'очень-длинное-имя-папки-проекта-'.repeat(6) + 'конец';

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
