// SSD-734 (452-T7b): разворот связи «⇄ Развернуть» в реальном браузере (FR-138, FR-84, FR-85, US-15 кр. 5–7,
// S-15.11…S-15.18). Миры кладутся в хранилище приложения (тестовая ручка), всё остальное — через интерфейс.
// Ожидания — из требований docs/contracts/requirements.md и макета, не из кода; тексты — локаль en.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  chooseTheme,
  closeSettings,
  expectTheme,
  openSettings,
  type Theme,
} from '@tests/e2e/projects/support';
import { expectState, setAutosave } from '@tests/e2e/save/support';
import {
  AUTH_WORLD as BASE_WORLD,
  clickEdge,
  enterContracts,
  fileText,
  http,
  openWorld,
  selectEdge,
  type World,
} from '@tests/e2e/contracts/support/world';
import { byTestId } from './support';

test.use({ locale: 'en-US' });

const UNDO_ELSEWHERE = 'The next undo step is on the schema. Go back to the schema to undo it';
const UNDONE = 'Undone: edge reversal, back to Web App → Auth Service';
const REDONE = 'Redone: edge reversal, now Auth Service → Web App';

// У контрактов есть ответственность «от/к»: разворот меняет и файл контрактов, шаг истории — «разворот» (FR-85).
// Без неё C не меняется, шаг только схемы и сообщения нет (см. R6).
const RESPONSE = { responsibility: { from: 'web sends', to: 'auth checks' } };
const AUTH_WORLD: World = {
  ...BASE_WORLD,
  contracts: {
    e_web_auth: [
      http('c1', { method: 'POST', path: '/login', ...RESPONSE }),
      http('c2', { method: 'GET', path: '/me', ...RESPONSE }),
    ],
  },
};

function reverseButton(page: Page): Locator {
  return byTestId(page, 'inspector-reverse');
}

function edgeElement(page: Page, id: string): Locator {
  return page.locator(`[data-testid=canvas-edge][data-edge-id="${id}"]`);
}

function status(page: Page, text: string): Locator {
  return page.getByRole('status').filter({ hasText: text });
}

// видимая кнопка: лист со своей верхней панелью может оставаться в DOM скрытым
function undoButton(page: Page): Locator {
  return page.locator('[data-testid=btn-undo]:visible');
}

/** Связь Web App → Auth Service с двумя контрактами (AUTH_WORLD): выделена, панель связи открыта. */
async function openAuthEdge(page: Page): Promise<string> {
  const { contractsPath } = await openWorld(page, AUTH_WORLD);

  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (2)');

  return contractsPath;
}

/** Направление связи в панели: «Откуда» и «Куда» (имена узлов в двух кнопках панели). */
async function expectEnds(page: Page, from: string, to: string): Promise<void> {
  await expect(byTestId(page, 'inspector-from')).toContainText(from);
  await expect(byTestId(page, 'inspector-to')).toContainText(to);
}

// две связи между одной парой узлов в разные стороны: разворот первой повторяет вторую
const TWIN_WORLD: World = {
  nodes: [
    { id: 'n_web', type: 'client', name: 'Web App', x: 120, y: 120 },
    { id: 'n_auth', type: 'service', name: 'Auth Service', x: 520, y: 120 },
  ],
  edges: [
    { id: 'e_fwd', type: 'http', from: 'n_web', to: 'n_auth' },
    { id: 'e_back', type: 'http', from: 'n_auth', to: 'n_web' },
  ],
  contracts: { e_fwd: [http('c1', { path: '/login' })] },
};

const LOOP_WORLD: World = {
  nodes: [
    { id: 'n_web', type: 'client', name: 'Web App', x: 120, y: 120 },
    { id: 'n_auth', type: 'service', name: 'Auth Service', x: 520, y: 200 },
  ],
  edges: [
    { id: 'e_web_auth', type: 'http', from: 'n_web', to: 'n_auth' },
    { id: 'e_loop', type: 'generic', from: 'n_auth', to: 'n_auth' },
  ],
};

