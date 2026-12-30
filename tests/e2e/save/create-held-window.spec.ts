/// <reference lib="dom" />
// SSD-905, S-9: окно приложения закрывают, пока новая схема Z создаётся. Окно ждёт записей и подтверждённого, но не ответа
// человека. Tauri поддельный (tests/e2e/platform/support.ts): записи держат руками, закрытие шлют как событие окна.
import { expect, test, type Page } from '@playwright/test';
import {
  diskFiles,
  expectFakeComplete,
  fakeTauri,
  holdWrites,
  releaseWrites,
  requestClose,
} from '@tests/e2e/platform/support';
import { createProject, openSheet } from '@tests/e2e/projects/support';
import { createSchema, setAutosave } from './support';
import { answer, dialogs, field, getPaletteItem, pause } from './gesture-support';
import {
  answerDelete,
  exportWindow,
  pencil,
  plusEnter,
  pressPlus,
  rename,
  trash,
} from './held-support';
import { byTestId } from './support';

test.use({ locale: 'en-US' });

const DIAGRAM_ONE = 'Diagram 1';
const XRAY = 'Xray';
const DIAGRAM_THREE = 'Diagram 3';

function destroyed(page: Page) {
  return page.evaluate(
    () => (window as unknown as { __FAKE_TAURI__: { destroyed: number } }).__FAKE_TAURI__.destroyed,
  );
}

/** Названия по project.json; у каждой схемы есть её файл с тем же названием. */
async function names(page: Page): Promise<string[]> {
  const files = await diskFiles(page);
  const root = Object.keys(files).find((key) => key.endsWith('/project.json'))!;
  const { schemas } = JSON.parse(files[root]!) as { schemas: { name: string; file: string }[] };

  for (const schema of schemas) {
    expect(JSON.parse(files[root.replace(/project\.json$/, schema.file)]!)).toMatchObject({
      name: schema.name,
    });
  }

  return schemas.map((schema) => schema.name);
}

async function open(page: Page, autosave = true): Promise<void> {
  await fakeTauri(page);
  await page.goto('/');
  await createProject(page, 'Chat');
  await openSheet(page);
  await createSchema(page, XRAY);
  await setAutosave(page, { isOn: autosave });
  await expect.poll(() => names(page)).toEqual([DIAGRAM_ONE, XRAY]);
}

function guard(page: Page) {
  return byTestId(page, 'close-guard-dialog');
}

const ROWS: Record<string, { act(page: Page): Promise<unknown>; disk: string[] }> = {
  'открыто поле имени A с буквами': {
    act: (page) => rename(page, { from: DIAGRAM_ONE, to: 'Нов' }),
    disk: [DIAGRAM_ONE, XRAY, DIAGRAM_THREE],
  },
  'открыт вопрос об удалении A': {
    act: (page) => trash(page, DIAGRAM_ONE),
    disk: [DIAGRAM_ONE, XRAY, DIAGRAM_THREE],
  },
  'открыто окно экспорта': {
    act: async (page) => {
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
    },
    disk: [DIAGRAM_ONE, XRAY, DIAGRAM_THREE],
  },
  'A переименовали, Enter': {
    act: async (page) => (
      await rename(page, { from: DIAGRAM_ONE, to: 'Нов' }),
      await page.keyboard.press('Enter')
    ),
    disk: ['Нов', XRAY, DIAGRAM_THREE],
  },
  'A переименовали и удалили X': {
    act: async (page) => {
      await rename(page, { from: DIAGRAM_ONE, to: 'Нов' });
      await page.keyboard.press('Enter');
      await trash(page, XRAY);
      await answerDelete(page, 'Delete');
    },
    disk: ['Нов', DIAGRAM_THREE],
  },
  'нажат второй «+»': { act: (page) => pressPlus(page), disk: [DIAGRAM_ONE, XRAY, DIAGRAM_THREE] },
};

for (const [name, row] of Object.entries(ROWS)) {
  test(`S-9: ${name}: окно закрылось само после записи`, async ({ page }) => {
    await open(page);
    await holdWrites(page);
    await plusEnter(page);
    await row.act(page);
    await requestClose(page);
    await pause(page, 500);
    expect(await destroyed(page), 'пока Z пишется, окно ждёт').toBe(0);
    expect(await names(page)).toEqual([DIAGRAM_ONE, XRAY]);
    await releaseWrites(page);
    await expect.poll(() => destroyed(page)).toBe(1);
    await expect(guard(page)).toHaveCount(0);
    expect(await names(page)).toEqual(row.disk);
    // окно ещё живо в проверке: больше ничего не записано
    await pause(page, 500);
    expect(await names(page)).toEqual(row.disk);
    await expectFakeComplete(page);
  });
}

// Повторная проверка: G-36, G-39 ------------------------------------------------------------------------

/** Вопрос о закрытии один, поле под ним не открылось и ничего не записало; после «Отмены» экран живой. */
async function oneQuestion(page: Page, list: string[]): Promise<void> {
  await expect(guard(page)).toHaveCount(1);
  await pause(page, 600);
  expect(await names(page)).toEqual(list);
  await expect(dialogs(page)).toHaveCount(1);
  await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
  await byTestId(page, 'close-guard-cancel').click();
  await expect(dialogs(page)).toHaveCount(0);
  expect(await destroyed(page)).toBe(0);
  await expect(field(page)).toHaveCount(0);
  await pressPlus(page);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
  expect(await names(page)).toEqual(list);
}

