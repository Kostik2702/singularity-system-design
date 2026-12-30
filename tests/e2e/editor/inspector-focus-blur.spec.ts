// SSD-431 (проверка): поле инспектора, оставшееся в фокусе при открытии окна, теряет фокус; ввод в модели
// один раз (один шаг истории); после закрытия окна ввод работает; Ctrl/Cmd+Z под окном не меняет модель.
import { expect, test, type Page } from '@playwright/test';
import {
  addSelectedNode,
  nodeByName,
  recordDialogs,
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

function name(page: Page) {
  return byTestId(page, 'inspector-name');
}

type TestWindow = { title: string; opener: string; closer: string; dialog: string };
const WINS: TestWindow[] = [
  { title: 'настройки', opener: 'btn-settings', closer: 'settings-done', dialog: 'settings-done' },
  { title: 'экспорт', opener: 'btn-export', closer: 'export-cancel', dialog: 'export-dialog' },
  { title: 'уход', opener: 'btn-back', closer: 'leave-cancel', dialog: 'leave-dialog' },
];

function readActive(page: Page) {
  return page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;

    return active ? `${active.tagName}#${active.getAttribute('data-testid') ?? ''}` : 'none';
  });
}

async function setup(page: Page) {
  await startPersistent(page, { isAutosaveOn: false });
  const node = await addSelectedNode(page, NAME);

  await blank(page);
  await node.click();
  await name(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('Q');
  await expect(nodeByName(page, NAME + 'Q')).toHaveCount(1);
  await expect(name(page)).toBeFocused();
}

test('Эталон одного шага: ввод и щелчок по пустому листу, одна отмена возвращает исходное имя', async ({
  page,
}) => {
  await setup(page);
  await blank(page);
  await page.keyboard.press(UNDO);
  // эталон (запись истории: имя узла сливается в один шаг): одна отмена возвращает исходное имя
  await expect(nodeByName(page, 'Service')).toHaveCount(1);
  await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
});

for (const testWindow of WINS) {
  for (const mode of ['mouse', 'programmatic'] as const) {
    test(`${testWindow.title} / ${mode}: поле теряет фокус, ввод после закрытия, один шаг, отмена под окном`, async ({
      page,
    }) => {
      await setup(page);
      const op = byTestId(page, testWindow.opener);

      if (mode === 'mouse') {
        await op.click();
      } else {
        await op.evaluate((element) => (element as HTMLElement).click());
      }

      await expect(byTestId(page, testWindow.dialog)).toBeVisible();
      // К1: поле не в фокусе
      expect(await readActive(page)).not.toBe('INPUT#inspector-name');
      await expect(nodeByName(page, NAME + 'Q')).toHaveCount(1);

      // К2: отмена под окном не меняет модель
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press(UNDO);
      }

      await expect(nodeByName(page, NAME + 'Q')).toHaveCount(1);
      await byTestId(page, testWindow.closer).click();
      await expect(byTestId(page, testWindow.dialog)).toBeHidden();
      await expect(name(page)).not.toHaveAttribute('readonly');
      // один шаг: щелчок по листу и одна отмена возвращают значение до ввода целиком (эталон REF)
      await blank(page);
      await page.keyboard.press(UNDO);
      await expect(nodeByName(page, 'Service')).toHaveCount(1);
      await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
      await page.keyboard.press(
        UNDO.replace('z', 'Shift+z').replace('Meta+Shift+Shift+z', 'Meta+Shift+z'),
      );
      await nodeByName(page, NAME + 'Q').click();
      await name(page).click();
      await page.keyboard.press('End');
      await page.keyboard.type('W');
      await expect(nodeByName(page, NAME + 'QW')).toHaveCount(1);
      await expect(name(page)).toHaveValue(NAME + 'QW');
    });
  }
}

// Окно без автофокуса (атрибуты на #root, как в inspector-overlay-undo.spec.ts): поле остаётся в фокусе
test('окно без забора фокуса: поле теряет фокус, ввод один раз, после закрытия ввод работает', async ({
  page,
}) => {
  await setup(page);
  await page.evaluate(() => {
    const host = document.createElement('div');

    host.id = 'acc-host';
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-modal', 'true');
    host.innerHTML = '<button data-testid="acc-btn">b</button>';
    document.body.append(host);
    document.getElementById('root')!.setAttribute('aria-hidden', 'true');
  });
  await expect(name(page)).toHaveAttribute('readonly');
  expect(await readActive(page)).not.toBe('INPUT#inspector-name');
  await expect(nodeByName(page, NAME + 'Q')).toHaveCount(1);

  for (let i = 0; i < 3; i++) {
    await page.keyboard.press(UNDO);
  }

  await expect(nodeByName(page, NAME + 'Q')).toHaveCount(1);
  await page.evaluate(() => {
    document.getElementById('acc-host')!.remove();
    document.getElementById('root')!.removeAttribute('aria-hidden');
  });
  await expect(name(page)).not.toHaveAttribute('readonly');
  await name(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('W');
  await expect(nodeByName(page, NAME + 'QW')).toHaveCount(1);
});
