import { expect, test } from '@playwright/test';
import {
  LANGUAGES,
  TEXT,
  THEMES,
  axeScan,
  chooseLanguage,
  chooseTheme,
  closeSettings,
  backToProjects,
  createProject,
  describeViolations,
  drawPair,
  gotoProjects,
  openProject,
  openSettings,
  row,
  expectTheme,
} from './support';

// П3: на экранах проектов, редактора и окна настроек нет нарушений serious/critical.
// Ни одно правило и ни одна область не исключены.

test('A4 контроль: сканер видит нарушение на экране проектов (кнопка без имени)', async ({
  page,
}) => {
  await gotoProjects(page);
  await page.evaluate(() => {
    const button = document.createElement('button');

    button.id = 'axe-control';
    button.innerHTML = '<svg width="10" height="10"></svg>';
    document.querySelector('main')?.append(button);
  });
  const { blocking } = await axeScan(page);

  expect(blocking.map((violation) => violation.id)).toContain('button-name');
});

for (const theme of THEMES) {
  test(`A1: экран проектов, тема ${theme}: нет serious/critical`, async ({ page }, info) => {
    await gotoProjects(page);
    await createProject(page, 'Chat'); // непустой список: строки проекта тоже сканируются
    await backToProjects(page);
    await openSettings(page);
    await chooseTheme(page, 'en', theme);
    await closeSettings(page);
    await expectTheme(page, theme);
    await expect(row(page, 'Chat')).toHaveCount(1);
    const { results, blocking } = await axeScan(page);

    await info.attach(`axe-projects-${theme}.json`, {
      body: JSON.stringify(results.violations, null, 2),
      contentType: 'application/json',
    });
    // правило контраста действительно выполнялось на тексте экрана
    const contrast = [...results.passes, ...results.violations].find(
      (violation) => violation.id === 'color-contrast',
    );

    expect(contrast?.nodes.length ?? 0).toBeGreaterThan(3);
    expect(blocking.length, describeViolations(blocking)).toBe(0);
  });

  test(`A2: редактор с узлами и связью, тема ${theme}: нет serious/critical`, async ({
    page,
  }, info) => {
    await gotoProjects(page);
    await createProject(page, 'Chat');
    await backToProjects(page);
    await openSettings(page);
    await chooseTheme(page, 'en', theme);
    await closeSettings(page);
    await openProject(page, row(page, 'Chat'));
    await drawPair(page, 'Gateway-A', 'Billing-B');
    await expectTheme(page, theme);
    const { results, blocking } = await axeScan(page);

    await info.attach(`axe-editor-${theme}.json`, {
      body: JSON.stringify(results.violations, null, 2),
      contentType: 'application/json',
    });
    const contrast = [...results.passes, ...results.violations].find(
      (violation) => violation.id === 'color-contrast',
    );

    expect(contrast?.nodes.length ?? 0).toBeGreaterThan(10);
    expect(blocking.length, describeViolations(blocking)).toBe(0);
  });

  for (const language of LANGUAGES) {
    test(`A3: окно настроек, тема ${theme}, язык ${language}: нет serious/critical`, async ({
      page,
    }) => {
      await gotoProjects(page);
      await openSettings(page);
      await chooseLanguage(page, language);
      await chooseTheme(page, language, theme);
      await expectTheme(page, theme);
      await expect(page.getByRole('dialog', { name: TEXT[language].settings })).toBeVisible();
      const { results, blocking } = await axeScan(page);
      // сканер видит само окно: кнопка «Готово» попала в проверенные узлы
      const scanned = [...results.passes, ...results.violations].some((violation) =>
        violation.nodes.some((node) => JSON.stringify(node.target).includes('settings-done')),
      );

      expect(scanned, 'окно настроек не попало в область сканирования').toBe(true);
      expect(blocking.length, describeViolations(blocking)).toBe(0);
    });
  }
}
