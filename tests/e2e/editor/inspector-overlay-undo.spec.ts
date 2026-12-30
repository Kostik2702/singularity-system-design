// SSD-405 (проверка SSD-408): пока открыто модальное окно, поля инспектора за ним не меняются нативным
// undo браузера из текстового поля окна (стек нативных правок общий на документ), и правка не уходит
// в модель. После закрытия окна поля снова редактируемы, отмена в поле и на листе работает как прежде.
//
// В окнах продукта текстовых полей нет, поэтому поле окна подкладывается тестом:
// - в настоящее окно настроек (Radix Dialog: role=dialog, aria-modal, aria-hidden на соседях, ловушка
//   фокуса) вставляется <input> внутрь содержимого окна;
// - «окно по атрибутам»: заранее вставленный в body блок с полем становится окном через setAttribute
//   (role=dialog, aria-modal, aria-hidden на #root) — так открывается и закрывается окно без вставки узлов;
// - «слой без роли»: блок с полем и aria-hidden на #root (так прячут страницу списки и поповеры Radix);
// - «inert»: блок с полем и inert на #root.
import { expect, test, type Page } from '@playwright/test';
import { closeSettings, openSettings } from '@tests/e2e/projects/support';
import {
  addSelectedNode,
  expectState,
  nodeByName,
  recordDialogs,
  reloadAndReopen,
  saveButton,
  startPersistent,
  byTestId,
} from '@tests/e2e/save/support';
import { blank } from './support';

test.use({ locale: 'en-US' });
test.beforeEach(({ page }) => {
  recordDialogs(page);
});

const UNDO = 'ControlOrMeta+z';
const NAME = 'Under';
const DESCRIPTION = 'Behind the window';

function name(page: Page) {
  return byTestId(page, 'inspector-name');
}

function description(page: Page) {
  return byTestId(page, 'inspector-description');
}

function testWindowInput(page: Page) {
  return byTestId(page, 'acc-window-input');
}

/**
 * Узел с именем NAME и описанием DESC, набранными в полях инспектора: у обоих полей есть шаги
 * нативной истории (сверху — описание, под ним — имя).
 */
async function withHistory(page: Page): Promise<void> {
  await startPersistent(page, { isAutosaveOn: false });
  await addSelectedNode(page, NAME);
  await description(page).fill(DESCRIPTION);
  await expect(description(page)).toHaveValue(DESCRIPTION);
}

/** Поля инспектора и узел на листе прежние. */
async function expectUnchanged(page: Page): Promise<void> {
  await expect(name(page)).toHaveValue(NAME);
  await expect(description(page)).toHaveValue(DESCRIPTION);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
}

type TestWindow = {
  title: string;
  open: (page: Page) => Promise<void>;
  close: (page: Page) => Promise<void>;
};

/** Блок с полем окна в body рядом с #root (как портал), пока без признаков окна. */
async function addHost(page: Page): Promise<void> {
  await page.evaluate(() => {
    const host = document.createElement('div');

    host.id = 'acc-host';
    const input = document.createElement('input');

    input.setAttribute('data-testid', 'acc-window-input');
    host.append(input);
    document.body.append(host);
  });
}

async function setOverlay(page: Page, attributes: { host: string[]; root: string }, on: boolean) {
  await page.evaluate(
    ({ attributes, on }) => {
      const host = document.getElementById('acc-host')!;
      const root = document.getElementById('root')!;

      for (const attribute of attributes.host) {
        const [key, value] = attribute.split('=') as [string, string];

        if (on) {
          host.setAttribute(key, value);
        } else {
          host.removeAttribute(key);
        }
      }

      const [rootKey, rootValue] = attributes.root.split('=') as [string, string];

      if (on) {
        root.setAttribute(rootKey, rootValue);
      } else {
        root.removeAttribute(rootKey);
      }
    },
    { attributes, on },
  );
}

function syntheticTestWindow(
  title: string,
  attributes: { host: string[]; root: string },
): TestWindow {
  return {
    title,
    open: async (page) => {
      await addHost(page);
      await setOverlay(page, attributes, true);
      await testWindowInput(page).focus();
      await expect(testWindowInput(page)).toBeFocused();
    },
    close: async (page) => {
      await setOverlay(page, attributes, false);
      await page.evaluate(() => document.getElementById('acc-host')!.remove());
      await expect(testWindowInput(page)).toHaveCount(0);
    },
  };
}

