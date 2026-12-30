/// <reference lib="dom" />
// The write of the name ends between the press and the release of the mouse.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { failNextWrite, recordDialogs, setDelay } from '@tests/e2e/save/support';
import { schemaItems } from '@tests/e2e/shared/locators';
import { canvasOf, byTestId } from '@tests/e2e/editor/support';
import {
  PROJECT,
  FIRST,
  item,
  editor,
  field,
  start,
  createByEnter,
  openRename,
  reloadProject,
} from './name-steps';

// The diagram name field. Texts are the ones of ru.json that the spec names, not read from the code. Reload is checked
// at `?storage=session`, where the storage survives it.

test.use({ locale: 'ru-RU' });

/** Time from the next key press to the new diagram being the open one, read from `__created`. */
async function watchCreationTime(page: Page): Promise<void> {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __created: Promise<number> };

    testWindow.__created = new Promise((resolve) => {
      let start = 0;

      document.addEventListener(
        'keydown',
        () => {
          start ||= performance.now();
        },
        {
          capture: true,
          once: true,
        },
      );

      const observer = new MutationObserver(() => {
        const isShown = [
          ...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]'),
        ].some(
          (element) =>
            element.dataset['active'] === 'true' &&
            (element.textContent ?? '').trim() === 'Клавиатура',
        );

        if (isShown && start > 0) {
          observer.disconnect();
          resolve(performance.now() - start);
        }
      });

      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    });
  });
}

/** Time from the next key press to the new row in the list, read from `__timing`. */
async function watchWriteTime(page: Page): Promise<void> {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __timing: { start: number; end: number } };

    testWindow.__timing = { start: 0, end: 0 };

    document.addEventListener(
      'keydown',
      () => {
        testWindow.__timing.start ||= performance.now();
      },
      {
        capture: true,
        once: true,
      },
    );

    const observer = new MutationObserver(() => {
      const isShown = [
        ...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]'),
      ].some((element) => (element.textContent ?? '').trim() === 'Клавиатура');

      if (isShown && testWindow.__timing.start > 0 && !testWindow.__timing.end) {
        testWindow.__timing.end = performance.now();
        observer.disconnect();
      }
    });

    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
  });
}

async function watchEarlyOpening(page: Page): Promise<void> {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __up: boolean; __early: boolean };

    testWindow.__up = false;
    testWindow.__early = false;

    new MutationObserver(() => {
      const isOpened = [
        ...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]'),
      ].some(
        (element) =>
          element.dataset['active'] === 'true' && (element.textContent ?? '').trim() === 'Новая',
      );

      if (isOpened && !testWindow.__up) {
        testWindow.__early = true;
      }
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
}

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

