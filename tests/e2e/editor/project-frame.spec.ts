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

// The frame of the project screen. The texts are those of the en locale, the default one.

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

/** By the project button of the header: in an empty project two buttons share the name of the back button. */
async function toList(page: Page): Promise<void> {
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'create-project')).toBeVisible();
}

/** Watched by a DOM observer, one snapshot could miss a tooltip. */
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

/** The focus has to arrive by keyboard. */
async function tabTo(page: Page, testid: string): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press('Tab');
    const id = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));

    if (id === testid) {
      return;
    }
  }

  throw new Error(`Tab did not reach ${testid}`);
}

test.describe('project screen frame', () => {
  test('(+): an empty project has a header with the project name, "Settings" opens the settings', async ({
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

  test('(−): an empty project has no Undo/Redo/Save/Export; control: with a schema they are there', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-NoButtons');

    for (const id of SCHEMA_BUTTONS) {
      await expect(byTestId(page, id)).toHaveCount(0);
    }

    await openSheet(page); // Control of the query: it finds the buttons once a diagram is open.

    for (const id of SCHEMA_BUTTONS) {
      await expect(byTestId(page, id)).toHaveCount(1);
    }
  });

  test('deleting all schemas keeps the header, the schema buttons disappear', async ({ page }) => {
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

  test('setDelay(1500): "Opening the project…", a header with "Back to projects" and "Settings"', async ({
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
    // The loading text goes away when the project has been read.
    await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty', {
      timeout: 15_000,
    });
    await expect(page.getByText('Opening the project…')).toHaveCount(0);
  });

  test('no chevron, there is a "back" arrow; the button is found by role with the name "Back to projects"', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Arrow');
    await openSheet(page);
    await expect(header(page).locator('svg[data-icon=chevron-down]')).toHaveCount(0);
    // Control of the query by data-icon: the settings icon is found in the header.
    await expect(header(page).locator('svg[data-icon=settings]')).toHaveCount(1);
    await expect(byTestId(page, 'btn-back').locator('svg[data-icon=arrow-left]')).toHaveCount(1);
    await expect(byTestId(page, 'btn-back').locator('svg[data-icon=arrow-left]')).toBeVisible();
    const back = page.getByRole('button', { name: BACK });

    await expect(back).toHaveCount(1);
    await expect(back).toHaveAttribute('data-testid', 'btn-back');
    await back.click();
    await expect(byTestId(page, 'create-project')).toBeVisible();
  });

  for (const hasSchema of [false, true]) {
    test(`Enter on a project row (${hasSchema ? 'with a schema' : 'empty'}): the focus is on the project button`, async ({
      page,
    }) => {
      await gotoProjects(page);
      await createProject(page, 'Frame-Focus');

      if (hasSchema) {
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

  test('projects screen: one h1, structure rules without violations', async ({ page }) => {
    await gotoProjects(page);
    await expect(page.locator('h1')).toHaveCount(1);
    const structure = await scanStructure(page);

    expect(structure.ran).toContain('page-has-heading-one');
    expect(structure.violations).toEqual([]);
  });

  test('empty project: one h1, both aside elements... (the left one) named, no violations', async ({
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

  test('editor with a schema: one h1 with the schema and project names, both aside elements named', async ({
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

  test('scanner control: a page without h1 gives the page-has-heading-one violation', async ({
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
    test(`"Settings" from the keyboard, closed with ${close}: no tooltip for 1 s; hover shows it`, async ({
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

  test('(+): Tab to "Settings" shows the tooltip as before', async ({ page }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-TabTip');
    await openSheet(page);
    await tabTo(page, 'btn-settings');
    await expect(page.getByRole('tooltip')).toHaveText('Settings');
  });

  // Enter and Space on btn-back are swallowed only during the first 400 ms after the autofocus.
  async function pastGrace(page: Page): Promise<void> {
    // Longer than the 400 ms window: the edge of the window is checked, not the response time.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 700)));
  }

  test('(400 ms window, −): Enter on btn-back after the window goes to the list', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Late');
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')))
      .toBe('btn-back');
    await pastGrace(page);
    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'create-project')).toBeVisible();
  });

  test('(400 ms window, −): a click on btn-back right after opening goes to the list', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Frame-Click');
    await byTestId(page, 'btn-back').click();
    await expect(byTestId(page, 'create-project')).toBeVisible();
  });

  test('(400 ms window, −): Space on btn-back after the window goes to the list', async ({
    page,
  }) => {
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
