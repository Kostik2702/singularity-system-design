/// <reference lib="dom" />
// SSD-921: зажатый Enter или пробел действует только там, где клавишу нажали. Сценарии S-1…S-4, S-6 и S-7 тикета,
// каждая строка Examples; S-5 (окно «Схема сохранена отдельно») - в tests/e2e/save/saved-apart.spec.ts. Ожидания - из
// FR-1…FR-6. Повтор настоящий: `keyboard.down` без `up` приходит с `repeat: true` тому, кто в фокусе.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { blockOf, editor } from '@tests/fixtures/contracts/two-files';
import {
  AUTH_WORLD,
  enterContracts,
  fileText,
  http,
  openWorld,
  selectEdge,
} from '@tests/e2e/contracts/support/world';
import { createSchema, FIRST_SCHEMA, schemaItem, setAutosave } from '@tests/e2e/save/support';
import { blank, nodes, openEmptySheet, byTestId } from './support';

test.use({ locale: 'en-US' });

type Key = 'Enter' | ' ';

function nameOf(key: Key) {
  return key === ' ' ? 'пробел' : key;
}

function button(on: Page | Locator, name: string) {
  return on.getByRole('button', { name, exact: true });
}

function dialog(page: Page) {
  return page.getByRole('dialog');
}

function trash(page: Page, name: string) {
  return button(schemaItem(page, name), 'Delete diagram');
}

function listbox(page: Page) {
  return page.getByRole('listbox');
}

function undo(page: Page) {
  return page.locator('[data-testid=btn-undo]:visible');
}

