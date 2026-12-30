/// <reference lib="dom" />
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { blank, connect, nodeByName, nodes, edges, place, tid } from '@tests/e2e/editor/support';

export { blank, connect, nodeByName, nodes, edges, place, tid };

/** Адрес веб-сборки, где хранилище (и настройки) переживает `page.reload()`. */
export const PERSIST_URL = '/?storage=session';

export type Lang = 'en' | 'ru' | 'uk';
export const LANGS: Lang[] = ['en', 'ru', 'uk'];
export type Theme = 'dark' | 'light';
export const THEMES: Theme[] = ['dark', 'light'];

/** Надписи, написаны руками по спецификации и файлам переводов; каждая отличает язык от двух остальных. */
export const TEXT: Record<
  Lang,
  {
    projectsTitle: string;
    newProject: string;
    settings: string;
    language: string;
    theme: string;
    themeDark: string;
    themeLight: string;
    themeSystem: string;
    autosave: string;
    done: string;
    back: string;
    diagrams: string;
    newDiagram: string;
    nameLabel: string;
    langName: string;
  }
> = {
  en: {
    projectsTitle: 'Projects',
    newProject: 'New project',
    settings: 'Settings',
    language: 'Language',
    theme: 'Theme',
    themeDark: 'Dark',
    themeLight: 'Light',
    themeSystem: 'Match system',
    autosave: 'Autosave',
    done: 'Done',
    back: 'Back to projects',
    diagrams: 'Diagrams',
    newDiagram: 'New diagram',
    nameLabel: 'Project name',
    langName: 'English',
  },
  ru: {
    projectsTitle: 'Проекты',
    newProject: 'Создать проект',
    settings: 'Настройки',
    language: 'Язык',
    theme: 'Тема',
    themeDark: 'Тёмная',
    themeLight: 'Светлая',
    themeSystem: 'Как в системе',
    autosave: 'Автосохранение',
    done: 'Готово',
    back: 'К проектам',
    diagrams: 'Схемы',
    newDiagram: 'Создать схему',
    nameLabel: 'Название проекта',
    langName: 'Русский',
  },
  uk: {
    projectsTitle: 'Проєкти',
    newProject: 'Створити проєкт',
    settings: 'Налаштування',
    language: 'Мова',
    theme: 'Тема',
    themeDark: 'Темна',
    themeLight: 'Світла',
    themeSystem: 'Як у системі',
    autosave: 'Автозбереження',
    done: 'Готово',
    back: 'До проєктів',
    diagrams: 'Схеми',
    newDiagram: 'Створити схему',
    nameLabel: 'Назва проєкту',
    langName: 'Українська',
  },
};

export function rows(page: Page): Locator {
  return tid(page, 'project-row');
}

export function row(page: Page, name: string): Locator {
  return rows(page).filter({ hasText: name });
}

export function settingsDialog(page: Page): Locator {
  return tid(page, 'settings-dialog');
}

export function langBox(page: Page): Locator {
  return tid(page, 'settings-language');
}

export function themeGroup(page: Page): Locator {
  return tid(page, 'settings-theme');
}

export function autosaveSwitch(page: Page): Locator {
  return tid(page, 'settings-autosave');
}

export async function gotoProjects(page: Page, url = PERSIST_URL): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  await expect(tid(page, 'create-project')).toBeVisible();
}

/**
 * Создаёт проект через окно «New project» (Enter в поле). Новый проект открывается сам (A-12, SSD-348):
 * хелпер ждёт редактор этого проекта без схем, экрана проектов уже нет. Сценарий, которому нужен список,
 * возвращается к нему явно — `backToProjects`.
 */