test('G-36: X не сохранена, автосохранения нет, второй «+», окно закрывают: лишней схемы нет', async ({
  page,
}) => {
  await open(page, false);
  await getPaletteItem(page, 'queue').click();
  await holdWrites(page);
  await pressPlus(page);
  await expect(field(page)).toBeFocused();
  await pressPlus(page);
  await requestClose(page);
  await releaseWrites(page);
  await oneQuestion(page, [DIAGRAM_ONE, XRAY, DIAGRAM_THREE]);
});
test('G-36: имя A подтвердили, второй «+», окно закрывают, запись имени отказала: лишней схемы нет', async ({
  page,
}) => {
  await open(page);
  await holdWrites(page);
  await plusEnter(page);
  await rename(page, { from: DIAGRAM_ONE, to: 'Нов' });
  await page.keyboard.press('Enter');
  await pressPlus(page);
  await requestClose(page);
  await page.evaluate(() => {
    type Invoke = (
      command: string,
      payload: unknown,
      init?: { headers?: Record<string, string> },
    ) => Promise<unknown>;
    const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } })
      .__TAURI_INTERNALS__;
    const real = tauri.invoke;

    tauri.invoke = (command, payload, init) =>
      command === 'write_file_atomic' &&
      decodeURIComponent(init?.headers?.['path'] ?? '').endsWith('/diagram-1.json')
        ? Promise.reject(new Error('no space left'))
        : real(command, payload, init);
  });
  await releaseWrites(page);
  await expect(guard(page)).toHaveCount(1);
  await pause(page, 600);
  // поле имени с набранным остаётся: запись отказала
  expect(await names(page)).toEqual([DIAGRAM_ONE, XRAY, DIAGRAM_THREE]);
  await expect(dialogs(page)).toHaveCount(1);
  await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
});

for (const kind of ['новой схемы', 'переименования']) {
  for (const text of ['с буквами', 'нетронутое']) {
    test(`G-39: вопрос о закрытии над полем ${kind}, ${text}: ничего не записано, курсор прежний`, async ({
      page,
    }) => {
      await open(page, false);
      await getPaletteItem(page, 'queue').click();

      if (kind === 'новой схемы') {
        await pressPlus(page);
      } else {
        await pencil(page, DIAGRAM_ONE);
      }

      await expect(field(page)).toBeFocused();
      // щелчок, которым открыли поле, давно кончился
      await pause(page, 300);

      if (text === 'с буквами') {
        await page.keyboard.type('Новое');

        for (let i = 0; i < 2; i += 1) {
          await page.keyboard.press('ArrowLeft');
        }
      }

      const now = () =>
        field(page).evaluate((element: HTMLInputElement) => [
          element.value,
          element.selectionStart,
          element.selectionEnd,
        ]);
      const before = await now();

      for (const close of ['мышью', 'клавишей']) {
        await requestClose(page);
        await expect(guard(page)).toBeVisible();
        await pause(page, 300);
        await expect(dialogs(page), close).toHaveCount(1);
        expect(await names(page)).toEqual([DIAGRAM_ONE, XRAY]);

        if (close === 'мышью') {
          await byTestId(page, 'close-guard-cancel').click();
        } else {
          await page.keyboard.press('Escape');
        }

        await expect(guard(page)).toHaveCount(0);
        await expect(field(page)).toBeFocused();
        await expect.poll(now).toEqual(before);
      }

      await page.keyboard.type('ю');
      // нетронутое название выделено целиком, буква заменяет его, как и до вопроса
      const name = text === 'с буквами' ? 'Новюое' : 'ю';

      await expect(field(page)).toHaveValue(name);
      await page.keyboard.press('Enter');

      if (kind === 'новой схемы') {
        await answer(page, 'save');
      }

      await expect
        .poll(() => names(page))
        .toEqual(kind === 'новой схемы' ? [DIAGRAM_ONE, XRAY, name] : [name, XRAY]);
    });
  }
}

// Нажатие в самом поле - не нажатие мимо него: кнопка ещё нажата или только что отпущена, а вопрос встал сам.
for (const kind of ['новой схемы', 'переименования']) {
  for (const when of ['кнопка нажата в поле', 'сразу после щелчка, которым поле открыли']) {
    test(`G-39: вопрос о закрытии, ${when} ${kind}: ничего не записано, поле прежнее`, async ({
      page,
    }) => {
      await open(page, false);
      await getPaletteItem(page, 'queue').click();
      const held = when.startsWith('кнопка');

      if (kind === 'новой схемы') {
        await pressPlus(page);
      } else {
        await pencil(page, DIAGRAM_ONE);
      }

      if (held) {
        await expect(field(page)).toBeFocused();
        await page.keyboard.type('Новое');
        // щелчок, которым открыли поле, давно кончился
        await pause(page, 300);
        const box = (await field(page).boundingBox())!;

        await page.mouse.move(box.x + 20, box.y + box.height / 2);
        await page.mouse.down();
      }

      await requestClose(page);
      await expect(guard(page)).toHaveCount(1);
      await pause(page, 400);

      if (held) {
        await page.mouse.up();
      }

      await pause(page, 300);
      await expect(dialogs(page)).toHaveCount(1);
      await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
      expect(await names(page)).toEqual([DIAGRAM_ONE, XRAY]);
      await byTestId(page, 'close-guard-cancel').click();
      await expect(field(page)).toBeFocused();

      const valueLeft = () => {
        if (held) {
          return 'Новое';
        }

        if (kind === 'новой схемы') {
          return DIAGRAM_THREE;
        }

        return DIAGRAM_ONE;
      };

      await expect(field(page)).toHaveValue(valueLeft());
      expect(await names(page)).toEqual([DIAGRAM_ONE, XRAY]);
    });
  }
}
