/// <reference lib="dom" />
// SSD-910 (tester): жёлтая полоса над листом с числом узлов и изломов за границей ±8000. S-1..S-4 тикета,
// правки, меняющие число, крестик и соседние полосы. Тексты и числа посчитаны от руки.
import { expect, test, type Page } from '@playwright/test';
import { connect, byTestId } from '@tests/e2e/editor/support';
import { enterContracts } from '@tests/e2e/contracts/support/world';
import { openSeeded, seedProjects } from '@tests/e2e/export/support';
import {
  bendElements,
  expectBends,
  expectNode,
  expectUntouched,
  fileOf,
  grab,
  nodeElement,
  openSheet,
  panTo,
  pickEdge,
  redo,
  sheetText,
  undo,
  type Sheet,
} from './sheet-limit-support';

const BEYOND = /за границей листа|beyond the sheet limit|за межею аркуша/;

function bar(page: Page) {
  return page.getByRole('status').filter({ hasText: BEYOND });
}

const PREFIX = {
  ru: 'Узлов и изломов за границей листа: ',
  en: 'Nodes and bends beyond the sheet limit: ',
  uk: 'Вузлів і зламів за межею аркуша: ',
} as const;
const CLOSE = { ru: 'Закрыть', en: 'Dismiss', uk: 'Закрити' } as const;

type Language = keyof typeof PREFIX;

/** Полоса ровно одна, и число в ней это `count`; при 0 её нет. */
async function expectCount(page: Page, count: number, language: Language = 'en') {
  if (count === 0) {
    return expect(bar(page)).toHaveCount(0);
  }

  await expect(bar(page)).toHaveCount(1);
  await expect(bar(page)).toContainText(`${PREFIX[language]}${count}.`);
}

function close(page: Page, language: Language = 'en') {
  return bar(page).getByRole('button', { name: CLOSE[language], exact: true }).click();
}

async function autosaveOff(page: Page) {
  await byTestId(page, 'autosave-switch').click();
  await expect(byTestId(page, 'autosave-switch')).toHaveAttribute('aria-checked', 'false');
}

/** Отказ записи хранилища: всё, что пишется после этого, не записывается. */
function breakStorage(page: Page) {
  return page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
}

/** Выбирает узел, оказавшийся в стороне от начала листа: прокручивает к нему и щёлкает. */
async function pickNode(page: Page, id: string, at: { x: number; y: number }) {
  await panTo(page, at, { x: 400, y: 300 });
  await nodeElement(page, id).click();
  await nodeElement(page, id).focus();
}

async function reopen(page: Page, discard: string) {
  await byTestId(page, 'btn-back').click();
  await page.getByRole('button', { name: discard, exact: true }).click();
  await byTestId(page, 'project-row').click();
  await byTestId(page, 'schema-item').click();
}

// S-1: два узла за границей (один по обеим осям) и один излом
const old: Sheet = {
  nodes: [
    { id: 'A', x: 8400, y: 0 },
    { id: 'B', x: -9000, y: 9000 },
    { id: 'C', x: 0, y: 0 },
    { id: 'D', x: 600, y: 0 },
  ],
  edges: [{ id: 'e1', from: 'C', to: 'D', bends: [{ x: 300, y: 8400 }] }],
};