const WINDOWS: TestWindow[] = [
  {
    title: 'окно настроек (Radix) с подложенным полем',
    open: async (page) => {
      await openSettings(page);
      await page.getByRole('dialog').evaluate((dialog) => {
        const input = document.createElement('input');

        input.setAttribute('data-testid', 'acc-window-input');
        dialog.append(input);
      });
      await testWindowInput(page).click();
      await expect(testWindowInput(page)).toBeFocused();
    },
    close: closeSettings,
  },
  syntheticTestWindow('окно по атрибутам (role=dialog, aria-modal, aria-hidden на #root)', {
    host: ['role=dialog', 'aria-modal=true'],
    root: 'aria-hidden=true',
  }),
  syntheticTestWindow('слой без роли (aria-hidden на #root)', {
    host: [],
    root: 'aria-hidden=true',
  }),
  syntheticTestWindow('слой без роли (inert на #root)', { host: [], root: 'inert=' }),
];

for (const testWindow of WINDOWS) {
  test.describe(`Поля инспектора под окном — ${testWindow.title}`, () => {
    test(`${UNDO} в пустом поле окна не меняет поля инспектора и модель`, async ({ page }) => {
      await withHistory(page);
      await testWindow.open(page);

      for (let i = 0; i < 3; i++) {
        await page.keyboard.press(UNDO);
      }

      await expectUnchanged(page);
      await expect(testWindowInput(page)).toHaveValue('');
      await testWindow.close(page);
      await expectUnchanged(page);
    });

    test(`ввод в поле окна, затем ${UNDO} ×5: откатывается только поле окна`, async ({ page }) => {
      await withHistory(page);
      await testWindow.open(page);
      await page.keyboard.type('abc');
      await expect(testWindowInput(page)).toHaveValue('abc');

      for (let i = 0; i < 5; i++) {
        await page.keyboard.press(UNDO);
      }

      await expect(testWindowInput(page)).toHaveValue('');
      await expectUnchanged(page);
      await testWindow.close(page);
      await expectUnchanged(page);
    });

    test('после закрытия окна поля редактируемы, отмена в поле и на листе как прежде', async ({
      page,
    }) => {
      await withHistory(page);
      await testWindow.open(page);
      await page.keyboard.press(UNDO);
      await testWindow.close(page);
      await expect(name(page)).not.toHaveAttribute('readonly');
      await expect(description(page)).not.toHaveAttribute('readonly');
      // правка в поле доходит до модели
      await name(page).fill('After');
      await expect(nodeByName(page, 'After')).toHaveCount(1);
      // нативная отмена в самом поле возвращает прежнее имя
      await page.keyboard.press(UNDO);
      await expect(name(page)).toHaveValue(NAME);
      await expect(nodeByName(page, NAME)).toHaveCount(1);
      // правка описания и отмена на листе
      await description(page).fill('Edited');
      await blank(page);
      await page.keyboard.press(UNDO);
      await nodeByName(page, NAME).click();
      await expect(description(page)).toHaveValue(DESCRIPTION);
    });
  });
}

// SSD-431 (решение владельца по SSD-405 Q1): поле, оставшееся в фокусе при открытии окна без увода
// фокуса, теряет его как при обычном уходе из поля: черновик сброшен к значению модели (эталон — тот же
// ввод и уход из поля), модель не получает лишней правки; после закрытия поле снова редактируемо.
test('Окно без увода фокуса: поле теряет фокус, черновик сброшен к модели, после закрытия ввод работает', async ({
  page,
}) => {
  await withHistory(page);
  await name(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('  ');
  // до окна поле показывает черновик, модель обрезает пробелы
  await expect(name(page)).toHaveValue(`${NAME}  `);
  const testWindow = WINDOWS[1]!;

  await addHost(page);
  await setOverlay(
    page,
    { host: ['role=dialog', 'aria-modal=true'], root: 'aria-hidden=true' },
    true,
  );
  await expect(name(page)).not.toBeFocused();
  await expect(name(page)).toHaveAttribute('readonly');
  // как при обычном уходе из поля: значение модели без хвостовых пробелов
  await expect(name(page)).toHaveValue(NAME);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await testWindow.close(page);
  await expect(name(page)).not.toHaveAttribute('readonly');
  await name(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('X');
  await expect(name(page)).toHaveValue(`${NAME}X`);
  await expect(nodeByName(page, `${NAME}X`)).toHaveCount(1);
});

test('Три отмены под окном настроек, сохранение и перезагрузка: имя и описание на диске прежние', async ({
  page,
}) => {
  await withHistory(page);
  await WINDOWS[0]!.open(page);

  for (let i = 0; i < 3; i++) {
    await page.keyboard.press(UNDO);
  }

  await WINDOWS[0]!.close(page);
  await saveButton(page).click();
  await expectState(page, 'saved');
  await reloadAndReopen(page);
  // имя на диске: на листе один узел, и он называется NAME
  await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await nodeByName(page, NAME).click();
  await expectUnchanged(page);
});
