// The «⇄ Reverse» action of a link in a real browser. The worlds are put into the storage, everything else goes through
// the interface. Expected values come from docs/contracts/requirements.md and the mockup, not from the code.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { chooseTheme, closeSettings, expectTheme, openSettings } from '@tests/e2e/projects/support';
import { expectState, setAutosave } from '@tests/e2e/save/support';
import {
  AUTH_WORLD as BASE_WORLD,
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  selectEdge,
  type World,
} from '@tests/e2e/contracts/support/world';
import type { ThemeChoice } from '@tests/e2e/shared/types';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { byTestId, reverseButton, visibleUndoButton } from '@tests/e2e/editor/support';

test.use({ locale: 'en-US' });

const UNDO_ELSEWHERE = 'The next undo step is on the schema. Go back to the schema to undo it';
const UNDONE = 'Undone: edge reversal, back to Web App → Auth Service';
const REDONE = 'Redone: edge reversal, now Auth Service → Web App';

// With a «from/to» responsibility a reversal changes the contracts file too and the history step is a reversal; without
// one only the diagram changes and nothing is announced.
const RESPONSE = { responsibility: { from: 'web sends', to: 'auth checks' } };
const AUTH_WORLD: World = {
  ...BASE_WORLD,
  contracts: {
    e_web_auth: [
      createHttpEntry('c1', { method: 'POST', path: '/login', ...RESPONSE }),
      createHttpEntry('c2', { method: 'GET', path: '/me', ...RESPONSE }),
    ],
  },
};

function edgeElement(page: Page, id: string): Locator {
  return page.locator(`[data-testid=canvas-edge][data-edge-id="${id}"]`);
}

function status(page: Page, text: string): Locator {
  return page.getByRole('status').filter({ hasText: text });
}

async function openAuthEdge(page: Page): Promise<string> {
  const { contractsPath } = await openWorld(page, AUTH_WORLD);

  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(byTestId(page, 'contracts-entry')).toHaveAccessibleName('Contracts (2)');

  return contractsPath;
}

async function expectEnds(page: Page, from: string, to: string): Promise<void> {
  await expect(byTestId(page, 'inspector-from')).toContainText(from);
  await expect(byTestId(page, 'inspector-to')).toContainText(to);
}

// Two links between one pair of nodes in opposite directions: reversing the first one makes it repeat the second.
const TWIN_WORLD: World = {
  nodes: [
    { id: 'n_web', type: 'client', name: 'Web App', x: 120, y: 120 },
    { id: 'n_auth', type: 'service', name: 'Auth Service', x: 520, y: 120 },
  ],
  edges: [
    { id: 'e_fwd', type: 'http', from: 'n_web', to: 'n_auth' },
    { id: 'e_back', type: 'http', from: 'n_auth', to: 'n_web' },
  ],
  contracts: { e_fwd: [createHttpEntry('c1', { path: '/login' })] },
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
    // The other link is left alone.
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
    // Only undo and redo announce a reversal.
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
    await expect(visibleUndoButton(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(visibleUndoButton(page)).toHaveAccessibleDescription(UNDO_ELSEWHERE);
    await page.keyboard.press('ControlOrMeta+z');
    await visibleUndoButton(page).click({ force: true });
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await expect(byTestId(page, 'canvas')).toBeVisible();
    await expect(edgeElement(page, 'e_web_auth')).toHaveAttribute(
      'aria-label',
      'Edge from Auth Service to Web App',
    );
    // Control: on the diagram the same step can be undone.
    await expect(visibleUndoButton(page)).not.toHaveAttribute('aria-disabled', 'true');
    await visibleUndoButton(page).click();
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
    let isReached = false;

    for (let i = 0; i < 60 && !isReached; i += 1) {
      await page.keyboard.press('Tab');
      isReached = await reverseButton(page).evaluate(
        (element) => element === document.activeElement,
      );
    }

    expect(isReached, 'Tab дошёл до кнопки').toBe(true);
    const before = await byTestId(page, 'canvas-edge').evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('aria-label')),
    );

    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    // With no reversal step there is nothing to undo but the loading of the world.
    await page.keyboard.press('ControlOrMeta+z');
    await expectEnds(page, 'Auth Service', 'Auth Service');
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(
      await byTestId(page, 'canvas-edge').evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('aria-label')),
      ),
    ).toEqual(before);
    // Control: on an ordinary link the button is not aria-disabled.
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
    // Control: the same query sees the message on a link whose contracts have a responsibility.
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

  for (const theme of ['light', 'dark'] as const satisfies readonly ThemeChoice[]) {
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
        // `contracts-entry` passes every rule but `label-content-name-mismatch`: `axe` counts the `aria-hidden` badge
        // as visible text. So pass 1 runs all rules but this one with the button, pass 2 only this one without the
        // button.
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
        // Control: pass 1 saw the reverse button and contracts-entry.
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

    // The contracts file turns with the link: the «from» and «to» responsibilities swap places.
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
