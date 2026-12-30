/// <reference lib="dom" />
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from '@playwright/test';
import {
  createProject,
  gotoProjects,
  openSheet,
  row,
  settingsDialog,
  byTestId,
} from '@tests/e2e/projects/support';

// UX-07 (SSD-347), проверка SSD-376: каркас экрана проекта. Ожидания — из критериев 1–7 спеки
// docs/ux-review/2026-12-12-ux-epic.md, раздел UX-07; тексты — локаль en (язык по умолчанию стенда).

const BACK = 'Back to projects';
const SCHEMA_BUTTONS = ['btn-undo', 'btn-redo', 'btn-save', 'btn-export'];

function header(page: Page) {
  return page.getByRole('banner');
}

async function setDelay(page: Page, ms: number): Promise<void> {
  await page.evaluate(
    (value) =>
      (window as unknown as { __SSD_TEST__: { setDelay(ms: number): void } }).__SSD_TEST__.setDelay(
        value,
      ),
    ms,
  );
}

/** Шапка → список проектов (кнопкой проекта в шапке; в пустом проекте имя «К проектам» у двух кнопок). */
async function toList(page: Page): Promise<void> {
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'create-project')).toBeVisible();
}

/** Считает появления [role=tooltip] за `ms` миллисекунд (наблюдатель DOM, не одна выборка). */
async function tooltipsDuring(page: Page, ms: number): Promise<number> {
  return page.evaluate(
    (wait) =>
      new Promise<number>((resolve) => {
        let seen = document.querySelectorAll('[role=tooltip]').length;
        const observer = new MutationObserver(() => {
          seen = Math.max(seen, document.querySelectorAll('[role=tooltip]').length);
        });

        observer.observe(document.body, { childList: true, subtree: true });
        setTimeout(() => {
          observer.disconnect();
          resolve(Math.max(seen, document.querySelectorAll('[role=tooltip]').length));
        }, wait);
      }),
    ms,
  );
}

/** Табом до кнопки с testid (не более 40 шагов); фокус приходит с клавиатуры. */
async function tabTo(page: Page, testid: string): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press('Tab');
    const id = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));

    if (id === testid) {
      return;
    }
  }

  throw new Error(`Tab не дошёл до ${testid}`);
}