// The name write ends BETWEEN press and release (no storage delay, as in Tauri, and a person holds the button). The
// button is held until the write shows in the list. A click runs after the write; a failed write keeps the field.
test.describe('the write ends between press and release', () => {
  const back = (page: Page) => byTestId(page, 'btn-back');
  const projectRow = (page: Page) => byTestId(page, 'project-row').filter({ hasText: PROJECT });
  const failed = (page: Page) =>
    page.getByRole('alert').filter({ hasText: 'Не удалось создать схему.' });

  async function pressUntil(
    page: Page,
    target: Locator,
    { written, isMoved = true }: { written: () => Promise<void>; isMoved?: boolean },
  ): Promise<void> {
    const box = await target.boundingBox();

    if (box === null) {
      throw new Error('the click target is not visible');
    }

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();

    // A move with the button held lifts the time limit of waiting for the release.
    if (isMoved) {
      await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2);
    }

    await written();
    await page.mouse.up();
  }

  async function startWithSecond(page: Page): Promise<void> {
    await start(page);
    await createByEnter(page, 'Бэ');
    await setDelay(page, 0);
  }

  test('(create, delay 0, plain click): "+", type, click another schema: schema created, then that one opens', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await item(page, FIRST).click();
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await expect(item(page, 'Новая')).toHaveCount(1);
    await expect(editor(page)).toHaveCount(0);
    await reloadProject(page);
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ', 'Новая']);
  });

  test('(projects, delay 0, plain click): "+", type, "Back to projects": schema created, then projects screen', async ({
    page,
  }) => {
    await start(page);
    await setDelay(page, 0);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Уход');
    await back(page).click();
    await expect(projectRow(page)).toBeVisible();
    await expect(byTestId(page, 'title-block')).toHaveCount(0);
    await page.reload();
    await projectRow(page).click();
    await expect(schemaItems(page)).toHaveText([FIRST, 'Уход']);
  });

  test('(held till the write ends): a click on another schema opens it after release', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await pressUntil(page, item(page, FIRST), {
      written: () => expect(item(page, 'Новая')).toHaveCount(1),
    });
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await expect(byTestId(page, 'title-block')).toContainText(FIRST);
    await reloadProject(page);
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ', 'Новая']);
  });

  test('(held till the write ends): "Back to projects" gives the projects screen after release', async ({
    page,
  }) => {
    await start(page);
    await setDelay(page, 0);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Уход');
    await pressUntil(page, back(page), {
      written: () => expect(item(page, 'Уход')).toHaveCount(1),
    });
    await expect(projectRow(page)).toBeVisible();
    await expect(byTestId(page, 'title-block')).toHaveCount(0);
  });

  test('(rename, held till the write ends): a click on another schema: name written, that schema opens', async ({
    page,
  }) => {
    await startWithSecond(page);
    await openRename(page, 'Бэ');
    await field(page).fill('Бэ новое');
    // No move: the new row name appears only when the write ends after the 1 s limit; a move would lift the limit and
    // the test would wait for what comes only after the release.
    await pressUntil(page, item(page, FIRST), {
      written: () => expect(item(page, 'Бэ новое')).toHaveCount(1),
      isMoved: false,
    });
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await reloadProject(page);
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ новое']);
  });

  test('(failed create, delay 0): "Back to projects" does not leave, field with text, error visible', async ({
    page,
  }) => {
    await start(page);
    await setDelay(page, 0);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Сбой');
    await failNextWrite(page);
    await back(page).click();
    await expect(failed(page)).toBeVisible();
    await expect(field(page)).toHaveValue('Сбой');
    await expect(projectRow(page)).toHaveCount(0);
    await expect(byTestId(page, 'title-block')).toContainText(FIRST);
  });

  test('(failed create, held till the error): another schema is not opened, field with text, error visible', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Сбой');
    await failNextWrite(page);
    await item(page, FIRST).click();
    await expect(failed(page)).toBeVisible();
    await expect(field(page)).toHaveValue('Сбой');
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ']);
  });

  test('(delay 0, plain click): "+", type, click on the open "Бэ": "Новая" is created, then "Бэ" opens again', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await item(page, 'Бэ').click();
    await expect(item(page, 'Новая')).toHaveCount(1);
    // Read which diagram is open only after the creation has ended, that is after the field is closed.
    await expect(editor(page)).toHaveCount(0);
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');
    await expect(item(page, 'Новая')).toHaveAttribute('data-active', 'false');
    await expect(byTestId(page, 'title-block')).toContainText('Бэ');
    await reloadProject(page);
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ', 'Новая']);
  });

  test('(held till the write ends): a click on the open "Бэ" reopens "Бэ" after release', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await pressUntil(page, item(page, 'Бэ'), {
      written: () => expect(item(page, 'Новая')).toHaveCount(1),
    });
    await expect(editor(page)).toHaveCount(0);
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');
    await expect(item(page, 'Новая')).toHaveAttribute('data-active', 'false');
  });

  test('old release then a new press: the new schema does not open until the new press is released', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');

    // In one task: the pointerup of the previous click is still queued, then a press on the row and the blur of the
    // field.
    await page.evaluate(() => {
      const testWindow = window as unknown as { __up: boolean; __early: boolean };

      testWindow.__up = false;
      testWindow.__early = false;

      new MutationObserver(() => {
        const isOpened = [
          ...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]'),
        ].some(
          (element) =>
            element.dataset['active'] === 'true' && (element.textContent ?? '').trim() === 'Новая',
        );

        if (isOpened && !testWindow.__up) {
          testWindow.__early = true;
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true });

      const row = [...document.querySelectorAll('[data-testid="schema-item"]')].find((element) =>
        (element.textContent ?? '').includes('Схема 1'),
      );

      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      row?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      (document.activeElement as HTMLElement | null)?.blur();
    });

    await expect(item(page, 'Новая')).toHaveCount(1);
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');

    await page.evaluate(() => {
      (window as unknown as { __up: boolean }).__up = true;
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });

    await expect(item(page, 'Новая')).toHaveAttribute('data-active', 'true');
    expect(await page.evaluate(() => (window as unknown as { __early: boolean }).__early)).toBe(
      false,
    );
  });

  test('a press without release, then "+" and Enter: the schema is created without waiting for the 1000 ms limit', async ({
    page,
  }) => {
    await start(page);
    // A press whose release never came, as when a context menu takes it.
    await page.evaluate(() =>
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })),
    );
    await byTestId(page, 'create-schema').focus();
    await page.keyboard.press('Enter');
    await field(page).fill('Клавиатура');
    await watchCreationTime(page);
    await page.keyboard.press('Enter');
    await expect(item(page, 'Клавиатура')).toHaveAttribute('data-active', 'true');
    const ms = await page.evaluate(
      () => (window as unknown as { __created: Promise<number> }).__created,
    );

    // The wait for a release is limited to 1000 ms: a creation that waited would take no less.
    expect(ms).toBeLessThan(1000);
  });

  test('a real press on the sheet held, "+" and Enter at once: written without waiting, opened on release', async ({
    page,
  }) => {
    await start(page);
    // Warm-up: without it the keys arrive later than 13-30 ms after the press and there is no wait to catch.
    await byTestId(page, 'create-schema').focus();
    await page.keyboard.press('Enter');
    await field(page).fill('Разогрев');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Разогрев')).toHaveAttribute('data-active', 'true');
    const box = await canvasOf(page).boundingBox();

    if (box === null) {
      throw new Error('the sheet is not visible');
    }

    await page.mouse.move(box.x + 40, box.y + 40);
    await page.mouse.down();
    await byTestId(page, 'create-schema').focus();
    await page.keyboard.press('Enter');
    await field(page).fill('Клавиатура');
    await watchWriteTime(page);
    await page.keyboard.press('Enter');
    await expect(item(page, 'Клавиатура')).toHaveCount(1);
    // A button pressed on the sheet is waited for without a limit: the new diagram does not open under it.
    await page.evaluate(() => new Promise((done) => setTimeout(done, 1200)));
    await expect(item(page, 'Клавиатура')).toHaveAttribute('data-active', 'false');
    const ms = await page.evaluate(() => {
      const timing = (window as unknown as { __timing: { start: number; end: number } }).__timing;

      return timing.end - timing.start;
    });

    await page.mouse.up();
    await expect(item(page, 'Клавиатура')).toHaveAttribute('data-active', 'true');
    // Without a wait the write takes tens of milliseconds, far below the 1000 ms limit of waiting for a release.
    expect(ms).toBeLessThan(200);
  });

  test('keys while held: "+", type, press another schema, Shift and Ctrl before release: it opens only after', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await watchEarlyOpening(page);
    const box = await item(page, FIRST).boundingBox();

    if (box === null) {
      throw new Error('the click target is not visible');
    }

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    // A move with the button held lifts the time limit of waiting for the release.
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2);
    // The wait for the release has begun at the blur of the press, a key must not end it.
    await page.keyboard.down('Shift');
    await page.keyboard.up('Shift');
    await page.keyboard.press('Control');
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );

    await page.evaluate(() => {
      (window as unknown as { __up: boolean }).__up = true;
    });

    await page.mouse.up();
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await expect(item(page, 'Новая')).toHaveCount(1);
    expect(await page.evaluate(() => (window as unknown as { __early: boolean }).__early)).toBe(
      false,
    );
  });
});
