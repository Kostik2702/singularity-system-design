// SSD-770: пока разворот связи ждёт чтения контрактов, «Отменить» и «Повторить» с шагом приглушены (aria-disabled, не
// disabled), подписи прежние (FR-138). Сценарии S-1, S-2, S-6, S-8 (настоящий отказ чанка), S-12 тикета; остальное — на
// компоненте, tests/editor/reverse-edge/history-held.test.tsx. Ожидания — из тикета; тексты — локаль en.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { chooseTheme, closeSettings, expectTheme, openSettings } from '@tests/e2e/projects/support';
import { expectState, setAutosave, setDelay } from '@tests/e2e/save/support';
import { AUTH_WORLD, openWorld, selectEdge, type World } from '@tests/e2e/contracts/support/world';
import { nodeByName, selectNode, setName, tid } from './support';

test.use({ locale: 'en-US' });

// оба вида могут быть в DOM: берётся видимая кнопка
function undoBtn(page: Page): Locator {
  return page.locator('[data-testid=btn-undo]:visible');
}

function redoBtn(page: Page): Locator {
  return page.locator('[data-testid=btn-redo]:visible');
}

function reverseBtn(page: Page): Locator {
  return tid(page, 'inspector-reverse');
}

function edgeLabelOf(page: Page): Locator {
  return page.locator('[data-testid=canvas-edge][data-edge-id="e_web_auth"]');
}

const FORWARD = 'Edge from Web App to Auth Service';
const BACKWARD = 'Edge from Auth Service to Web App';

function opacity(el: Locator): Promise<string> {
  return el.evaluate((element) => getComputedStyle(element).opacity);
}

function focused(el: Locator): Promise<boolean> {
  return el.evaluate((element) => element === document.activeElement);
}

async function expectHeld(el: Locator): Promise<void> {
  await expect(el).toHaveAttribute('aria-disabled', 'true');
  expect(await el.evaluate((element) => element.hasAttribute('disabled'))).toBe(false);
  expect(await el.getAttribute('aria-description')).toBeNull();
  expect(await opacity(el)).toBe('0.5');
}

async function expectFree(el: Locator): Promise<void> {
  await expect(el).not.toHaveAttribute('aria-disabled', /.*/, { timeout: 20_000 });
  await expect(el).toBeEnabled();
  expect(await opacity(el)).toBe('1');
}

/** Шаг в каждую сторону: Billing → Pay сделан, Auth Service → Login отменён. Связь Web App → Auth Service выделена. */
async function openWithSteps(page: Page, world: World = AUTH_WORLD): Promise<void> {
  await openWorld(page, world);
  await setAutosave(page, false);
  await selectNode(page, nodeByName(page, 'Billing'));
  await setName(page, 'Pay');
  await selectNode(page, nodeByName(page, 'Auth Service'));
  await setName(page, 'Login');
  await undoBtn(page).click();
  await expect(nodeByName(page, 'Auth Service')).toHaveCount(1);
  await selectEdge(page, 'Web App', 'Auth Service');
  await expectFree(undoBtn(page));
  await expectFree(redoBtn(page));
}

/** «⇄ Reverse» при медленном хранилище: разворот ждёт чтения файла контрактов. */
async function reverseSlowly(page: Page, ms: number): Promise<void> {
  await setDelay(page, ms);
  await reverseBtn(page).click();
  await expect(reverseBtn(page)).toHaveAttribute('aria-busy', 'true');
}

function names(el: Locator) {
  return el.evaluate((element) =>
    ['aria-label', 'aria-keyshortcuts'].map((attribute) => element.getAttribute(attribute)),
  );
}

async function tipOf(page: Page, el: Locator): Promise<string | null> {
  await page.mouse.move(5, 400, { steps: 5 }); // подсказка закрывается по движению мыши вне её
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await el.hover();
  await expect(page.getByRole('tooltip')).toHaveCount(1);

  return page.getByRole('tooltip').textContent();
}