/** Два кадра: фокус переведён раньше следующего повтора, как между повторами настоящей клавиши. */
function drawn(page: Page) {
  return page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

async function press(page: Page, key: Key, times: number): Promise<void> {
  for (let i = 0; i < times; i++) {
    await page.keyboard.down(key);
    await drawn(page);
  }
}

/** Нажатие, `repeats` автоповторов, отпускание. Проверяет, что повторы до страницы дошли. */
async function hold(page: Page, key: Key, repeats: number): Promise<void> {
  await page.evaluate(() => {
    const seen = { repeats: 0 };

    Object.assign(window, { __held: seen });
    window.addEventListener('keydown', (event) => event.repeat && seen.repeats++, true);
  });
  await press(page, key, repeats + 1);
  await page.keyboard.up(key);
  await drawn(page);
  const seen = await page.evaluate(
    () => (window as unknown as { __held: { repeats: number } }).__held.repeats,
  );

  expect(seen).toBe(repeats);
}

/** Считает, сколько раз на странице появлялся `selector`: мигание видно, даже если конец случайно верен. */
async function countShown(page: Page, selector: string): Promise<() => Promise<number>> {
  await page.evaluate((selection) => {
    const seen = { shown: 0 };

    Object.assign(window, { __shown: seen });
    let there = document.querySelector(selection);

    new MutationObserver(() => {
      const now = document.querySelector(selection);

      if (now !== null && now !== there) {
        seen.shown++;
      }

      there = now;
    }).observe(document, { childList: true, subtree: true });
  }, selector);

  return () =>
    page.evaluate(() => (window as unknown as { __shown: { shown: number } }).__shown.shown);
}

async function openSettings(page: Page): Promise<void> {
  await button(page, 'Settings').click();
  await expect(byTestId(page, 'settings-dialog')).toBeVisible();
}

test.describe('S-1: вопрос об удалении открыт один раз', () => {
  for (const [visited, key] of [
    [false, 'Enter'],
    [true, 'Enter'],
    [false, ' '],
  ] as const) {
    test(`${visited ? 'после контрактов' : 'без контрактов'}, ${nameOf(key)}`, async ({ page }) => {
      await openWorld(page, AUTH_WORLD);
      await createSchema(page, 'X');

      if (visited) {
        await schemaItem(page, FIRST_SCHEMA).click();
        await selectEdge(page, 'Web App', 'Auth Service');
        await enterContracts(page);
        await button(page, 'Back to schema').first().click();
        await expect(byTestId(page, 'contracts-entry')).toBeFocused();
        await schemaItem(page, 'X').click();
        await expect(schemaItem(page, 'X')).toHaveAttribute('data-active', 'true');
      }

      const shown = await countShown(page, '[role=dialog]');

      await trash(page, FIRST_SCHEMA).focus();
      await hold(page, key, 11);
      await expect(dialog(page)).toHaveCount(1);
      await expect(button(dialog(page), 'Cancel')).toBeFocused();
      expect(await shown()).toBe(1);
      await expect(byTestId(page, 'schema-item')).toHaveCount(2);
      await page.keyboard.press('Enter');
      await expect(dialog(page)).toHaveCount(0);
      await expect(trash(page, FIRST_SCHEMA)).toBeFocused();
      await expect(byTestId(page, 'schema-item')).toHaveCount(2);
    });
  }
});

test.describe('S-2: ответ на вопрос один', () => {
  for (const [name, key] of [
    ['Cancel', 'Enter'],
    ['Delete', 'Enter'],
    ['Delete', ' '],
  ] as const) {
    test(`«${name}», ${nameOf(key)}`, async ({ page }) => {
      await openWorld(page, AUTH_WORLD);
      await createSchema(page, 'B');
      await createSchema(page, 'X');
      await trash(page, FIRST_SCHEMA).click();
      await button(dialog(page), name).focus();
      const shown = await countShown(page, '[role=dialog]');

      await hold(page, key, 11);
      await expect(dialog(page)).toHaveCount(0);
      expect(await shown()).toBe(0);
      await expect(schemaItem(page, 'X')).toHaveAttribute('data-active', 'true');

      if (name === 'Cancel') {
        await expect(byTestId(page, 'schema-item')).toHaveCount(3);
        await expect(trash(page, FIRST_SCHEMA)).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(dialog(page)).toHaveCount(1);
      } else {
        await expect(byTestId(page, 'schema-item')).toHaveCount(2);
        await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(0);
        await expect(schemaItem(page, 'B').getByRole('button').first()).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(schemaItem(page, 'B')).toHaveAttribute('data-active', 'true');
      }
    });
  }
});

test.describe('S-3: удержание на том же элементе прежнее', () => {
  const cache = (page: Page) => page.locator('[data-testid=palette-item][data-node-type=cache]');

  test('тип в палитре: восемь узлов рядами', async ({ page }) => {
    await openEmptySheet(page);
    await cache(page).focus();
    await hold(page, 'Enter', 7);
    await expect(nodes(page)).toHaveCount(8);
    await expect(cache(page)).toBeFocused();
    const places = await nodes(page).evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();

        return `${Math.round(box.x)} ${Math.round(box.y)}`;
      }),
    );

    expect(new Set(places).size).toBe(8);
  });

  test('«Отменить»: три шага из трёх, фокус на кнопке', async ({ page }) => {
    await openEmptySheet(page);
    await cache(page).focus();

    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Enter');
    }

    await expect(nodes(page)).toHaveCount(3);
    await undo(page).focus();
    await press(page, 'Enter', 2);
    await expect(nodes(page)).toHaveCount(1); // шаг за шагом: нажатие и один повтор - два шага
    await press(page, 'Enter', 6);
    await page.keyboard.up('Enter');
    await expect(nodes(page)).toHaveCount(0);
    await expect(undo(page)).toBeFocused();
  });

  test('многострочное описание узла: шесть новых строк', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await nodes(page).filter({ hasText: 'Billing' }).click();
    const text = byTestId(page, 'inspector').getByRole('textbox', { name: 'Description' });

    expect(await text.evaluate((element) => element.tagName)).toBe('TEXTAREA');
    await text.focus();
    await hold(page, 'Enter', 5);
    await expect(text).toHaveValue('\n'.repeat(6));
  });
});

