// SSD-377, проверка SSD-400: удержание Enter при создании проекта. Автоповтор удерживаемого Enter
// (keydown с event.repeat=true) не активирует btn-back ни в окне 400 мс после автофокуса, ни после;
// новый Enter (repeat=false) по btn-back по-прежнему уводит на список.
//
// Как получается repeat в Chromium: headless-браузер сам автоповтор не порождает (keyboard.down и пауза
// дают ОДИН keydown). Playwright отправляет keydown с autoRepeat=true, когда keyboard.down вызван для
// клавиши, которая уже нажата; поэтому удержание моделируется так: down, затем down каждые ~33 мс
// (частота автоповтора ОС) до конца срока, затем up. Тест сам проверяет, что до btn-back дошли
// keydown с repeat=true и что часть из них пришла позже окна 400 мс — иначе удержание ничего не проверило.
import { expect, test, type Page } from '@playwright/test';
import { backToProjects, gotoProjects, row, rows, byTestId } from './support';

type Probe = {
  screens: string[];
  keys: { repeat: boolean; target: string | null; time: number }[];
  backFocusedAt: number | null;
};

/** Пишет смену экранов (projects/editor) и каждый keydown Enter с его repeat и целью. */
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

/** Удерживает Enter `ms` миллисекунд: первый keydown с repeat=false, дальше автоповтор каждые ~33 мс. */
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

test.describe('SSD-377: удержание Enter при создании проекта', () => {
  for (const ms of [600, 1500]) {
    test(`H1 (кр. 1, 3): Enter удержан ${ms} мс при создании — пользователь остаётся в редакторе`, async ({
      page,
    }) => {
      await installProbe(page);
      await gotoProjects(page);
      await openDialogWithName(page, `Held-${ms}`);
      await holdEnter(page, ms);
      // Спокойный кадр после отпускания: экран не меняется, пока проба не стабильна.
      await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
      const probe = await readProbe(page);
      // Контроль: удержание действительно дало автоповтор по btn-back позже окна 400 мс.
      const lateRepeats = probe.keys.filter(
        (key) =>
          key.repeat &&
          key.target === 'btn-back' &&
          probe.backFocusedAt !== null &&
          key.time - probe.backFocusedAt > 450,
      );

      expect(lateRepeats.length).toBeGreaterThan(0);
      // Оракул: список проектов после редактора не появлялся ни разу.
      expect(probe.screens).toEqual(['projects', 'editor']);
      await expect(byTestId(page, 'create-project')).toHaveCount(0);
      await expect(byTestId(page, 'btn-back')).toBeFocused();
    });
  }

  test('H2 (кр. 2): после удержания новое нажатие Enter по btn-back уводит на список; проект один', async ({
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

  test('H3 (−, контроль оракула): без удержания возврат кнопкой даёт в пробе список после редактора', async ({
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
