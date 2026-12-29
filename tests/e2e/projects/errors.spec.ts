// UX-10 (SSD-350), проверка SSD-371: ошибки по-человечески — фраза и шаг, путь в конце; «Папка недоступна» с шагом
// рядом с «Изменить папку»; читаемые строки сломанных проектов с причиной по коду ошибки и путём в title.
// Ожидания написаны по спецификации docs/ux-review/2026-12-12-ux-epic.md, раздел UX-10 (критерии 3–6) и
// Приложение A (тексты ключей errors.*, projects.*), а не по коду. Язык интерфейса — русский (тексты спеки).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { axeScan, expectTheme, rows, tid, type Theme } from './support';

const SNAPSHOT_KEY = 'ssd.web-storage.v1';
const URL = '/?storage=session';

type Seed = Record<string, string | { dir: true }>;

/** Снимок веб-хранилища до загрузки страницы: файлы (путь → текст) и папки ({ dir: true }). */
async function seed(page: Page, entries: Seed): Promise<void> {
  await page.addInitScript(
    ([key, all]) => {
      if (sessionStorage.getItem(key as string)) {
        return;
      }

      const b64 = (text: string) => {
        let bin = '';

        for (const b of new TextEncoder().encode(text)) {
          bin += String.fromCharCode(b);
        }

        return btoa(bin);
      };

      const dirs = new Set<string>();
      const nodes: { path: string; kind: string; data?: string }[] = [];

      for (const [p, v] of Object.entries(all as Seed)) {
        const parts = p.split('/');

        for (let i = 2; i < parts.length; i++) {
          dirs.add(parts.slice(0, i).join('/'));
        }

        if (typeof v === 'string') {
          nodes.push({ path: p, kind: 'file', data: b64(v) });
        } else {
          dirs.add(p);
        }
      }

      const out = [...[...dirs].map((d) => ({ path: d, kind: 'dir' })), ...nodes];

      sessionStorage.setItem(key as string, JSON.stringify({ version: 1, nodes: out }));
    },
    [SNAPSHOT_KEY, entries] as const,
  );
}

const settings = (theme: Theme = 'dark') =>
  JSON.stringify({ formatVersion: 1, language: 'ru', theme, autosave: true, projectsRoot: null });

const manifest = (name: string) =>
  JSON.stringify({
    formatVersion: 1,
    id: 'prj_ok1',
    name,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    schemas: [],
  });

const failNextWrite = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __SSD_TEST__: { failNextWrite(): void } }).__SSD_TEST__.failNextWrite(),
  );

const text = async (l: Locator) => ((await l.textContent()) ?? '').replace(/\s+/g, ' ').trim();

/** Тексты из Приложения A спеки (ru). */
const WRITE_STEP = 'Проверьте, что папка доступна для записи, и попробуйте ещё раз.';
const CORRUPT =
  'Файл проекта повреждён. Восстановите project.json из копии или удалите папку проекта.';
const NEWER = 'Проект создан более новой версией приложения. Обновите приложение.';
const UNREADABLE = 'Не удалось прочитать проект. Проверьте доступ к папке.';
const FOLDER_UNAVAILABLE =
  'Папка проектов недоступна: /projects. Выберите другую папку или проверьте доступ к ней.';