test.describe('SSD-734: разворот связи', () => {
  test('R1: «⇄ Reverse» — B → A на листе и в панели, контрактов столько же, «Unsaved», выделение на связи', async ({
    page,
  }) => {
    await openAuthEdge(page);
    await setAutosave(page, { isOn: false });
    await expectState(page, 'saved');
    await expectEnds(page, 'Web App', 'Auth Service');
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Web App to Auth Service',
    );
    await expect(reverseButton(page)).toHaveText('⇄ Reverse');
    await reverseButton(page).click();
    await expectEnds(page, 'Auth Service', 'Web App');
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Auth Service to Web App',
    );
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (2)');
    await expectState(page, 'dirty');
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute('data-selected', 'true');
    // негатив: чужая связь не тронута
    await expect(edgeElement(page, 'e_auth_bill')).toHaveAttribute(
      'aria-label',
      'Edge from Auth Service to Billing',
    );
  });

  test('R2: отмена в виде схемы — «Undone: …, back to A → B», повтор — «Redone: …, now B → A»', async ({
    page,
  }) => {
    await openAuthEdge(page);
    await reverseButton(page).click();
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Auth Service to Web App',
    );
    // сообщения разворота ещё нет: оно только у отмены и повтора
    await expect(status(page, 'Undone')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Web App to Auth Service',
    );
    await expect(status(page, UNDONE)).toHaveCount(1);
    await expect(status(page, 'Redone')).toHaveCount(0);
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (2)');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Auth Service to Web App',
    );
    await expect(status(page, REDONE)).toHaveCount(1);
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (2)');
  });

  test('R3: вид контрактов этой связи после разворота — отмена недоступна, подсказка FR-84; на схеме шаг цел', async ({
    page,
  }) => {
    await openAuthEdge(page);
    await reverseButton(page).click();
    await expectEnds(page, 'Auth Service', 'Web App');
    await enterContracts(page);
    await expect(undoButton(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(undoButton(page)).toHaveAccessibleDescription(UNDO_ELSEWHERE);
    await page.keyboard.press('ControlOrMeta+z');
    await undoButton(page).click({ force: true });
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await expect(byTestId(page, 'canvas')).toBeVisible();
    // отмена из вида контрактов направление не вернула
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Auth Service to Web App',
    );
    // контроль: на схеме тот же шаг отменяется
    await expect(undoButton(page)).not.toHaveAttribute('aria-disabled', 'true');
    await undoButton(page).click();
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Web App to Auth Service',
    );
  });

  test('R4: петля — кнопка aria-disabled, фокус Tab доходит, подсказка через aria-describedby, Enter/Space ничего не меняют', async ({
    page,
  }) => {
    await openWorld(page, LOOP_WORLD);
    await selectEdge(page, 'Auth Service', 'Auth Service');
    const hint = 'A loop cannot be reversed: both ends are the same node.';

    await expect(reverseButton(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(reverseButton(page)).toHaveAccessibleDescription(hint);
    await expect(byTestId(page, 'inspector-reverse-loop')).toHaveText(hint);
    let reached = false;

    for (let i = 0; i < 60 && !reached; i += 1) {
      await page.keyboard.press('Tab');
      reached = await reverseButton(page).evaluate((element) => element === document.activeElement);
    }

    expect(reached, 'Tab дошёл до кнопки').toBe(true);
    const before = await byTestId(page, 'canvas-edge').evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('aria-label')),
    );

    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await page.keyboard.press('ControlOrMeta+z'); // шага разворота нет: отменять нечего, кроме загрузки мира
    await expectEnds(page, 'Auth Service', 'Auth Service');
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(
      await byTestId(page, 'canvas-edge').evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('aria-label')),
      ),
    ).toEqual(before);
    // контроль: у обычной связи кнопка не aria-disabled
    await clickEdge(page, 'e_web_auth');
    await expect(byTestId(page, 'inspector-reverse-loop')).toHaveCount(0);
    await expect(reverseButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  });

  test('R5: двойник — разворот даёт связь, совпадающую с обратной: сообщение, обе связи остаются', async ({
    page,
  }) => {
    await openWorld(page, TWIN_WORLD);
    await clickEdge(page, 'e_fwd');
    await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
    await expectEnds(page, 'Web App', 'Auth Service');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await reverseButton(page).click();
    await expectEnds(page, 'Auth Service', 'Web App');
    await expect(page.getByRole('alert')).toContainText(
      'now have two identical edges of type “HTTP”',
    );
    await expect(byTestId(page, 'canvas-edge')).toHaveCount(2);
  });

  test('R6: связь без контрактов — разворот работает, отмена без сообщения', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Auth Service', 'Billing');
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (0)');
    await reverseButton(page).click();
    await expect(edgeElement(page, 'e_auth_bill')).toHaveAttribute(
      'aria-label',
      'Edge from Billing to Auth Service',
    );
    await page.keyboard.press('ControlOrMeta+z');
    await expect(edgeElement(page, 'e_auth_bill')).toHaveAttribute(
      'aria-label',
      'Edge from Auth Service to Billing',
    );
    await expect(status(page, 'Undone')).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    // контроль: тот же запрос видит сообщение у связи с контрактами, у которых есть ответственность
    await selectEdge(page, 'Web App', 'Auth Service');
    await reverseButton(page).click();
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Auth Service to Web App',
    );
    await page.keyboard.press('ControlOrMeta+z');
    await expect(status(page, UNDONE)).toHaveCount(1);
  });

  test('R9: под окном настроек Ctrl/Cmd+Z не отменяет разворот; после закрытия отмена работает', async ({
    page,
  }) => {
    await openAuthEdge(page);
    await reverseButton(page).click();
    await expectEnds(page, 'Auth Service', 'Web App');
    await openSettings(page, 'en');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Auth Service to Web App',
    );
    await closeSettings(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Web App to Auth Service',
    );
  });

  test('R10: отмена по event.code при русской раскладке (key «я», code KeyZ)', async ({ page }) => {
    await openAuthEdge(page);
    await reverseButton(page).click();
    await expectEnds(page, 'Auth Service', 'Web App');
    await page.evaluate(() =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'я',
          code: 'KeyZ',
          ctrlKey: true,
          metaKey: true,
          bubbles: true,
        }),
      ),
    );
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Web App to Auth Service',
    );
  });

  for (const theme of ['light', 'dark'] as const satisfies readonly Theme[]) {
    for (const kind of ['обычная', 'петля'] as const) {
      test(`R7: axe, панель связи с кнопкой (${kind}), тема ${theme}: нет нарушений`, async ({
        page,
      }) => {
        if (kind === 'обычная') {
          await openAuthEdge(page);
        } else {
          await openWorld(page, LOOP_WORLD);
          await selectEdge(page, 'Auth Service', 'Auth Service');
        }

        await openSettings(page, 'en');
        await chooseTheme(page, 'en', theme);
        await expectTheme(page, theme);
        await closeSettings(page);
        await expect(reverseButton(page)).toBeVisible();
        // SSD-746. Кнопка contracts-entry проверяется ВСЕМИ правилами, кроме label-content-name-mismatch:
        // axe считает видимым текстом и aria-hidden-бейдж «2», а из имени «Contracts (2)» отбрасывает «(2)».
        // Видимая подпись «Contracts» стоит в начале имени, счётчик — бейдж (WCAG 2.5.3 по смыслу выполнен).
        // Правило отключено ТОЛЬКО для этой кнопки: проход 1 — все правила, кроме него, на всей панели
        // (с кнопкой); проход 2 — только оно, на всей панели без кнопки.
        const contractsEntry = '[data-testid=contracts-entry]';
        const result = await new AxeBuilder({ page })
          .include('[data-testid=inspector]')
          .disableRules(['label-content-name-mismatch'])
          .analyze();

        expect(
          result.violations.map((violation) => [
            violation.id,
            violation.nodes.map((node) => node.target),
          ]),
        ).toEqual([]);
        const nameRule = await new AxeBuilder({ page })
          .include('[data-testid=inspector]')
          .exclude(contractsEntry)
          .withRules(['label-content-name-mismatch'])
          .analyze();

        expect(
          nameRule.violations.map((violation) => [
            violation.id,
            violation.nodes.map((node) => node.target),
          ]),
        ).toEqual([]);
        // контроль: правила (проход 1) видели саму кнопку разворота и кнопку contracts-entry
        const seen = [...result.passes, ...result.incomplete].flatMap((outcome) =>
          outcome.nodes.map((node) => node.html),
        );

        expect(seen.some((html) => html.includes('inspector-reverse"'))).toBe(true);
        expect(seen.some((html) => html.includes('contracts-entry"'))).toBe(true);
      });
    }
  }

  test('R8: после сохранения и повторного открытия схема развёрнута (файл и лист)', async ({
    page,
  }) => {
    const contractsPath = await openAuthEdge(page);

    await setAutosave(page, { isOn: true });
    await reverseButton(page).click();
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Auth Service to Web App',
    );
    await expectState(page, 'saved');
    const schemaPath = contractsPath.replace(/\.contracts\.json$/, '.json');

    await expect
      .poll(async () => {
        const doc = JSON.parse((await fileText(page, schemaPath)) ?? '{"edges":[]}') as {
          edges: { id: string; from: { node: string } }[];
        };

        return doc.edges.find((edge) => edge.id === 'e_web_auth')?.from.node;
      })
      .toBe('n_auth');
    // файл контрактов повернулся вместе со связью: ответственность «от» и «к» поменялась местами
    await expect
      .poll(async () => {
        const doc = JSON.parse((await fileText(page, contractsPath)) ?? '{"edges":{}}') as {
          edges: Record<string, { id: string; responsibility?: { from?: string; to?: string } }[]>;
        };

        return doc.edges['e_web_auth']?.map((edge) => edge.responsibility);
      })
      .toEqual([
        { from: 'auth checks', to: 'web sends' },
        { from: 'auth checks', to: 'web sends' },
      ]);
    await page.reload();
    await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
    await expect(byTestId(page, 'title-block')).toBeVisible();
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Auth Service to Web App',
    );
    await selectEdge(page, 'Auth Service', 'Web App');
    await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (2)');
  });
});
