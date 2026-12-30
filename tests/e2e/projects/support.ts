/// <reference lib="dom" />
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import {
  blank,
  connect,
  nodeByName,
  nodes,
  edges,
  place,
  byTestId,
} from '@tests/e2e/editor/support';

export { blank, connect, nodeByName, nodes, edges, place, byTestId };

/** Here storage and settings survive `page.reload()`. */
export const PERSIST_URL = '/?storage=session';

export type Language = 'en' | 'ru' | 'uk';
export const LANGUAGES: Language[] = ['en', 'ru', 'uk'];
export type Theme = 'dark' | 'light';
export const THEMES: Theme[] = ['dark', 'light'];

/** Written by hand from the spec and the translation files; each text tells a language from the other two. */
export const TEXT: Record<
  Language,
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
    languageName: string;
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
    languageName: 'English',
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
    languageName: 'Русский',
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
    languageName: 'Українська',
  },
};

export function rows(page: Page): Locator {
  return byTestId(page, 'project-row');
}

export function row(page: Page, name: string): Locator {
  return rows(page).filter({ hasText: name });
}

export function settingsDialog(page: Page): Locator {
  return byTestId(page, 'settings-dialog');
}

export function languageBox(page: Page): Locator {
  return byTestId(page, 'settings-language');
}

export function themeGroup(page: Page): Locator {
  return byTestId(page, 'settings-theme');
}

export function autosaveSwitch(page: Page): Locator {
  return byTestId(page, 'settings-autosave');
}

export async function gotoProjects(page: Page, url = PERSIST_URL): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  await expect(byTestId(page, 'create-project')).toBeVisible();
}

/** A new project opens by itself, so this ends in its empty editor; go back with `backToProjects` to get the list. */
export async function createProject(page: Page, name: string): Promise<void> {
  await byTestId(page, 'create-project').click();
  await page.getByRole('dialog').locator('input').fill(name);
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
  await expect(byTestId(page, 'create-project')).toHaveCount(0);
}

export async function openProject(page: Page, rowLocator: Locator): Promise<void> {
  await rowLocator.click();
  await openSheet(page);
}

export async function openSheet(page: Page): Promise<void> {
  await expect(
    byTestId(page, 'title-block').or(byTestId(page, 'create-first-schema')),
  ).toBeVisible();

  const isFirstOffered = await byTestId(page, 'create-first-schema').isVisible();

  if (isFirstOffered) {
    await byTestId(page, 'create-first-schema').click();
  }

  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(byTestId(page, 'canvas')).toBeVisible();
  const active = byTestId(page, 'schema-item').and(page.locator('[data-active=true]'));

  await expect(active).toHaveCount(1);
}

export async function drawPair(page: Page, left: string, right: string): Promise<void> {
  const nodeA = await place(page, { type: 'client', name: left, x: 120, y: 140 });
  const noteBox = await place(page, { type: 'service', name: right, x: 480, y: 140 });

  await connect(page, { node: nodeA, side: 'right' }, { node: noteBox, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
}

export async function backToProjects(page: Page, language: Language = 'en'): Promise<void> {
  // An empty project has two "Back to projects" buttons; the header one is taken.
  await page.getByRole('banner').getByRole('button', { name: TEXT[language].back }).click();
  await expect(byTestId(page, 'create-project')).toBeVisible();
}

export async function openSettings(page: Page, language: Language = 'en'): Promise<void> {
  await page.getByRole('button', { name: TEXT[language].settings, exact: true }).click();
  await expect(settingsDialog(page)).toBeVisible();
}

export async function closeSettings(page: Page): Promise<void> {
  await byTestId(page, 'settings-done').click();
  await expect(settingsDialog(page)).toBeHidden();
}

/** Names of languages are not translated. */
export async function chooseLanguage(page: Page, language: Language): Promise<void> {
  await languageBox(page).click();
  await page.getByRole('option', { name: TEXT[language].languageName, exact: true }).click();
}

export async function chooseTheme(
  page: Page,
  language: Language,
  theme: Theme | 'system',
): Promise<void> {
  const labels: Record<Theme | 'system', string> = {
    dark: TEXT[language].themeDark,
    light: TEXT[language].themeLight,
    system: TEXT[language].themeSystem,
  };
  const label = labels[theme];

  await themeGroup(page).getByRole('radio', { name: label, exact: true }).click();
}

export function themeAttribute(page: Page): Promise<string | null> {
  return page.evaluate(() => document.documentElement.getAttribute('data-theme'));
}

/**
 * The colour really seen: the first shown element under #root with an opaque background, as the editor wraps it in a
 * `display: contents` element.
 */
export function appBackground(page: Page): Promise<string> {
  return page.evaluate(() => {
    const isOpaque = (color: string): boolean =>
      color !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(color);
    const find = (element: Element): string | null => {
      const computed = getComputedStyle(element);

      if (computed.display === 'none') {
        return null;
      }

      if (isOpaque(computed.backgroundColor)) {
        return computed.backgroundColor;
      }

      for (const child of Array.from(element.children)) {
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
  await expect.poll(() => themeAttribute(page)).toBe(theme);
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

export function schemaText(id: string, name: string): string {
  return JSON.stringify(
    {
      formatVersion: 1,
      id,
      kind: 'architecture',
      name,
      nodes: [{ id: 'n_1', type: 'service', name: `Узел ${name}` }],
      edges: [],
      layout: { nodes: { n_1: { x: 120, y: 120 } }, edges: {} },
    },
    null,
    2,
  );
}
