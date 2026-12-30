// SSD-770: пока разворот связи ждёт чтения контрактов, «Отменить» и «Повторить» с шагом приглушены (aria-disabled, не
// disabled), подписи прежние (FR-138). Сценарии S-1, S-2, S-6, S-8 (настоящий отказ чанка), S-12 тикета; остальное — на
// компоненте, tests/editor/reverse-edge/history-held.test.tsx. Ожидания — из тикета; тексты — локаль en.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { chooseTheme, closeSettings, expectTheme, openSettings } from '@tests/e2e/projects/support';
import { expectState, setAutosave, setDelay } from '@tests/e2e/save/support';
import { AUTH_WORLD, openWorld, selectEdge, type World } from '@tests/e2e/contracts/support/world';
import { nodeByName, selectNode, setName, byTestId } from './support';

test.use({ locale: 'en-US' });

// оба вида могут быть в DOM: берётся видимая кнопка
function undoButton(page: Page): Locator {
  return page.locator('[data-testid=btn-undo]:visible');
}

function redoButton(page: Page): Locator {
  return page.locator('[data-testid=btn-redo]:visible');
}

function reverseButton(page: Page): Locator {
  return byTestId(page, 'inspector-reverse');
}

function edgeLabelOf(page: Page): Locator {
  return page.locator('[data-testid=canvas-edge][data-edge-id="e_web_auth"]');
}

const FORWARD = 'Edge from Web App to Auth Service';
const BACKWARD = 'Edge from Auth Service to Web App';

function opacity(button: Locator): Promise<string> {
  return button.evaluate((element) => getComputedStyle(element).opacity);
}

function focused(button: Locator): Promise<boolean> {
  return button.evaluate((element) => element === document.activeElement);
}

async function expectHeld(button: Locator): Promise<void> {
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  expect(await button.evaluate((element) => element.hasAttribute('disabled'))).toBe(false);
  expect(await button.getAttribute('aria-description')).toBeNull();
  expect(await opacity(button)).toBe('0.5');
}

async function expectFree(element: Locator): Promise<void> {
  await expect(element).not.toHaveAttribute('aria-disabled', /.*/, { timeout: 20_000 });
  await expect(element).toBeEnabled();
  expect(await opacity(element)).toBe('1');
}

/** Шаг в каждую сторону: Billing → Pay сделан, Auth Service → Login отменён. Связь Web App → Auth Service выделена. */
async function openWithSteps(page: Page, world: World = AUTH_WORLD): Promise<void> {
  await openWorld(page, world);
  await setAutosave(page, { isOn: false });
  await selectNode(page, nodeByName(page, 'Billing'));
  await setName(page, 'Pay');
  await selectNode(page, nodeByName(page, 'Auth Service'));
  await setName(page, 'Login');
  await undoButton(page).click();
  await expect(nodeByName(page, 'Auth Service')).toHaveCount(1);
  await selectEdge(page, 'Web App', 'Auth Service');
  await expectFree(undoButton(page));
  await expectFree(redoButton(page));
}

/** «⇄ Reverse» при медленном хранилище: разворот ждёт чтения файла контрактов. */
async function reverseSlowly(page: Page, ms: number): Promise<void> {
  await setDelay(page, ms);
  await reverseButton(page).click();
  await expect(reverseButton(page)).toHaveAttribute('aria-busy', 'true');
}

function names(button: Locator) {
  return button.evaluate((element) =>
    ['aria-label', 'aria-keyshortcuts'].map((attribute) => element.getAttribute(attribute)),
  );
}

async function tipOf(page: Page, element: Locator): Promise<string | null> {
  await page.mouse.move(5, 400, { steps: 5 }); // подсказка закрывается по движению мыши вне её
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await element.hover();
  await expect(page.getByRole('tooltip')).toHaveCount(1);

  return page.getByRole('tooltip').textContent();
}

