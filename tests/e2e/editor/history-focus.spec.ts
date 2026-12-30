// SSD-841: после последнего шага истории «Отменить» и «Повторить» верхней панели держат фокус, кнопка объявлена
// недоступной через `aria-disabled`, вид прежний. Сценарии S-1, S-3, S-6 тикета: потерю фокуса и вычисленные стили
// показывает только браузер. Остальное - tests/editor/history-focus.test.tsx. Ожидания - из FR-1…FR-4.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { REDO, rows, UNDO } from '@tests/fixtures/contracts/two-files';
import {
  AUTH_WORLD,
  enterContracts,
  http,
  openWorld,
  selectEdge,
  setTheme,
} from '@tests/e2e/contracts/support/world';
import { nodeByName, nodes, selectNode, setName } from './support';

test.use({ locale: 'en-US' });

type Name = 'Undo' | 'Redo';

// оба вида могут быть в DOM: берётся видимая кнопка
function button(page: Page, name: Name): Locator {
  return page.locator(`[data-testid=btn-${name.toLowerCase()}]:visible`);
}

const NEXT: Record<Name, string> = { Undo: 'btn-redo', Redo: 'btn-save' };

/** Уходы фокуса с кнопки, в том числе те, после которых фокус вернули. */
function watchBlur(element: Locator) {
  return element.evaluate((target) => {
    target.setAttribute('data-blurs', '0');
    target.addEventListener('blur', () =>
      target.setAttribute('data-blurs', String(Number(target.getAttribute('data-blurs')) + 1)),
    );
  });
}

async function expectSpent(element: Locator): Promise<void> {
  // браузер забирает фокус у `disabled` при отрисовке, а не сразу: смотреть надо после неё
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
  /** Делает `count` шагов истории. */
  make(page: Page, count: number): Promise<void>;
  /** Сколько из них сейчас в документе. */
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
    const contracts = ['A', 'B', 'C', 'D'].map((id) => http(id, { title: id, path: `/${id}` }));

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

test.describe('S-1: последний шаг не уводит фокус с кнопки', () => {
  const ROWS: [string, View, Name, string][] = [
    ['схема', SCHEMA, 'Undo', 'Enter'],
    ['схема', SCHEMA, 'Redo', 'Space'],
    ['схема', SCHEMA, 'Undo', 'щелчок'],
    ['контракты', CONTRACTS, 'Undo', 'Space'],
    ['контракты', CONTRACTS, 'Redo', 'Enter'],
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
        if (way === 'щелчок') {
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

  // G-9: шаг сделан клавишей истории, пока фокус на кнопке
  test('схема, шаги клавишей истории при фокусе на кнопке', async ({ page }) => {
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

test('S-3: удержанный Enter проходит все шаги и останавливается', async ({ page }) => {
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
  await expect(undo).toHaveAttribute('data-downs', 'drrrrrrr'); // все восемь пришли на эту кнопку
  await expect.poll(() => SCHEMA.made(page)).toBe(0);
  await expectSpent(undo);
  await expect(undo).toHaveAttribute('data-blurs', '0');
  // «Повторить» хранит ровно три шага
  const redo = button(page, 'Redo');

  for (const made of [1, 2, 3]) {
    await expect(redo).toBeEnabled();
    await clickAt(page, redo);
    await expect.poll(() => SCHEMA.made(page)).toBe(made);
  }

  await expect(redo).toHaveAttribute('aria-disabled', 'true');
});

/** Стили кнопки и значка, когда переходы закончены. */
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

test.describe('S-6: недоступная кнопка выглядит как прежде', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`тема ${theme}: покой, мышь, фокус, подсказка, axe`, async ({ page }) => {
      await openWorld(page, AUTH_WORLD);
      await setTheme(page, theme);
      const undo = button(page, 'Undo');

      await expect(undo).toHaveAttribute('aria-disabled', 'true');
      await away(page);

      // образец: та же кнопка с настоящим `disabled`, как рисовалось до правки
      await undo.evaluate((target) => {
        const twin = target.cloneNode(true) as HTMLButtonElement;

        twin.removeAttribute('aria-disabled');
        twin.disabled = true;
        twin.dataset['testid'] = 'twin';
        target.after(twin);
      });
      const twin = page.getByTestId('twin');
      const rest = await look(undo);

      expect(rest[0]!.slice(0, 2)).toEqual(['0.5', 'not-allowed']);
      expect(rest).toEqual(await look(twin));
      await twin.hover({ force: true });
      const twinHover = await look(twin);

      await twin.evaluate((target) => target.remove());

      const tip = await tipOf(page, undo); // подсказка видна - наведение дошло
      const hover = await look(undo);

      expect(hover).toEqual(rest);
      expect(hover).toEqual(twinHover);
      await expect(undo).toHaveAccessibleName('Undo');
      await away(page);

      // фокус с клавиатуры: кнопка стоит сразу перед «Повторить», та перед «Сохранить»
      await page.locator('[data-testid=btn-save]:visible').focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(undo).toBeFocused();
      expect(await look(undo)).toEqual(rest);
      expect(await outline(undo)).toBeGreaterThanOrEqual(2);

      const result = await new AxeBuilder({ page }).include('header').analyze();
      const bad = result.violations.filter((violation) =>
        ['serious', 'critical'].includes(violation.impact ?? ''),
      );

      expect(
        bad.map((violation) => [violation.id, violation.nodes.map((node) => node.target)]),
      ).toEqual([]);
      const seen = [...result.passes, ...result.incomplete].flatMap((outcome) =>
        outcome.nodes.map((node) => node.html),
      );

      expect(
        seen.some((html) => html.includes('btn-undo') && html.includes('aria-disabled="true"')),
      ).toBe(true);

      // контроль: у доступной кнопки мышь меняет фон, подсказка и имя те же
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
