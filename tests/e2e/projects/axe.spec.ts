import { expect, test } from '@playwright/test';
import { describeViolations, axeScan } from '@tests/e2e/design-system/support';
import {
  LANGUAGES,
  TEXT,
  THEMES,
  chooseLanguage,
  chooseTheme,
  closeSettings,
  backToProjects,
  createProject,
  drawPair,
  gotoProjects,
  openProject,
  openSettings,
  row,
  expectTheme,
} from './support';

test('control: the scanner sees a violation on the projects screen (a button without a name)', async ({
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
  test(`projects screen, ${theme} theme: no serious or critical violations`, async ({
    page,
  }, info) => {
    await gotoProjects(page);
    await createProject(page, 'Chat'); // A row of the list must be scanned too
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
    // The contrast rule must really have run on the text of the screen.
    const contrast = [...results.passes, ...results.violations].find(
      (violation) => violation.id === 'color-contrast',
    );

    expect(contrast?.nodes.length ?? 0).toBeGreaterThan(3);
    expect(blocking.length, describeViolations(blocking)).toBe(0);
  });

  test(`editor with nodes and an edge, ${theme} theme: no serious or critical violations`, async ({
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
    test(`settings dialog, ${theme} theme, language ${language}: no serious or critical violations`, async ({
      page,
    }) => {
      await gotoProjects(page);
      await openSettings(page);
      await chooseLanguage(page, language);
      await chooseTheme(page, language, theme);
      await expectTheme(page, theme);
      await expect(page.getByRole('dialog', { name: TEXT[language].settings })).toBeVisible();
      const { results, blocking } = await axeScan(page);
      // The scanner must see the window itself, so its "Done" button has to be among the checked nodes
      const isScanned = [...results.passes, ...results.violations].some((violation) =>
        violation.nodes.some((node) => JSON.stringify(node.target).includes('settings-done')),
      );

      expect(isScanned, 'the settings dialog is outside the scanned area').toBe(true);
      expect(blocking.length, describeViolations(blocking)).toBe(0);
    });
  }
}