test.describe('SSD-770: кнопки истории, пока разворот ждёт чтения', () => {
  test('S-1: приглушены (0.5), не disabled; имя, подсказка и сочетание прежние', async ({
    page,
  }) => {
    await openWithSteps(page);
    const both = [undoButton(page), redoButton(page)];
    const before: unknown[] = [];

    for (const element of both) {
      before.push([await names(element), await tipOf(page, element)]);
    }

    await reverseSlowly(page, 6000);
    const during: unknown[] = [];

    for (const element of both) {
      await expectHeld(element);
      during.push([await names(element), await tipOf(page, element)]);
    }

    await expect(reverseButton(page)).toHaveAttribute('aria-busy', 'true'); // всё снято во время ожидания
    expect(during).toEqual(before);
    await expect(undoButton(page)).toHaveAccessibleName('Undo');
    await expect(redoButton(page)).toHaveAccessibleName('Redo');
    // конец ожидания: разворот сделан, ветка повтора обрезана
    await expect(edgeLabelOf(page)).toHaveAttribute('aria-label', BACKWARD, { timeout: 20_000 });
    await expectFree(undoButton(page));
    await expect(redoButton(page)).toBeDisabled();
  });

  for (const [name, way] of [
    ['Undo', 'мышь'],
    ['Undo', 'Enter'],
    ['Redo', 'Space'],
  ] as const) {
    test(`S-2: ${name}, ${way} — ни шага, ни сообщения; после ожидания то же нажатие делает шаг`, async ({
      page,
    }) => {
      // повреждённый файл: разворот отказывает, поэтому после ожидания целы оба шага
      await openWithSteps(page, {
        ...AUTH_WORLD,
        rawContracts: '{"formatVersion":1,"schemaId":"x","edges":5}',
      });
      const element = name === 'Undo' ? undoButton(page) : redoButton(page);
      const press = async () => {
        if (way === 'мышь') {
          const box = (await element.boundingBox())!;

          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        } else {
          await element.focus();
          await page.keyboard.press(way);
        }
      };

      await reverseSlowly(page, 3000);
      await expectHeld(element);
      // после КАЖДОГО нажатия: прошедшие «отменить» и «повторить» гасят друг друга, и проверка в конце это не видит
      const expectStill = async () => {
        await expect(nodeByName(page, 'Pay')).toHaveCount(1);
        await expect(nodeByName(page, 'Auth Service')).toHaveCount(1);
        await expect(edgeLabelOf(page)).toHaveAttribute('aria-label', FORWARD);
        await expect(page.getByRole('alert')).toHaveCount(0);
        await expect(page.getByRole('status').filter({ hasText: /Undone|Redone/ })).toHaveCount(0);
      };

      await press();
      await expectStill();
      await page.keyboard.press('ControlOrMeta+z');
      await expectStill();
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expectStill();
      await expect(reverseButton(page)).toHaveAttribute('aria-busy', 'true'); // ожидание ещё шло
      await expect(page.getByRole('alert')).toHaveCount(1, { timeout: 20_000 });
      await expectFree(undoButton(page));
      await expectFree(redoButton(page));
      await press();
      await expect(nodeByName(page, name === 'Undo' ? 'Billing' : 'Login')).toHaveCount(1);
    });
  }

  test('S-6: Tab доводит до приглушённой «Отменить», фокус переживает конец чтения, Enter отменяет разворот', async ({
    page,
  }) => {
    await openWithSteps(page);
    await reverseSlowly(page, 4000);
    let reached = false;

    for (let i = 0; i < 80 && !reached; i += 1) {
      await page.keyboard.press('Tab');
      reached = await focused(undoButton(page));
    }

    expect(reached, 'Tab дошёл до «Отменить»').toBe(true);
    await expectHeld(undoButton(page));
    // ни одного ухода фокуса до конца ожидания и после него
    await undoButton(page).evaluate((element) => {
      element.addEventListener('blur', () => element.setAttribute('data-blurred', ''));
    });
    await expect(edgeLabelOf(page)).toHaveAttribute('aria-label', BACKWARD, { timeout: 20_000 });
    await expectFree(undoButton(page));
    expect(await focused(undoButton(page))).toBe(true);
    expect(await undoButton(page).getAttribute('data-blurred')).toBeNull();
    await page.keyboard.press('Enter');
    await expect(edgeLabelOf(page)).toHaveAttribute('aria-label', FORWARD);
    await expect(nodeByName(page, 'Pay')).toHaveCount(1); // отменён один шаг
  });

  test('S-8: код контрактов не пришёл (сеть) — кнопки снова доступны, сказано об отказе', async ({
    page,
  }) => {
    let fail!: () => void;
    const gate = new Promise<void>((resolve) => {
      fail = resolve;
    });
    let asked = 0;

    await page.route(/\/session-contracts\.ts(\?|$)/, async (route) => {
      asked += 1;
      await gate;
      await route.abort();
    });
    await openWithSteps(page);
    await reverseButton(page).click();
    await expectHeld(undoButton(page));
    await expectHeld(redoButton(page));
    expect(asked).toBe(1);
    await expect(page.getByRole('alert')).toHaveCount(0);
    fail();
    await expectFree(undoButton(page));
    await expectFree(redoButton(page));
    await expect(page.getByRole('alert')).toHaveCount(1);
    await expect(edgeLabelOf(page)).toHaveAttribute('aria-label', FORWARD);
    await undoButton(page).click();
    await expect(nodeByName(page, 'Billing')).toHaveCount(1);
  });

  test('рядом: «Сохранить» и «Экспорт» во время ожидания доступны и работают', async ({ page }) => {
    await openWithSteps(page);
    await expectState(page, 'dirty');
    await reverseSlowly(page, 4000);
    await expectHeld(undoButton(page));

    for (const id of ['btn-save', 'btn-export', 'btn-settings', 'btn-back']) {
      await expect(byTestId(page, id)).toBeEnabled();
      await expect(byTestId(page, id)).not.toHaveAttribute('aria-disabled', /.*/);
    }

    await byTestId(page, 'btn-save').click();
    await expectState(page, 'saving');
    await byTestId(page, 'btn-export').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(reverseButton(page)).toHaveAttribute('aria-busy', 'true');
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`S-12: axe, верхняя панель во время ожидания, тема ${theme}: нет нарушений`, async ({
      page,
    }) => {
      await openWithSteps(page);
      await openSettings(page, 'en');
      await chooseTheme(page, 'en', theme);
      await expectTheme(page, theme);
      await closeSettings(page);
      await reverseSlowly(page, 8000);
      await expectHeld(undoButton(page));
      await expectHeld(redoButton(page));
      // те же правила, что в reverse-edge.spec.ts (R7); его исключение для contracts-entry здесь не нужно
      const result = await new AxeBuilder({ page }).include('header').analyze();

      await expect(reverseButton(page)).toHaveAttribute('aria-busy', 'true'); // проверено во время ожидания
      expect(
        result.violations.map((violation) => [
          violation.id,
          violation.nodes.map((node) => node.target),
        ]),
      ).toEqual([]);
      // контроль: правила видели обе приглушённые кнопки
      const seen = [...result.passes, ...result.incomplete].flatMap((outcome) =>
        outcome.nodes.map((node) => node.html),
      );

      for (const id of ['btn-undo', 'btn-redo']) {
        expect(
          seen.some(
            (html) => html.includes(`data-testid="${id}"`) && html.includes('aria-disabled="true"'),
          ),
        ).toBe(true);
      }
    });
  }
});
