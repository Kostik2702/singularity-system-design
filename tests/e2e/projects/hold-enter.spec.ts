// Auto-repeat of a held Enter must not press btn-back; a new Enter still does. See docs/code/testing.md,
// "tests/e2e/projects".
import { expect, test, type Page } from '@playwright/test';
import { backToProjects, gotoProjects, row, rows, byTestId } from './support';

interface Probe {
  screens: string[];
  keys: { repeat: boolean; target: string | null; time: number }[];
  backFocusedAt: number | null;
}

async function installProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe = {
      screens: [] as string[],
      keys: [] as unknown[],
      backFocusedAt: null as number | null,
    };

    (window as unknown as { __probe: typeof probe }).__probe = probe;

    const screen = () => {
      if (document.querySelector('[data-testid="create-project"]')) {
        return 'projects';
      }

      if (document.querySelector('[data-testid="btn-back"]')) {
        return 'editor';
      }

      return null;
    };

    const note = () => {
      const text = screen();

      if (text !== null && probe.screens[probe.screens.length - 1] !== text) {
        probe.screens.push(text);
      }
    };

    new MutationObserver(note).observe(document, { childList: true, subtree: true });

    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Enter') {
          return;
        }

        const target = (event.target as HTMLElement | null)?.getAttribute?.('data-testid') ?? null;

        probe.keys.push({ repeat: event.repeat, target, time: performance.now() });
      },
      true,
    );

    document.addEventListener(
      'focusin',
      (event) => {
        if ((event.target as HTMLElement).getAttribute?.('data-testid') === 'btn-back') {
          probe.backFocusedAt ??= performance.now();
        }
      },
      true,
    );
  });
}

function readProbe(page: Page): Promise<Probe> {
  return page.evaluate(() => (window as unknown as { __probe: Probe }).__probe);
}

async function holdEnter(page: Page, ms: number): Promise<void> {
  const start = Date.now();

  await page.keyboard.down('Enter');

  while (Date.now() - start < ms) {
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 33)));
    await page.keyboard.down('Enter');
  }

  await page.keyboard.up('Enter');
}

async function openDialogWithName(page: Page, name: string): Promise<void> {
  await byTestId(page, 'create-project').click();
  await page.getByRole('dialog').locator('input').fill(name);
}

test.describe('Enter held while creating a project', () => {
  for (const ms of [600, 1500]) {
    test(`Enter held for ${ms} ms on creation leaves the user in the editor`, async ({ page }) => {
      await installProbe(page);
      await gotoProjects(page);
      await openDialogWithName(page, `Held-${ms}`);
      await holdEnter(page, ms);
      await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
      const probe = await readProbe(page);
      // Without repeats after the 400 ms window the hold would have checked nothing.
      const lateRepeats = probe.keys.filter((key) => {
        const isRepeatOnBack = key.repeat && key.target === 'btn-back';
        const isLate = probe.backFocusedAt !== null && key.time - probe.backFocusedAt > 450;

        return isRepeatOnBack && isLate;
      });

      expect(lateRepeats.length).toBeGreaterThan(0);
      expect(probe.screens).toEqual(['projects', 'editor']);
      await expect(byTestId(page, 'create-project')).toHaveCount(0);
      await expect(byTestId(page, 'btn-back')).toBeFocused();
    });
  }

  test('after the hold a new Enter press on btn-back goes to the list; there is one project', async ({
    page,
  }) => {
    await installProbe(page);
    await gotoProjects(page);
    await openDialogWithName(page, 'Held-Then-Press');
    await holdEnter(page, 600);
    await expect(byTestId(page, 'btn-back')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'create-project')).toBeVisible();
    const probe = await readProbe(page);

    expect(probe.screens).toEqual(['projects', 'editor', 'projects']);
    await expect(rows(page)).toHaveCount(1);
    await expect(row(page, 'Held-Then-Press')).toHaveCount(1);
  });

  test('negative, oracle control: without a hold, going back by button shows the list after the editor in the probe', async ({
    page,
  }) => {
    await installProbe(page);
    await gotoProjects(page);
    await openDialogWithName(page, 'Plain');
    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
    await backToProjects(page);
    const probe = await readProbe(page);

    expect(probe.screens).toEqual(['projects', 'editor', 'projects']);
  });
});