for (const [language, locale, discard] of [
  ['ru', 'ru-RU', 'Не сохранять'],
  ['en', 'en-US', "Don't save"],
  ['uk', 'uk-UA', 'Не зберігати'],
] as const) {
  test.describe(`S-1 ${language}`, () => {
    test.use({ locale });
    test(`S-1 ${language}: полоса при открытии старого файла и живое число`, async ({ page }) => {
      await openSheet(page, old);
      await expectCount(page, 3, language);
      await expectNode(page, 'A', { x: 8400, y: 0 });
      await expectNode(page, 'B', { x: -9000, y: 9000 });
      await expectUntouched(page);
      expect(await fileOf(page)).toBe(sheetText(old));
      await autosaveOff(page);

      // отказ другого действия виден вместе с полосой
      await page.evaluate(() => {
        const testWindow = window as unknown as { setItem: typeof Storage.prototype.setItem };

        testWindow.setItem = Storage.prototype.setItem;
      });
      await breakStorage(page);
      await byTestId(page, 'schema-list').locator('xpath=preceding-sibling::*[1]//button').click();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('alert')).toHaveCount(1);
      await expectCount(page, 3, language);
      // поле имени новой схемы закрыть, пока запись ещё отказывает
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('schema-name-editor')).toHaveCount(0);
      await page.evaluate(() => {
        Storage.prototype.setItem = (window as unknown as { setItem: Storage['setItem'] }).setItem;
      });

      await pickNode(page, 'A', { x: 8400, y: 0 });
      await page.keyboard.press('ArrowLeft');
      await expectCount(page, 2, language);
      await pickNode(page, 'B', { x: -9000, y: 9000 });
      await page.keyboard.press('ArrowUp');
      await expectCount(page, 1, language);
      await panTo(page, { x: 300, y: 0 }, { x: 500, y: 300 });
      await pickEdge(page, 'e1');
      await panTo(page, { x: 300, y: 8400 }, { x: 500, y: 300 });
      await byTestId(page, 'canvas-waypoint').focus();
      await page.keyboard.press('ArrowUp');
      await expectCount(page, 0, language);

      await undo(page);
      await expectCount(page, 1, language);
      await close(page, language);
      await expectCount(page, 0, language);
      await undo(page);
      await expectNode(page, 'B', { x: -9000, y: 9000 });
      await expectCount(page, 0, language);

      await reopen(page, discard);
      await expectCount(page, 3, language);
    });
  });
}