test.describe('S-4: список, открытый зажатой клавишей, ничего не выбирает', () => {
  for (const key of ['Enter', ' '] as const) {
    for (const repeats of [11, 10]) {
      test(`${nameOf(key)}, повторов ${repeats}`, async ({ page }) => {
        await openWorld(page, AUTH_WORLD);
        await openSettings(page);
        const language = byTestId(page, 'settings-language');

        await language.click();
        await page.getByRole('option', { name: 'Русский' }).click();
        await expect(language).toHaveText('Русский');
        await language.focus();
        const shown = await countShown(page, '[role=listbox]');

        await hold(page, key, repeats);
        await expect(listbox(page)).toHaveCount(1);
        expect(await shown()).toBe(1);
        await expect(language).toHaveText('Русский');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect(listbox(page)).toHaveCount(0);
        await expect(language).toHaveText('Українська');
      });
    }
  }
});

test.describe('S-6: экран сменился под зажатым Enter', () => {
  const entry = (page: Page) => byTestId(page, 'contracts-entry');
  const firstRow = (page: Page) => page.locator('[data-row-key="e_web_auth/c1"]');
  const level = (page: Page) => byTestId(page, 'contracts-view');

  test('«Контракты»: открыт список, ни один контракт не открыт', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Web App', 'Auth Service');
    await entry(page).focus();
    await page.keyboard.down('Enter');
    await expect(firstRow(page)).toBeFocused();
    await press(page, 'Enter', 5);
    await page.keyboard.up('Enter');
    await drawn(page);
    await expect(level(page)).toHaveAttribute('data-level', 'list');
    await expect(firstRow(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(level(page)).toHaveAttribute('data-level', 'detail');
  });

  test('«К схеме»: открыт лист, контракты снова не открылись', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await button(page, 'Back to schema').first().focus();
    await page.keyboard.down('Enter');
    await expect(entry(page)).toBeFocused();
    await press(page, 'Enter', 5);
    await page.keyboard.up('Enter');
    await drawn(page);
    await expect(level(page)).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(firstRow(page)).toBeFocused();
  });

  test('«К проектам»: открыт список проектов, проект не открыт', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await byTestId(page, 'btn-back').focus();
    // первые 400 мс после смены экрана кнопка не слушает клавишу, которой его открыли (SSD-377)
    await page.evaluate(() => new Promise((done) => setTimeout(done, 450)));
    await page.keyboard.down('Enter');
    // фокус сам встаёт на строку проекта: повторы идут ей
    await expect(byTestId(page, 'project-row')).toBeFocused();
    await press(page, 'Enter', 5);
    await page.keyboard.up('Enter');
    await drawn(page);
    await expect(byTestId(page, 'create-project')).toBeVisible();
    await expect(byTestId(page, 'btn-back')).toHaveCount(0);
    await expect(dialog(page)).toHaveCount(0);
    await expect(byTestId(page, 'project-row')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'title-block')).toBeVisible();
  });
});