async function open(page: Page, entries: Seed, theme: Theme = 'dark'): Promise<void> {
  await seed(page, { '/settings.json': settings(theme), ...entries });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(URL);
  await expect(tid(page, 'create-project')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Проекты', exact: true })).toBeVisible();
}

test.describe('UX-10 критерий 3: сбой записи — фраза, шаг, путь в конце', () => {
  test('E1+E2: создание и переименование схемы при сбое записи', async ({ page }) => {
    await open(page, { '/projects/w1/project.json': manifest('Рабочий') });
    await rows(page).filter({ hasText: 'Рабочий' }).click();
    await expect(tid(page, 'create-first-schema')).toBeVisible();

    await failNextWrite(page);
    await tid(page, 'create-first-schema').click();
    const alert = page.getByRole('alert').filter({ hasText: 'Не удалось создать схему.' });

    await expect(alert).toBeVisible();
    const created = await text(alert);

    expect(
      created.startsWith('Не удалось создать схему. ' + WRITE_STEP + ' Файл: /projects/w1/'),
    ).toBe(true);
    expect(created).toMatch(/ Файл: \/projects\/w1\/\S+\.json$/);
    expect(created).not.toMatch(/Не удалось.*Не удалось/);

    // повтор без сбоя создаёт схему; затем переименование со сбоем
    await tid(page, 'create-first-schema').click();
    await expect(tid(page, 'title-block')).toBeVisible();
    const item = tid(page, 'schema-item').first();

    await item.hover();
    await item.getByRole('button', { name: 'Переименовать' }).click();
    const box = page.getByRole('textbox').first();

    await box.fill('Новое имя');
    await failNextWrite(page);
    await page.keyboard.press('Enter');
    const renamed = page.getByRole('alert').filter({ hasText: 'Не удалось переименовать схему.' });

    await expect(renamed).toBeVisible();
    const r = await text(renamed);

    expect(
      r.startsWith('Не удалось переименовать схему. ' + WRITE_STEP + ' Файл: /projects/w1/'),
    ).toBe(true);
    expect(r).toMatch(/ Файл: \/projects\/w1\/\S+\.json$/);
    expect(r).not.toMatch(/Не удалось.*Не удалось/);
  });

  test('E3: создание проекта при сбое записи — проект не создан, текст называет папку и путь', async ({
    page,
  }) => {
    await open(page, {});
    await tid(page, 'create-project').click();
    const dialog = page.getByRole('dialog');

    await dialog.locator('input').fill('Обречённый');
    await failNextWrite(page);
    await page.keyboard.press('Enter');
    const alert = dialog.getByRole('alert');

    await expect(alert).toBeVisible();
    const a = await text(alert);

    expect(
      a.startsWith(
        'Не удалось создать проект. Проверьте, что папка проектов доступна для записи, и попробуйте ещё раз.',
      ),
    ).toBe(true);
    expect(a).toMatch(/: \/projects$/); // путь в конце
    expect(a).not.toMatch(/Не удалось.*Не удалось/);
    expect(a.toLowerCase()).not.toContain('файл');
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
    const sameBlock = await alert.evaluate((el) => {
      const btn = [...document.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === 'Изменить папку',
      );
      const block = el.closest('footer');

      return block !== null && btn !== undefined && block.contains(btn);
    });

    expect(sameBlock).toBe(true);
    // «Создать проект» остаётся активной
    await expect(tid(page, 'create-project')).toBeEnabled();
  });

  test('E4b: создание проекта при недоступной папке — ошибка называет папку, а не файл', async ({
    page,
  }) => {
    await open(page, { '/projects': 'это файл, а не папка' });
    await tid(page, 'create-project').click();
    const dialog = page.getByRole('dialog');

    await dialog.locator('input').fill('Новый');
    await page.keyboard.press('Enter');
    const alert = dialog.getByRole('alert');

    await expect(alert).toBeVisible();
    const a = await text(alert);

    expect(a.toLowerCase()).toContain('папк');
    expect(a).toContain('/projects');
    expect(a.toLowerCase()).not.toContain('файл');
  });
});

const BROKEN: Seed = {
  '/projects/a-corrupt/project.json': '{ "formatVersion": ',
  '/projects/b-newer/project.json': JSON.stringify({ formatVersion: 99 }),
  '/projects/c-io/project.json': { dir: true }, // чтение «файла», который папка, — ошибка io
  '/projects/d-ok/project.json': manifest('Исправный'),
};

const brokenRow = (page: Page, dir: string) => rows(page).filter({ hasText: dir });

/** Контраст двух цветов rgb(a) по WCAG 2.x; фон — первый непрозрачный предок. Вторая реализация к axe. */
async function contrastOf(l: Locator): Promise<number> {
  return l.evaluate((el) => {
    const parse = (c: string) => {
      const m = c.match(/[\d.]+/g)!.map(Number);

      return { r: m[0]!, g: m[1]!, b: m[2]!, a: m[3] ?? 1 };
    };

    let bgEl: Element | null = el;
    let bg = parse('rgba(0,0,0,0)');

    while (bgEl) {
      bg = parse(getComputedStyle(bgEl).backgroundColor);

      if (bg.a === 1) {
        break;
      }

      bgEl = bgEl.parentElement;
    }

    const fg = parse(getComputedStyle(el).color);
    const mix = (f: number, b: number) => f * fg.a + b * (1 - fg.a);
    const lum = (r: number, g: number, b: number) => {
      const ch = (v: number) => {
        const s = v / 255;

        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };

      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
    };

    const L1 = lum(mix(fg.r, bg.r), mix(fg.g, bg.g), mix(fg.b, bg.b));
    const L2 = lum(bg.r, bg.g, bg.b);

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
      const r = brokenRow(page, dir);

      await expect(r).toHaveAttribute('title', `/projects/${dir}/project.json`);
      const p = r.getByTestId('project-error-path');

      await expect(p).toBeVisible();
      expect(await text(p)).toBe(`/projects/${dir}/project.json`);
    }
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`E5 ${theme}: непрозрачность 1, контраст причины ≥ 4.5 (axe и ручной расчёт)`, async ({
      page,
    }) => {
      await open(page, BROKEN, theme);
      await expectTheme(page, theme);

      for (const dir of ['a-corrupt', 'b-newer', 'c-io']) {
        const r = brokenRow(page, dir);
        // непрозрачность самой строки и всех предков до body
        const opacities = await r.evaluate((el) => {
          const out: string[] = [];

          for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
            out.push(getComputedStyle(e).opacity);
          }

          return out;
        });

        expect(
          opacities.every((o) => o === '1'),
          opacities.join(','),
        ).toBe(true);
        const ratio = await contrastOf(r.getByTestId('project-error'));

        expect(ratio, `${dir} ${theme}`).toBeGreaterThanOrEqual(4.5);
        const pathRatio = await contrastOf(r.getByTestId('project-error-path'));

        expect(pathRatio, `${dir} path ${theme}`).toBeGreaterThanOrEqual(4.5);
      }

      const { results } = await axeScan(page);
      const cc = results.violations.filter((v) => v.id === 'color-contrast');

      expect(cc.flatMap((v) => v.nodes.map((n) => JSON.stringify(n.target)))).toEqual([]);
      // axe не меряет контраст текста внутри disabled-кнопки (замер SSD-371: 0 узлов project-error в color-contrast
      // на обеих темах), поэтому оракул контраста причины — ручной расчёт выше, axe — только «нет нарушений».
    });
  }

  test('E7: длинный путь — причина не обрезана, путь обрезан, полный путь в title, строка не шире списка', async ({
    page,
  }) => {
    const dir = 'очень-длинное-имя-папки-проекта-'.repeat(6) + 'конец';

    await open(page, { [`/projects/${dir}/project.json`]: '{ "formatVersion": ' });
    const r = rows(page).first();

    await expect(r.getByTestId('project-error')).toBeVisible();
    await expect(r).toHaveAttribute('title', `/projects/${dir}/project.json`);
    const m = await r.evaluate((el) => {
      const reason = el.querySelector('[data-testid=project-error]') as HTMLElement;
      const path = el.querySelector('[data-testid=project-error-path]') as HTMLElement;
      const list = el.parentElement as HTMLElement;

      return {
        reasonClipped: reason.scrollWidth > reason.clientWidth,
        pathWidth: path.getBoundingClientRect().right,
        rowRight: el.getBoundingClientRect().right,
        listRight: list.getBoundingClientRect().right,
        docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    });

    expect(m.reasonClipped).toBe(false);
    expect(m.rowRight).toBeLessThanOrEqual(m.listRight + 1);
    expect(m.pathWidth).toBeLessThanOrEqual(m.rowRight + 1);
    expect(m.docOverflow).toBe(false);
  });
});