test.describe('SSD-770: кнопки истории, пока разворот ждёт чтения', () => {
  test('S-1: приглушены (0.5), не disabled; имя, подсказка и сочетание прежние', async ({
    page,
  }) => {
    await openWithSteps(page);
    const both = [undoBtn(page), redoBtn(page)];
    const before: unknown[] = [];

    for (const el of both) {
      before.push([await names(el), await tipOf(page, el)]);
    }

    await reverseSlowly(page, 6000);
    const during: unknown[] = [];

    for (const el of both) {
      await expectHeld(el);
      during.push([await names(el), await tipOf(page, el)]);
    }

    await expect(reverseBtn(page)).toHaveAttribute('aria-busy', 'true'); // всё снято во время ожидания
    expect(during).toEqual(before);
    await expect(undoBtn(page)).toHaveAccessibleName('Undo');
    await expect(redoBtn(page)).toHaveAccessibleName('Redo');
    // конец ожидания: разворот сделан, ветка повтора обрезана
    await expect(edgeLabelOf(page)).toHaveAttribute('aria-label', BACKWARD, { timeout: 20_000 });
    await expectFree(undoBtn(page));
    await expect(redoBtn(page)).toBeDisabled();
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
        rawC: '{"formatVersion":1,"schemaId":"x","edges":5}',
      });
      const el = name === 'Undo' ? undoBtn(page) : redoBtn(page);
      const press = async () => {
        if (way === 'мышь') {
          const box = (await el.boundingBox())!;

          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        } else {
          await el.focus();
          await page.keyboard.press(way);
        }
      };

      await reverseSlowly(page, 3000);
      await expectHeld(el);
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
      await expect(reverseBtn(page)).toHaveAttribute('aria-busy', 'true'); // ожидание ещё шло
      await expect(page.getByRole('alert')).toHaveCount(1, { timeout: 20_000 });
      await expectFree(undoBtn(page));
      await expectFree(redoBtn(page));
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
      reached = await focused(undoBtn(page));
    }

    expect(reached, 'Tab дошёл до «Отменить»').toBe(true);
    await expectHeld(undoBtn(page));
    // ни одного ухода фокуса до конца ожидания и после него
    await undoBtn(page).evaluate((element) => {
      element.addEventListener('blur', () => element.setAttribute('data-blurred', ''));
    });
    await expect(edgeLabelOf(page)).toHaveAttribute('aria-label', BACKWARD, { timeout: 20_000 });
    await expectFree(undoBtn(page));
    expect(await focused(undoBtn(page))).toBe(true);
    expect(await undoBtn(page).getAttribute('data-blurred')).toBeNull();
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
    await reverseBtn(page).click();
    await expectHeld(undoBtn(page));
    await expectHeld(redoBtn(page));
    expect(asked).toBe(1);
    await expect(page.getByRole('alert')).toHaveCount(0);
    fail();
    await expectFree(undoBtn(page));
    await expectFree(redoBtn(page));
    await expect(page.getByRole('alert')).toHaveCount(1);
    await expect(edgeLabelOf(page)).toHaveAttribute('aria-label', FORWARD);
    await undoBtn(page).click();
    await expect(nodeByName(page, 'Billing')).toHaveCount(1);
  });

  test('рядом: «Сохранить» и «Экспорт» во время ожидания доступны и работают', async ({ page }) => {
    await openWithSteps(page);
    await expectState(page, 'dirty');
    await reverseSlowly(page, 4000);
    await expectHeld(undoBtn(page));

    for (const id of ['btn-save', 'btn-export', 'btn-settings', 'btn-back']) {
      await expect(tid(page, id)).toBeEnabled();
      await expect(tid(page, id)).not.toHaveAttribute('aria-disabled', /.*/);
    }

    await tid(page, 'btn-save').click();
    await expectState(page, 'saving');
    await tid(page, 'btn-export').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(reverseBtn(page)).toHaveAttribute('aria-busy', 'true');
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
      await expectHeld(undoBtn(page));
      await expectHeld(redoBtn(page));
      // те же правила, что в reverse-edge.spec.ts (R7); его исключение для contracts-entry здесь не нужно
      const result = await new AxeBuilder({ page }).include('header').analyze();

      await expect(reverseBtn(page)).toHaveAttribute('aria-busy', 'true'); // проверено во время ожидания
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
