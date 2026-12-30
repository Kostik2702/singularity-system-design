// SSD-129 (по SSD-127): под открытым окном или раскрытым списком клавиши не принадлежат листу.
import { expect, test, type Page } from '@playwright/test';
import { openExportDialog } from '@tests/e2e/export/support';
import { dropNode, nodes, openEmptySheet, selectNode, takeSnapshot, tid } from './support';

test.use({ locale: 'en-US' });

function undo(page: Page) {
  return tid(page, 'btn-undo');
}

function redo(page: Page) {
  return tid(page, 'btn-redo');
}

/**
 * Два узла на листе, у обоих в истории есть что отменять и что повторять (третий узел брошен и отменён),
 * первый выделен. Без этого проверки «Control+z не меняет» были бы пустыми.
 */
async function prepareSheet(page: Page): Promise<void> {
  await openEmptySheet(page, 'Keys');
  await dropNode(page, 'service', 300, 300);
  await dropNode(page, 'client', 600, 300);
  await dropNode(page, 'database', 450, 520);
  await undo(page).click();
  await expect(nodes(page)).toHaveCount(2);
  await expect(undo(page)).toBeEnabled();
  await expect(redo(page)).toBeEnabled();
  await selectNode(page, nodes(page).first());
}

async function sheetState(page: Page) {
  const shot = await takeSnapshot(page);

  return {
    nodes: shot.nodes,
    undo: await undo(page).isEnabled(),
    redo: await redo(page).isEnabled(),
  };
}

type Window = { name: string; open: (page: Page) => Promise<void>; dialog: string };
const WINDOWS: Window[] = [
  { name: 'окно экспорта', open: openExportDialog, dialog: 'export-dialog' },
  {
    name: 'окно настроек',
    open: async (page) => {
      await tid(page, 'btn-settings').click();
      await expect(tid(page, 'settings-dialog')).toBeVisible();
    },
    dialog: 'settings-dialog',
  },
];
const KEYS = ['Delete', 'Backspace', 'Control+z', 'Control+Shift+z'] as const;

async function expectFocusInside(page: Page, dialog: string): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          document.querySelector(`[data-testid=${id}]`)?.contains(document.activeElement) === true,
        dialog,
      ),
    )
    .toBe(true);
}

/** Нажимает клавишу и убеждается, что ни лист, ни история не изменились; ждёт состояния, а не времени. */
async function expectKeyIgnored(
  page: Page,
  key: string,
  expected: Awaited<ReturnType<typeof sheetState>>,
) {
  await page.keyboard.press(key);
  await expect
    .poll(() => sheetState(page), { message: `${key}: лист и история не меняются` })
    .toEqual(expected);
  await expect(nodes(page)).toHaveCount(2);
}

for (const win of WINDOWS) {
  test.describe(`Редактор: клавиши листа под открытым окном — ${win.name}`, () => {
    const placements: { label: string; prepare: (page: Page) => Promise<void> }[] = [
      {
        label: 'фокус внутри окна',
        prepare: async (page) => expectFocusInside(page, win.dialog),
      },
      {
        label: 'фокус на body',
        prepare: async (page) => {
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          await expect
            .poll(() => page.evaluate(() => document.activeElement === document.body))
            .toBe(true);
        },
      },
    ];

    if (win.dialog === 'settings-dialog') {
      placements.push({
        label: 'раскрыт список языков',
        prepare: async (page) => {
          await tid(page, 'settings-language').click();
          await expect(page.getByRole('option').first()).toBeVisible();
        },
      });
    }

    for (const placement of placements) {
      for (const key of KEYS) {
        test(`K1: ${win.name}, ${placement.label}: ${key} не меняет лист и историю`, async ({
          page,
        }) => {
          await prepareSheet(page);
          const before = await sheetState(page);

          await win.open(page);
          await placement.prepare(page);

          await expectKeyIgnored(page, key, before);
          await expect(tid(page, win.dialog)).toBeVisible();
          await expect(nodes(page).first()).toHaveAttribute('data-selected', 'true');
        });
      }
    }

    test(`K3: ${win.name}: после закрытия клавиши снова работают (Delete удаляет, Control+z возвращает)`, async ({
      page,
    }) => {
      await prepareSheet(page);
      await win.open(page);

      if (win.dialog === 'settings-dialog') {
        await tid(page, 'settings-language').click();
        await expect(page.getByRole('option').first()).toBeVisible();
        await page.keyboard.press('Escape'); // сначала закрывается список
        await expect(page.getByRole('option')).toHaveCount(0);
        await expect(tid(page, win.dialog)).toBeVisible();
      }

      await page.keyboard.press('Escape');
      await expect(tid(page, win.dialog)).toHaveCount(0);
      await expect(nodes(page).first()).toHaveAttribute('data-selected', 'true');

      await page.keyboard.press('Delete');
      await expect(nodes(page)).toHaveCount(1);
      await page.keyboard.press('Control+z');
      await expect(nodes(page)).toHaveCount(2);
      await page.keyboard.press('Control+Shift+z');
      await expect(nodes(page)).toHaveCount(1);
      await page.keyboard.press('Control+z');
      await expect(nodes(page)).toHaveCount(2);
      await selectNode(page, nodes(page).first());
      await page.keyboard.press('Backspace');
      await expect(nodes(page)).toHaveCount(1);
    });

    test(`K4: ${win.name}: Control+s не закрывает окно и не ломает страницу`, async ({ page }) => {
      const errors: string[] = [];

      page.on('pageerror', (error) => errors.push(error.message));
      await prepareSheet(page);
      const before = await sheetState(page);

      await win.open(page);

      await page.keyboard.press('Control+s');
      await expect(tid(page, win.dialog)).toBeVisible();
      await expect.poll(() => sheetState(page)).toEqual(before);

      await page.keyboard.press('Escape');
      await expect(tid(page, win.dialog)).toHaveCount(0);
      await expect(tid(page, 'canvas')).toBeVisible();
      await expect(nodes(page)).toHaveCount(2);
      expect(errors, 'ошибок страницы нет').toEqual([]);
    });
  });
}

test.describe('Редактор: клавиши листа под раскрытым списком панели свойств', () => {
  for (const key of ['Delete', 'Control+z'] as const) {
    test(`K2: раскрыт список типа в панели свойств (без окна): ${key} не меняет лист`, async ({
      page,
    }) => {
      await prepareSheet(page);
      const before = await sheetState(page);

      await tid(page, 'inspector-type').click();
      await expect(page.getByRole('option').first()).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await expectKeyIgnored(page, key, before);

      await page.keyboard.press('Escape');
      await expect(page.getByRole('option')).toHaveCount(0);
      await page.keyboard.press('Delete');
      await expect(nodes(page)).toHaveCount(1);
      await page.keyboard.press('Control+z');
      await expect(nodes(page)).toHaveCount(2);
    });
  }
});