export async function createProject(page: Page, name: string): Promise<void> {
  await tid(page, 'create-project').click();
  await page.getByRole('dialog').locator('input').fill(name);
  await page.keyboard.press('Enter');
  await expect(tid(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
  await expect(tid(page, 'create-project')).toHaveCount(0);
}

/** Открывает проект строкой списка; если в нём нет схем — создаёт первую. Ждёт лист. */
export async function openProject(page: Page, rowLocator: Locator): Promise<void> {
  await rowLocator.click();
  await openSheet(page);
}

/** В уже открытом проекте: ждёт лист; если схем нет — создаёт первую. */
export async function openSheet(page: Page): Promise<void> {
  await expect(tid(page, 'title-block').or(tid(page, 'create-first-schema'))).toBeVisible();

  if (await tid(page, 'create-first-schema').isVisible()) {
    await tid(page, 'create-first-schema').click();
  }

  await expect(tid(page, 'title-block')).toBeVisible();
  await expect(tid(page, 'canvas')).toBeVisible();
  const active = tid(page, 'schema-item').and(page.locator('[data-active=true]'));

  await expect(active).toHaveCount(1);
}

/** Два узла с именами и связь между ними; ждёт, пока связь появится на листе. */
export async function drawPair(page: Page, left: string, right: string): Promise<void> {
  const na = await place(page, 'client', 120, 140, left);
  const nb = await place(page, 'service', 480, 140, right);

  await connect(page, na, 'right', nb, 'left');
  await expect(edges(page)).toHaveCount(1);
}

export async function backToProjects(page: Page, lang: Lang = 'en'): Promise<void> {
  // UX-07: в пустом проекте имя «К проектам» у двух кнопок (шапка и пустое состояние) — берём кнопку шапки.
  await page.getByRole('banner').getByRole('button', { name: TEXT[lang].back }).click();
  await expect(tid(page, 'create-project')).toBeVisible();
}

export async function openSettings(page: Page, lang: Lang = 'en'): Promise<void> {
  await page.getByRole('button', { name: TEXT[lang].settings, exact: true }).click();
  await expect(settingsDialog(page)).toBeVisible();
}

export async function closeSettings(page: Page): Promise<void> {
  await tid(page, 'settings-done').click();
  await expect(settingsDialog(page)).toBeHidden();
}

/** Выбирает язык в выпадающем списке окна настроек (названия языков не переводятся). */
export async function chooseLanguage(page: Page, lang: Lang): Promise<void> {
  await langBox(page).click();
  await page.getByRole('option', { name: TEXT[lang].langName, exact: true }).click();
}

export async function chooseTheme(page: Page, lang: Lang, theme: Theme | 'system'): Promise<void> {
  const labels: Record<Theme | 'system', string> = {
    dark: TEXT[lang].themeDark,
    light: TEXT[lang].themeLight,
    system: TEXT[lang].themeSystem,
  };
  const label = labels[theme];

  await themeGroup(page).getByRole('radio', { name: label, exact: true }).click();
}

/** Признак темы на документе. */
export function themeAttr(page: Page): Promise<string | null> {
  return page.evaluate(() => document.documentElement.getAttribute('data-theme'));
}

/**
 * Фактический цвет фона корня экрана: тема видна глазом, а не только атрибутом.
 * Корень экрана не обязан быть прямым потомком #root: в редакторе над ним стоит обёртка
 * `display: contents` без своего фона. Поэтому обход вглубь от #root берёт первый
 * показанный элемент с непрозрачным фоном и не опирается на firstElementChild.
 */
export function appBackground(page: Page): Promise<string> {
  return page.evaluate(() => {
    const isOpaque = (color: string): boolean =>
      color !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(color);
    const find = (el: Element): string | null => {
      const cs = getComputedStyle(el);

      if (cs.display === 'none') {
        return null;
      }

      if (isOpaque(cs.backgroundColor)) {
        return cs.backgroundColor;
      }

      for (const child of Array.from(el.children)) {
        const found = find(child);

        if (found) {
          return found;
        }
      }

      return null;
    };

    const root = document.querySelector('#root');

    return (root && find(root)) ?? getComputedStyle(document.body).backgroundColor;
  });
}

export async function expectTheme(page: Page, theme: Theme): Promise<void> {
  await expect.poll(() => themeAttr(page)).toBe(theme);
}

export async function axeScan(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );

  return { results, blocking };
}

export function describeViolations(
  violations: { id: string; impact?: string | null; nodes: { target: unknown }[] }[],
): string {
  return violations
    .map(
      (violation) =>
        `${violation.impact} ${violation.id}: ${violation.nodes.map((node) => JSON.stringify(node.target)).join(' ; ')}`,
    )
    .join('\n');
}