test.describe('S-7: выключатель под зажатой клавишей переключается один раз', () => {
  const settingsWrites = (page: Page) =>
    page.evaluate(
      () =>
        window
          .__SSD_TEST__!.takeLog()
          .filter((entry) => entry.op === 'writeText' && entry.path === '/settings.json').length,
    );
  const PLACES = [
    {
      what: 'строка состояния',
      open: async (page: Page) => {
        await openWorld(page, AUTH_WORLD);
        await setAutosave(page, { isOn: false });

        return byTestId(page, 'autosave-switch');
      },
    },
    {
      what: '«Настройки» экрана проекта',
      open: async (page: Page) => {
        await openWorld(page, AUTH_WORLD);
        await setAutosave(page, { isOn: false });
        await openSettings(page);

        return byTestId(page, 'settings-autosave');
      },
    },
    {
      what: '«Настройки» списка проектов',
      open: async (page: Page) => {
        await page.goto('/?storage=session');
        await openSettings(page);
        const autosave = byTestId(page, 'settings-autosave');

        if (await autosave.isChecked()) {
          await autosave.click();
        }

        return autosave;
      },
    },
  ];

  for (const { what, open } of PLACES) {
    for (const repeats of [11, 10]) {
      test(`${what}, Enter, повторов ${repeats}: одна запись настроек`, async ({ page }) => {
        const toggle = await open(page);

        await expect(toggle).not.toBeChecked();
        await toggle.focus();
        await page.evaluate(() => {
          window.__SSD_TEST__!.startLog();
          window.__SSD_TEST__!.takeLog();
        });
        await hold(page, 'Enter', repeats);
        await expect(toggle).toBeChecked();
        await expect(toggle).toBeFocused();
        const saved = async () =>
          (JSON.parse((await fileText(page, '/settings.json')) ?? '{}') as { autosave?: boolean })
            .autosave;

        await expect.poll(saved).toBe(true);
        expect(await settingsWrites(page)).toBe(1);
        await page.keyboard.press('Enter');
        await expect(toggle).not.toBeChecked();
        await expect.poll(saved).toBe(false);
        expect(await settingsWrites(page)).toBe(1);
      });
    }
  }

  for (const key of ['Enter', ' '] as const) {
    for (const repeats of [11, 10]) {
      test(`«Обяз.», ${nameOf(key)}, повторов ${repeats}: один шаг истории`, async ({ page }) => {
        const body = [{ id: 'f_a', name: 'a', type: 'string' }];

        await openWorld(page, {
          ...AUTH_WORLD,
          contracts: { e_web_auth: [http('c1', { title: 'A', body })] },
        });
        await selectEdge(page, 'Web App', 'Auth Service');
        await enterContracts(page);
        await page.locator('[data-row-key="e_web_auth/c1"]').click();
        await button(page, 'Edit').click();
        const required = blockOf(editor(page), 'Request body').getByRole('switch', {
          name: 'Req.',
        });

        await expect(required).not.toBeChecked();
        await required.focus();
        await hold(page, key, repeats);
        await expect(required).toBeChecked();
        await expect(required).toBeFocused();
        await undo(page).click();
        await expect(required).not.toBeChecked();
        await expect(undo(page)).toBeDisabled();
        await page.locator('[data-testid=btn-redo]:visible').click();
        await expect(required).toBeChecked();
        await required.focus();
        await page.keyboard.press('Enter');
        await expect(required).not.toBeChecked();
      });
    }
  }
});

// Правило держит экран проекта целиком, а не только лист: «Настройки» открыты, список языка под клавишей не раскрыт.
test.describe('правило действует на каждом виде экрана проекта (FR-3)', () => {
  const heldSettings = async (page: Page) => {
    const shown = await countShown(page, '[role=listbox]');

    await button(page, 'Settings').focus();
    await page.keyboard.down('Enter');
    await expect(byTestId(page, 'settings-language')).toBeFocused();
    await press(page, 'Enter', 5);
    await page.keyboard.up('Enter');
    await drawn(page);
    await expect(dialog(page)).toHaveCount(1);
    expect(await shown()).toBe(0);
    await page.keyboard.press('Enter');
    await expect(listbox(page)).toHaveCount(1);
  };

  test('открыта схема', async ({ page }) => {
    await openWorld(page, AUTH_WORLD);
    await blank(page);
    await heldSettings(page);
  });

  test('в проекте нет схем', async ({ page }) => {
    await page.goto('/?storage=session');
    await byTestId(page, 'create-project').click();
    await dialog(page).locator('input').fill('Bare');
    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
    await heldSettings(page);
  });

  test('проект не прочитан', async ({ page }) => {
    const { contractsPath } = await openWorld(page, AUTH_WORLD);

    await byTestId(page, 'btn-back').click();
    await expect(byTestId(page, 'project-row')).toHaveCount(1);
    await page.evaluate(
      (path) => window.__SSD_TEST__!.putFile(path, '{bad'),
      contractsPath.replace(/\/schemas\/.*$/, '/project.json'),
    );
    await byTestId(page, 'project-row').click();
    await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'failed');
    await heldSettings(page);
  });
});