test.describe('en', () => {
  test.use({ locale: 'en-US' });

  // S-2
  const near: Sheet['nodes'] = [
    { id: 'P', x: 8000, y: 8000 },
    { id: 'M', x: -8000, y: -8000 },
  ];
  const sheets: [string, string, number][] = [
    ['узлы ровно на 8000 и на -8000', sheetText({ nodes: near }), 2],
    ['пустая схема', sheetText({ nodes: [] }), 0],
    [
      'узел без записи о положении',
      sheetText({ nodes: [{ id: 'N', x: 0, y: 0 }] }).replace(/"N": \{[^}]*\}/, ''),
      1,
    ],
    [
      'связь узла с самим собой с изломом на 20000',
      sheetText({
        nodes: [{ id: 'N', x: 0, y: 0 }],
        edges: [{ id: 'l', from: 'N', to: 'N', bends: [{ x: 20000, y: 0 }] }],
      }),
      1,
    ],
  ];
  const openText = async (page: Page, text: string, nodes: number) => {
    await seedProjects(page, [
      {
        folder: 'limit',
        id: 'prj_limit001',
        name: 'Limits',
        schemas: [{ id: 'sch_limit001', file: 'schemas/limit.json', name: 'Limit', text }],
      },
    ]);
    await openSeeded(page, 'Limits', 'Limit');
    await expect(page.locator('.react-flow__node')).toHaveCount(nodes);
  };

  for (const [name, text, nodes] of sheets) {
    test(`S-2 полосы нет: ${name}`, async ({ page }) => {
      await openText(page, text, nodes);
      await expectCount(page, 0);
    });
  }

  test('S-2 контроль: тот же запрос находит полосу у узла на x = 8001', async ({ page }) => {
    await openText(page, sheetText({ nodes: [{ id: 'N', x: 8001, y: 0 }] }), 1);
    await expectCount(page, 1);
  });

  for (const [x, y, count] of [
    [8001, 0, 1],
    [-8000, 0, 0],
    [-8001, 0, 1],
    [0, 8001, 1],
    [0, -8001, 1],
    [1e9, -1e9, 1],
  ] as const) {
    test(`правка в файле: узел на ${x}, ${y} даёт ${count}`, async ({ page }) => {
      await openText(page, sheetText({ nodes: [{ id: 'N', x, y }] }), 1);
      await expect(byTestId(page, 'title-block')).toBeVisible();
      await expectCount(page, count);
    });
  }

  for (const count of [2, 5, 21]) {
    test(`число ${count}`, async ({ page }) => {
      const nodes = Array.from({ length: count }, (_, i) => ({ id: `n${i}`, x: 9000, y: i * 120 }));

      await openText(page, sheetText({ nodes }), count);
      await expectCount(page, count);
    });
  }

  // S-3
  const pointP = { x: 15000, y: 300 };
  const pointQ = { x: 12000, y: 600 };
  const twoBends: Sheet = {
    nodes: [
      { id: 'C', x: 0, y: 0 },
      { id: 'D', x: 600, y: 0 },
    ],
    edges: [{ id: 'e1', from: 'C', to: 'D', bends: [pointP, pointQ] }],
  };

  for (const way of ['клавишей вниз', 'мышью вниз на 120'] as const) {
    test(`S-3 из двух изломов двигают один ${way}`, async ({ page }) => {
      await openSheet(page, twoBends);
      await expectCount(page, 2);
      await pickEdge(page, 'e1');
      await panTo(page, pointP, { x: 700, y: 300 });

      if (way === 'клавишей вниз') {
        await bendElements(page).first().focus();
        await page.keyboard.press('ArrowDown');
        await expectCount(page, 1);
        await expectBends(page, [{ x: 7992, y: 312 }, pointQ]);
      } else {
        const from = await grab(page, bendElements(page).first());

        await page.mouse.move(from.x, from.y + 120, { steps: 6 });
        await page.mouse.up();
        await expectCount(page, 1);
        await expectBends(page, [{ x: 7992, y: 420 }, pointQ]);
      }
    });
  }

  // G-6: излом пишется в хранилище на каждом движении, а полоса ждёт конца жеста, иначе лист уходит из-под указателя
  const lastBend: Sheet = {
    ...twoBends,
    edges: [{ id: 'e1', from: 'C', to: 'D', bends: [pointP] }],
  };

  for (const [width, height] of [
    [1440, 900],
    [960, 600],
  ] as const) {
    test(`последний излом за границей тянут мышью: лист и полоса стоят до отпускания, ${width}x${height}`, async ({
      page,
    }) => {
      await openSheet(page, lastBend);
      await expectCount(page, 1);
      await page.setViewportSize({ width, height });
      await pickEdge(page, 'e1');
      await panTo(page, pointP, { x: 250, y: 150 });
      const before = await byTestId(page, 'canvas').boundingBox();
      const from = await grab(page, bendElements(page).first());

      for (const dy of [60, 120]) {
        await page.mouse.move(from.x, from.y + dy, { steps: 4 });
        // излом уже прижат к границе, а число ещё прежнее
        await expectBends(page, [{ x: 7992, y: 300 + dy }]);
        await expectCount(page, 1);
        expect(await byTestId(page, 'canvas').boundingBox()).toEqual(before);
      }

      await page.mouse.up();
      await expectCount(page, 0);
      await expectBends(page, [{ x: 7992, y: 420 }]);
      await undo(page);
      await expectCount(page, 1);
    });
  }

  for (const end of ['«Отменить» посреди жеста', 'отпускание потеряно'] as const) {
    test(`после жеста число не замирает: ${end}`, async ({ page }) => {
      await openSheet(page, lastBend);
      await pickEdge(page, 'e1');
      await panTo(page, pointP, { x: 500, y: 250 });
      const from = await grab(page, bendElements(page).first());

      await page.mouse.move(from.x, from.y + 60, { steps: 4 });
      await expectBends(page, [{ x: 7992, y: 360 }]);
      await expectCount(page, 1);

      if (end === 'отпускание потеряно') {
        // указатель вернулся на лист без кнопки: отпускания страница не видела
        const cdp = await page.context().newCDPSession(page);
        const at = { x: from.x + 90, y: from.y + 90 };

        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at, buttons: 0 });
        await expectCount(page, 0);
      }

      await undo(page);
      await expectBends(page, [pointP]);
      await expectCount(page, 1);
      await bendElements(page).first().focus();
      await page.keyboard.press('ArrowDown');
      await expectCount(page, 0);
      await page.mouse.up();
      await expectCount(page, 0);
    });
  }

  // S-4
  test('S-4 группу возвращают внутрь одним движением, одно «Отменить» возвращает', async ({
    page,
  }) => {
    await openSheet(page, {
      nodes: [
        { id: 'A', x: 9000, y: 0 },
        { id: 'B', x: 8400, y: 0 },
        { id: 'C', x: 600, y: 120 },
      ],
    });
    await expectCount(page, 2);
    await page.keyboard.press('ControlOrMeta+a');
    await expect(page.locator('[data-testid=canvas-node][data-selected=true]')).toHaveCount(3);
    await page.setViewportSize({ width: 2200, height: 900 });
    await panTo(page, { x: 9000, y: 0 }, { x: 1400, y: 300 });
    const from = await grab(page, nodeElement(page, 'A'));

    await page.mouse.move(from.x - 1200, from.y, { steps: 10 });
    // пока узлы тянут, число прежнее
    await expectCount(page, 2);
    await page.mouse.up();
    await expectNode(page, 'A', { x: 7800, y: 0 });
    await expectNode(page, 'B', { x: 7200, y: 0 });
    await expectNode(page, 'C', { x: -600, y: 120 });
    await expectCount(page, 0);
    await undo(page);
    await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    await expectNode(page, 'A', { x: 9000, y: 0 });
    await expectCount(page, 2);
    await redo(page);
    await expectCount(page, 0);
  });

  test('удаление узла и связи, новая связь и разворот меняют число ровно на свои изломы', async ({
    page,
  }) => {
    await openSheet(page, {
      nodes: [
        { id: 'F', x: 9000, y: 0 },
        { id: 'C', x: 0, y: 0 },
        { id: 'D', x: 600, y: 0 },
      ],
      edges: [{ id: 'e1', from: 'C', to: 'D', bends: [{ x: 300, y: 8400 }] }],
    });
    await expectCount(page, 2);
    await panTo(page, { x: 300, y: 0 }, { x: 500, y: 300 });
    await pickEdge(page, 'e1');
    await byTestId(page, 'inspector-reverse').click();
    await expect(byTestId(page, 'btn-undo')).toBeEnabled();
    await expectCount(page, 2);
    await undo(page);
    await pickEdge(page, 'e1');
    await page.keyboard.press('Delete');
    await expectCount(page, 1);
    await connect(
      page,
      { node: nodeElement(page, 'C'), side: 'bottom' },
      { node: nodeElement(page, 'D'), side: 'bottom' },
    );
    await expect(page.locator('[data-testid=canvas-edge]')).toHaveCount(1);
    await expectCount(page, 1);
    await pickNode(page, 'F', { x: 9000, y: 0 });
    await page.keyboard.press('Delete');
    await expectCount(page, 0);
    await undo(page);
    await expectCount(page, 1);
  });

  const one: Sheet = {
    nodes: [
      { id: 'A', x: 9000, y: 0 },
      { id: 'B', x: 9000, y: 240 },
      { id: 'C', x: 0, y: 0 },
    ],
    edges: [{ id: 'e1', from: 'A', to: 'C' }],
  };

  test('крестик: число изменилось и вид «Контракты» полосу не возвращают, другая схема и новое открытие возвращают', async ({
    page,
  }) => {
    const second = sheetText({ nodes: [{ id: 'Z', x: 0, y: -9000 }] }).replace(
      'sch_limit001',
      'sch_limit002',
    );

    await seedProjects(page, [
      {
        folder: 'limit',
        id: 'prj_limit001',
        name: 'Limits',
        schemas: [
          { id: 'sch_limit001', file: 'schemas/limit.json', name: 'Limit', text: sheetText(one) },
          { id: 'sch_limit002', file: 'schemas/second.json', name: 'Second', text: second },
        ],
      },
    ]);
    await openSeeded(page, 'Limits', 'Limit');
    await expectCount(page, 2);
    await panTo(page, { x: 4500, y: 0 }, { x: 400, y: 100 });
    await panTo(page, { x: 0, y: 0 }, { x: 400, y: 300 });
    await pickEdge(page, 'e1').catch(async () => {
      await panTo(page, { x: 9000, y: 0 }, { x: 400, y: 300 });
      await pickEdge(page, 'e1');
    });
    await enterContracts(page);
    await expectCount(page, 2);
    await close(page);
    await expectCount(page, 0);
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await expect(byTestId(page, 'canvas')).toBeVisible();
    await expectCount(page, 0);
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await undo(page);
    await expectCount(page, 0);
    await byTestId(page, 'schema-item').filter({ hasText: 'Second' }).click();
    await expectCount(page, 1);
    await byTestId(page, 'schema-item').filter({ hasText: 'Limit' }).click();
    await expectCount(page, 2);
  });

  test('соседи: общий файл сверху, затем граница листа, затем «Не удалось сохранить»; 960x600', async ({
    page,
  }) => {
    const text = sheetText(one);

    await seedProjects(page, [
      {
        folder: 'limit',
        id: 'prj_limit001',
        name: 'Limits',
        schemas: [
          { id: 'sch_gone001', file: 'schemas/limit.json', name: 'Twin', text },
          { id: 'sch_limit001', file: 'schemas/limit.json', name: 'Limit', text },
        ],
      },
    ]);
    await openSeeded(page, 'Limits', 'Limit');
    await page.keyboard.press('ControlOrMeta+0');
    await expect(byTestId(page, 'zoom-level')).toHaveText('100%');
    await panTo(page, { x: 0, y: 0 }, { x: 300, y: 250 });
    await autosaveOff(page);
    await nodeElement(page, 'C').click();
    await nodeElement(page, 'C').focus();
    await page.keyboard.press('ArrowDown');
    await expect(byTestId(page, 'btn-save')).toBeEnabled();
    await page.setViewportSize({ width: 960, height: 600 });
    await breakStorage(page);
    await byTestId(page, 'btn-save').click();
    await expect(page.getByRole('alert')).toHaveCount(1);
    const shared = page.getByRole('status').filter({ hasText: 'pointed to the file' });

    await expect(shared).toHaveCount(1);
    await expect(bar(page)).toHaveCount(1);
    const boxes = [];

    for (const locator of [shared, bar(page), page.getByRole('alert'), byTestId(page, 'canvas')]) {
      boxes.push((await locator.boundingBox())!);
    }

    for (let i = 1; i < boxes.length; i++) {
      expect(boxes[i]!.y).toBeGreaterThanOrEqual(boxes[i - 1]!.y + boxes[i - 1]!.height - 1);
    }

    for (const box of boxes) {
      expect(box.x + box.width).toBeLessThanOrEqual(960);
    }

    expect(boxes[3]!.height).toBeGreaterThan(100);
    await page.screenshot({ path: 'test-results/ssd910-neighbours.png' });
    // крестик соседа не трогает нашу полосу, наш крестик не трогает соседей
    await shared.getByRole('button', { name: 'Dismiss' }).click();
    await expect(bar(page)).toHaveCount(1);
    await close(page);
    await expect(page.getByRole('alert')).toHaveCount(1);
  });
});