test.describe('UX-07 каркас экрана проекта', () => {
  test('PF1 (кр. 1 +): пустой проект — шапка с именем проекта, «Настройки» открывает настройки', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Empty');
    await expect(header(page)).toBeVisible();
    await expect(header(page).getByTestId('btn-back')).toContainText('Frame-Empty');
    await expect(header(page).getByTestId('btn-back')).toBeVisible();
    await header(page).getByTestId('btn-settings').click();
    await expect(settingsDialog(page)).toBeVisible();
  });

  test('PF1− (кр. 1 −): пустой проект — Undo/Redo/Save/Export отсутствуют; контроль: со схемой они есть', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-NoButtons');

    for (const id of SCHEMA_BUTTONS) {
      await expect(byTestId(page, id)).toHaveCount(0);
    }

    await openSheet(page); // контроль поиска: тот же запрос находит кнопки, когда схема открыта

    for (const id of SCHEMA_BUTTONS) {
      await expect(byTestId(page, id)).toHaveCount(1);
    }
  });

  test('PF2 (кр. 2): удалить все схемы — шапка остаётся, кнопки схемы исчезают', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Delete');
    await openSheet(page);
    await expect(byTestId(page, 'btn-save')).toHaveCount(1);
    await byTestId(page, 'schema-item').hover();
    await byTestId(page, 'schema-item').getByRole('button', { name: 'Delete diagram' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
    await expect(header(page)).toBeVisible();
    await expect(header(page).getByTestId('btn-back')).toContainText('Frame-Delete');
    await expect(header(page).getByTestId('btn-settings')).toBeVisible();
    await expect(byTestId(page, 'btn-save')).toHaveCount(0);
  });

  test('PF3 (кр. 3): setDelay(1500) — «Opening the project…», шапка с «К проектам» и «Настройки»', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Slow');
    await toList(page);
    await setDelay(page, 1500);
    await row(page, 'Frame-Slow').click();
    await expect(page.getByText('Opening the project…')).toBeVisible();
    await expect(page.getByText('Opening the diagram…')).toHaveCount(0);
    await expect(header(page)).toBeVisible();
    await expect(header(page).getByRole('button', { name: BACK })).toBeVisible();
    await expect(header(page).getByTestId('btn-settings')).toBeVisible();
    // негатив: текст загрузки уходит, когда проект прочитан
    await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty', {
      timeout: 15_000,
    });
    await expect(page.getByText('Opening the project…')).toHaveCount(0);
  });

  test('PF4 (кр. 4): нет шеврона, есть стрелка «назад»; кнопку находит роль с именем «К проектам»', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Arrow');
    await openSheet(page);
    await expect(header(page).locator('svg[data-icon=chevron-down]')).toHaveCount(0);
    // контроль поиска по data-icon: в шапке находится значок настроек
    await expect(header(page).locator('svg[data-icon=settings]')).toHaveCount(1);
    await expect(byTestId(page, 'btn-back').locator('svg[data-icon=arrow-left]')).toHaveCount(1);
    await expect(byTestId(page, 'btn-back').locator('svg[data-icon=arrow-left]')).toBeVisible();
    const back = page.getByRole('button', { name: BACK });

    await expect(back).toHaveCount(1);
    await expect(back).toHaveAttribute('data-testid', 'btn-back');
    await back.click();
    await expect(byTestId(page, 'create-project')).toBeVisible();
  });

  for (const withSchema of [false, true]) {
    test(`PF5 (кр. 5): Enter на строке проекта (${withSchema ? 'со схемой' : 'пустой'}) — фокус на кнопке проекта`, async ({
      page,
    }) => {
      await gotoProjects(page);
      await createProject(page, 'Frame-Focus');

      if (withSchema) {
        await openSheet(page);
      }

      await toList(page);
      await row(page, 'Frame-Focus').focus();
      await page.keyboard.press('Enter');
      await expect(header(page)).toBeVisible();
      await expect(byTestId(page, 'create-project')).toHaveCount(0);
      await expect
        .poll(() =>
          page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? 'BODY'),
        )
        .toBe('btn-back');
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
    });
  }

  const RULES = ['page-has-heading-one', 'landmark-complementary-is-top-level'];

  async function scanStructure(page: Page) {
    const report = await new AxeBuilder({ page }).withRules(RULES).analyze();
    const ran = [...report.passes, ...report.violations, ...report.incomplete].map(
      (violation) => violation.id,
    );

    return { violations: report.violations.map((violation) => violation.id), ran };
  }

  async function expectAsidesNamed(page: Page, min: number) {
    const asides = page.locator('aside');

    expect(await asides.count()).toBeGreaterThanOrEqual(min);
    await expect(page.locator('aside:not([aria-label])')).toHaveCount(0);

    for (const locator of await asides.all()) {
      expect((await locator.getAttribute('aria-label'))?.trim()).toBeTruthy();
    }
  }

  test('PF6a (кр. 6): экран проектов — один h1, правила структуры без нарушений', async ({
    page,
  }) => {
    await gotoProjects(page);
    await expect(page.locator('h1')).toHaveCount(1);
    const structure = await scanStructure(page);

    expect(structure.ran).toContain('page-has-heading-one');
    expect(structure.violations).toEqual([]);
  });

  test('PF6b (кр. 6): пустой проект — один h1, обе aside... (левая) с именем, нет нарушений', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Axe');
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('h1')).toHaveText('Frame-Axe');
    await expectAsidesNamed(page, 1);
    await expect(page.getByRole('complementary', { name: 'Project diagrams' })).toHaveCount(1);
    const structure = await scanStructure(page);

    expect(structure.ran).toContain('page-has-heading-one');
    expect(structure.violations).toEqual([]);
  });

  test('PF6c (кр. 6): редактор со схемой — один h1 с именем схемы и проекта, обе aside с именами', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Axe2');
    await openSheet(page);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('h1')).toContainText('Frame-Axe2');
    await expectAsidesNamed(page, 2);
    await expect(page.getByRole('complementary', { name: 'Project diagrams' })).toHaveCount(1);
    await expect(page.getByRole('complementary', { name: 'Properties' })).toHaveCount(1);
    const structure = await scanStructure(page);

    expect(structure.ran).toEqual(expect.arrayContaining(RULES));
    expect(structure.violations).toEqual([]);
  });

  test('PF6− контроль сканера: страница без h1 даёт нарушение page-has-heading-one', async ({
    page,
  }) => {
    await gotoProjects(page);
    await page.evaluate(() =>
      document.querySelectorAll('h1').forEach((element) => element.remove()),
    );
    const structure = await scanStructure(page);

    expect(structure.violations).toContain('page-has-heading-one');
  });

  for (const close of ['Escape', 'Done-keyboard'] as const) {
    test(`PF7 (кр. 7): «Настройки» с клавиатуры, закрыть ${close} — подсказки нет 1 с; наведение показывает`, async ({
      page,
    }) => {
      await gotoProjects(page);
      await createProject(page, 'Frame-Tip');
      await openSheet(page);
      await tabTo(page, 'btn-settings');
      await page.keyboard.press('Enter');
      await expect(settingsDialog(page)).toBeVisible();

      if (close === 'Escape') {
        await page.keyboard.press('Escape');
      } else {
        await byTestId(page, 'settings-done').focus();
        await page.keyboard.press('Enter');
      }

      await expect(settingsDialog(page)).toBeHidden();
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')))
        .toBe('btn-settings');
      expect(await tooltipsDuring(page, 1000)).toBe(0);
      await byTestId(page, 'btn-settings').hover();
      await expect(page.getByRole('tooltip')).toHaveText('Settings');
    });
  }

  test('PF7+ (кр. 7): Tab на «Настройки» показывает подсказку, как раньше', async ({ page }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-TabTip');
    await openSheet(page);
    await tabTo(page, 'btn-settings');
    await expect(page.getByRole('tooltip')).toHaveText('Settings');
  });

  // Повторная проверка после правки C5: Enter и Space по btn-back гасятся только в первые 400 мс после автофокуса.
  async function pastGrace(page: Page): Promise<void> {
    // явное ожидание больше окна 400 мс: проверяется именно граница окна, а не время отклика
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 700)));
  }

  test('PF8a (окно 400 мс, −): Enter по btn-back позже окна уводит на список', async ({ page }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Late');
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')))
      .toBe('btn-back');
    await pastGrace(page);
    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'create-project')).toBeVisible();
  });

  test('PF8b (окно 400 мс, −): клик по btn-back сразу после открытия уводит на список', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Click');
    await byTestId(page, 'btn-back').click();
    await expect(byTestId(page, 'create-project')).toBeVisible();
  });

  test('PF8c (окно 400 мс, −): Space по btn-back позже окна уводит на список', async ({ page }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Space');
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')))
      .toBe('btn-back');
    await pastGrace(page);
    await page.keyboard.press('Space');
    await expect(byTestId(page, 'create-project')).toBeVisible();
  });
});
