// After the last history step Undo and Redo keep focus, are announced unavailable by `aria-disabled` and look as
// before.
// Only a browser shows focus loss and computed styles; the rest is in tests/editor/history-focus.test.tsx.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { REDO, rows, UNDO } from '@tests/fixtures/contracts/two-files';
import {
  AUTH_WORLD,
  enterContracts,
  openWorld,
  selectEdge,
  setTheme,
} from '@tests/e2e/contracts/support/world';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { nodeByName, nodes, selectNode, setName } from './support';

test.use({ locale: 'en-US' });

type Name = 'Undo' | 'Redo';

// Both layouts may be in the DOM: take the visible button
function button(page: Page, name: Name): Locator {
  return page.locator(`[data-testid=btn-${name.toLowerCase()}]:visible`);
}

const NEXT: Record<Name, string> = { Undo: 'btn-redo', Redo: 'btn-save' };

/** Every way focus leaves the button, including those after which it was brought back. */
function watchBlur(element: Locator) {
  return element.evaluate((target) => {
    target.setAttribute('data-blurs', '0');
    target.addEventListener('blur', () =>
      target.setAttribute('data-blurs', String(Number(target.getAttribute('data-blurs')) + 1)),
    );
  });
}

async function expectSpent(element: Locator): Promise<void> {
  // The browser takes focus from a `disabled` element on rendering, not at once: look after it
  await element.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await expect(element).toBeFocused();
  await expect(element).toHaveAttribute('aria-disabled', 'true');
  await expect(element).not.toHaveAttribute('disabled', /.*/);
}

async function clickAt(page: Page, element: Locator): Promise<void> {
  const box = (await element.boundingBox())!;

  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

interface View {
  /** Makes `count` steps of history. */
  make(page: Page, count: number): Promise<void>;
  /** How many of them are in the document now. */
  made(page: Page): Promise<number>;
}

const RENAMES = [
  ['Billing', 'Pay'],
  ['Auth Service', 'Login'],
  ['Web App', 'Site'],
] as const;
const SCHEMA: View = {
  async make(page, count) {
    await openWorld(page, AUTH_WORLD);

    for (const [from, to] of RENAMES.slice(0, count)) {
      await selectNode(page, nodeByName(page, from));
      await setName(page, to);
      await expect(nodeByName(page, to)).toHaveCount(1);
    }
  },
  async made(page) {
    const texts = (await nodes(page).allTextContents()).join('|');

    return RENAMES.filter(([, to]) => texts.includes(to)).length;
  },
};
const CONTRACTS: View = {
  async make(page, count) {
    const contracts = ['A', 'B', 'C', 'D'].map((id) =>
      createHttpEntry(id, { title: id, path: `/${id}` }),
    );

    await openWorld(page, { ...AUTH_WORLD, contracts: { e_web_auth: contracts } });
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);

    for (let left = 3; left > 3 - count; left -= 1) {
      await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
      await expect(rows(page)).toHaveCount(left);
    }
  },
  made: async (page) => 4 - (await rows(page).count()),
};

test.describe('the last step does not take the focus off the button', () => {
  const ROWS: [string, View, Name, string][] = [
    ['schema', SCHEMA, 'Undo', 'Enter'],
    ['schema', SCHEMA, 'Redo', 'Space'],
    ['schema', SCHEMA, 'Undo', 'click'],
    ['contracts', CONTRACTS, 'Undo', 'Space'],
    ['contracts', CONTRACTS, 'Redo', 'Enter'],
  ];

  for (const [label, view, name, way] of ROWS) {
    test(`${label}, ${name}, ${way}`, async ({ page }) => {
      await view.make(page, 2);
      const element = button(page, name);
      const steps = name === 'Undo' ? [1, 0] : [1, 2];

      if (name === 'Redo') {
        await clickAt(page, button(page, 'Undo'));
        await expect.poll(() => view.made(page)).toBe(1);
        await clickAt(page, button(page, 'Undo'));
        await expect.poll(() => view.made(page)).toBe(0);
      }

      await expect(element).toBeEnabled();
      await element.focus();
      await watchBlur(element);

      for (const made of steps) {
        if (way === 'click') {
          await clickAt(page, element);
        } else {
          await page.keyboard.press(way);
        }

        await expect.poll(() => view.made(page)).toBe(made);
      }

      await expectSpent(element);
      await expect(element).toHaveAttribute('data-blurs', '0');
      const next = page.locator(`[data-testid=${NEXT[name]}]:visible`);

      await page.keyboard.press('Tab');
      await expect(next).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(element).toBeFocused();
    });
  }

  // A step made by a history key while focus is on the button
  test('schema, steps by the history key with the focus on a button', async ({ page }) => {
    await SCHEMA.make(page, 2);

    for (const [name, combo, made] of [
      ['Undo', UNDO, [1, 0]],
      ['Redo', REDO, [1, 2]],
    ] as const) {
      const element = button(page, name);

      await element.focus();
      await watchBlur(element);

      for (const count of made) {
        await page.keyboard.press(combo);
        await expect.poll(() => SCHEMA.made(page)).toBe(count);
      }

      await expectSpent(element);
      await expect(element).toHaveAttribute('data-blurs', '0');
    }
  });
});

test('a held Enter walks all the steps and stops', async ({ page }) => {
  await SCHEMA.make(page, 3);
  const undo = button(page, 'Undo');

  await undo.focus();
  await watchBlur(undo);

  await undo.evaluate((target) => {
    target.setAttribute('data-downs', '');
    target.addEventListener('keydown', (event) =>
      target.setAttribute(
        'data-downs',
        `${target.getAttribute('data-downs')}${(event as KeyboardEvent).repeat ? 'r' : 'd'}`,
      ),
    );
  });

  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.down('Enter');
  }

  await page.keyboard.up('Enter');
  await expect(undo).toHaveAttribute('data-downs', 'drrrrrrr'); // All eight reached this button
  await expect.poll(() => SCHEMA.made(page)).toBe(0);
  await expectSpent(undo);
  await expect(undo).toHaveAttribute('data-blurs', '0');
  // Redo holds exactly three steps
  const redo = button(page, 'Redo');

  for (const made of [1, 2, 3]) {
    await expect(redo).toBeEnabled();
    await clickAt(page, redo);
    await expect.poll(() => SCHEMA.made(page)).toBe(made);
  }

  await expect(redo).toHaveAttribute('aria-disabled', 'true');
});

/** Styles of the button and its icon once the transitions are over. */
function look(element: Locator) {
  return element.evaluate(async (target) => {
    await Promise.all(
      target.getAnimations({ subtree: true }).map((animation) => animation.finished),
    );
    const of = (target: Element) => {
      const style = getComputedStyle(target);

      return [
        style.opacity,
        style.cursor,
        style.backgroundColor,
        style.color,
        style.borderTopColor,
      ];
    };

    return [of(target), of(target.querySelector('svg')!)];
  });
}

function outline(element: Locator) {
  return element.evaluate((target) => {
    const style = getComputedStyle(target);

    return style.outlineStyle === 'none' ? 0 : parseFloat(style.outlineWidth);
  });
}

async function tipOf(page: Page, element: Locator): Promise<string | null> {
  await element.hover({ force: true });
  await expect(page.getByRole('tooltip')).toHaveCount(1);

  return page.getByRole('tooltip').textContent();
}

async function away(page: Page): Promise<void> {
  await page.mouse.move(5, 400, { steps: 5 });
  await expect(page.getByRole('tooltip')).toHaveCount(0);
}

/** A copy of the button with a real `disabled`: how an unavailable button used to be painted. */
async function addDisabledTwin(button: Locator): Promise<void> {
  await button.evaluate((target) => {
    const twin = target.cloneNode(true) as HTMLButtonElement;

    twin.removeAttribute('aria-disabled');
    twin.disabled = true;
    twin.dataset['testid'] = 'twin';
    target.after(twin);
  });
}

async function scanHeader(page: Page) {
  const result = await new AxeBuilder({ page }).include('header').analyze();
  const bad = result.violations.filter((violation) =>
    ['serious', 'critical'].includes(violation.impact ?? ''),
  );
  const seen = [...result.passes, ...result.incomplete].flatMap((outcome) =>
    outcome.nodes.map((node) => node.html),
  );

  return { bad, seen };
}

test.describe('an unavailable button looks as before', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`${theme} theme: rest, mouse, focus, tooltip, axe`, async ({ page }) => {
      await openWorld(page, AUTH_WORLD);
      await setTheme(page, theme);
      const undo = button(page, 'Undo');

      await expect(undo).toHaveAttribute('aria-disabled', 'true');
      await away(page);

      await addDisabledTwin(undo);
      const twin = page.getByTestId('twin');
      const rest = await look(undo);

      expect(rest[0]!.slice(0, 2)).toEqual(['0.5', 'not-allowed']);
      expect(rest).toEqual(await look(twin));
      await twin.hover({ force: true });
      const twinHover = await look(twin);

      await twin.evaluate((target) => target.remove());

      await tipOf(page, undo); // The tooltip shows, so the hover arrived
      const hover = await look(undo);

      expect({ asAtRest: hover, asTwin: hover }).toEqual({ asAtRest: rest, asTwin: twinHover });
      await expect(undo).toHaveAccessibleName('Undo');
      await away(page);

      // Focus from the keyboard: the button stands right before Redo and that one before Save
      await page.locator('[data-testid=btn-save]:visible').focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(undo).toBeFocused();
      expect(await look(undo)).toEqual(rest);
      expect(await outline(undo)).toBeGreaterThanOrEqual(2);

      const { bad, seen } = await scanHeader(page);

      expect(
        bad.map((violation) => [violation.id, violation.nodes.map((node) => node.target)]),
      ).toEqual([]);
      expect(
        seen.some((html) => html.includes('btn-undo') && html.includes('aria-disabled="true"')),
      ).toBe(true);
    });

    test(`${theme} theme: an enabled button changes background under the mouse, tooltip and name stay`, async ({
      page,
    }) => {
      await openWorld(page, AUTH_WORLD);
      await setTheme(page, theme);
      const undo = button(page, 'Undo');
      const tip = await tipOf(page, undo);

      // Control: on an available button the mouse changes the background, the tooltip and the name stay
      await selectNode(page, nodeByName(page, 'Billing'));
      await setName(page, 'Pay');
      await expect(undo).toBeEnabled();
      await away(page);
      const free = await look(undo);

      expect(free[0]!.slice(0, 2)).toEqual(['1', 'pointer']);
      expect(await tipOf(page, undo)).toBe(tip);
      const freeHover = await look(undo);

      expect(freeHover[0]![2]).not.toBe(free[0]![2]);
      await expect(undo).toHaveAccessibleName('Undo');
    });
  }
});
