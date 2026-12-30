// Merging queue messages by description and fields happens only on leaving a field; the draft survives navigation and
// closing the window (docs/contracts/requirements.md, review-epic.md).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  rows,
  editor,
  contractsOnDisk,
  type UnknownRecord,
  type ContractsFile,
} from '@tests/fixtures/contracts/two-files';
import { QUEUE_WORLD, AUTH_WORLD, type World } from '@tests/e2e/contracts/support/world';
import {
  announcement,
  behavior,
  description,
  message,
  openFirst,
  retype,
  MERGED,
  USED_ON_2,
} from '@tests/e2e/contracts/support/queue-merge';

test.use({ locale: 'en-US' });

function payloadNames(contractsFile: ContractsFile, edgeId: string): unknown[] {
  return ((contractsFile.edges[edgeId]?.[0]?.['payload'] as UnknownRecord[] | undefined) ?? []).map(
    (field) => field['name'],
  );
}

/** Same name and channel with different content on the two edges. */
const CONFLICT: World = {
  ...QUEUE_WORLD,
  contracts: {
    e_oq: [message('m1', { description: 'Order created' })],
    e_qb: [message('m3', { description: 'Order' })],
  },
};
/** The same content on two edges. */
const SHARED2: World = {
  ...QUEUE_WORLD,
  contracts: {
    e_oq: [message('m1', { description: 'Same' })],
    e_qb: [message('m3', { description: 'Same' })],
  },
};

/** What the browser fires on closing; the page itself stays. */
function beforeUnload(page: Page) {
  return page.evaluate(() => {
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  });
}

test.describe('R3-1: совпадение на время набора', () => {
  test('M1 описание: стереть до «Order», набрать «Order placed», Tab — копия на in не тронута, слияния нет', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');
    const field = behavior(page);

    await field.click();
    await page.keyboard.press('End');

    for (let i = 0; i < ' created'.length; i++) {
      await page.keyboard.press('Backspace');
    }

    await expect(field).toHaveValue('Order');
    await expect(page.getByText(MERGED)).toHaveCount(0);
    await page.keyboard.type(' placed');
    await expect(field).toHaveValue('Order placed');
    await expect(page.getByText(MERGED)).toHaveCount(0);
    await page.keyboard.press('Tab');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order placed',
    );

    expect(description(contractsFile, 'e_qb')).toBe('Order');
    await expect(page.getByText(MERGED)).toHaveCount(0);
    await expect(page.getByText(USED_ON_2)).toHaveCount(0);
  });

  test('M2 поле блока: «orderIdX» → стереть X (= in) → «orderIdRef», Tab — поле на in не тронуто', async ({
    page,
  }) => {
    const world: World = {
      ...QUEUE_WORLD,
      contracts: {
        e_oq: [message('m1', { payload: [{ id: 'p1', name: 'orderIdX', type: 'string' }] })],
        e_qb: [message('m3', { payload: [{ id: 'p1', name: 'orderId', type: 'string' }] })],
      },
    };
    const contractsPath = await openFirst(page, world, 'e_oq');
    const cell = editor(page).locator('[data-field-name="p1"]');

    await cell.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await expect(cell).toHaveValue('orderId');
    await expect(page.getByText(MERGED)).toHaveCount(0);
    await page.keyboard.type('Ref');
    await expect(cell).toHaveValue('orderIdRef');
    await page.keyboard.press('Tab');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => payloadNames(contractsFile, 'e_oq')[0] === 'orderIdRef',
    );

    expect(payloadNames(contractsFile, 'e_qb')).toEqual(['orderId']);
    await expect(page.getByText(MERGED)).toHaveCount(0);
  });

  test('M1d данные R3-1 (без проверки объявлений): после Tab описание in = «Order»', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');

    for (let i = 0; i < ' created'.length; i++) {
      await page.keyboard.press('Backspace');
    }

    await page.keyboard.type(' placed');
    await page.keyboard.press('Tab');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order placed',
    );

    expect(description(contractsFile, 'e_qb')).toBe('Order');
  });

  test('M2d данные поля блока (без проверки объявлений): после Tab поле in = «orderId»', async ({
    page,
  }) => {
    const world: World = {
      ...QUEUE_WORLD,
      contracts: {
        e_oq: [message('m1', { payload: [{ id: 'p1', name: 'orderIdX', type: 'string' }] })],
        e_qb: [message('m3', { payload: [{ id: 'p1', name: 'orderId', type: 'string' }] })],
      },
    };
    const contractsPath = await openFirst(page, world, 'e_oq');
    const cell = editor(page).locator('[data-field-name="p1"]');

    await cell.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('Ref');
    await page.keyboard.press('Tab');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => payloadNames(contractsFile, 'e_oq')[0] === 'orderIdRef',
    );

    expect(payloadNames(contractsFile, 'e_qb')).toEqual(['orderId']);
  });
});

test.describe('совпало при уходе: слияние одним шагом', () => {
  test('M3 Tab на «Order»: объявление и «used on 2», «Undo» в объявлении возвращает «Order created»', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await retype(page, behavior(page), 'Order');
    await expect(page.getByText(MERGED)).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(announcement(page)).toContainText(MERGED);
    await expect(editor(page)).toContainText(USED_ON_2);
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) =>
        description(contractsFile, 'e_oq') === 'Order' &&
        description(contractsFile, 'e_qb') === 'Order',
    );
    await announcement(page).getByRole('button', { name: 'Undo' }).click();
    await expect(behavior(page)).toHaveValue('Order created');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created',
    );

    expect(description(contractsFile, 'e_qb')).toBe('Order');
    await expect(editor(page)).not.toContainText(USED_ON_2);
  });

  test('M4 Ctrl+Z после ухода с поля: один шаг отменяет и слияние, и весь набор', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await retype(page, behavior(page), 'Order');
    await behavior(page).blur();
    await expect(announcement(page)).toContainText(MERGED);
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order',
    );
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(behavior(page)).toHaveValue('Order created');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created',
    );

    expect(description(contractsFile, 'e_qb')).toBe('Order');
    await expect(editor(page)).not.toContainText(USED_ON_2);
    await page.keyboard.press('ControlOrMeta+Shift+Z');
    await expect(behavior(page)).toHaveValue('Order');
    await expect(editor(page)).toContainText(USED_ON_2);
  });
});

test.describe('черновик не теряется (FR-98)', () => {
  test('M5 Ctrl+S во время набора: текст в файле, поле в фокусе, значение то же', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' now');
    await page.keyboard.press('ControlOrMeta+S');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created now',
    );

    expect(description(contractsFile, 'e_qb')).toBe('Order');
    await expect(behavior(page)).toBeFocused();
    await expect(behavior(page)).toHaveValue('Order created now');
  });

  test('M6 «Back to list» во время набора: текст в файле и в детали', async ({ page }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' L');
    await page.getByRole('button', { name: 'Back to list' }).click();
    await expect(rows(page)).toHaveCount(1);
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created L',
    );

    expect(description(contractsFile, 'e_qb')).toBe('Order');
    await rows(page).nth(0).locator('[data-row-key]').click();
    await expect(byTestId(page, 'contract-detail')).toContainText('Order created L');
  });

  test('M7 «Back to schema» во время набора: текст в файле', async ({ page }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' S');
    await page.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created S',
    );

    expect(description(contractsFile, 'e_qb')).toBe('Order');
  });

  test('M8 закрытие окна (beforeunload) во время набора, дважды: второй черновик тоже вносится', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' W1');
    await beforeUnload(page);
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created W1',
    );
    await expect(behavior(page)).toBeFocused();
    await page.keyboard.type('W2');
    await expect(behavior(page)).toHaveValue('Order created W1W2');
    await beforeUnload(page);
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created W1W2',
    );

    expect(description(contractsFile, 'e_qb')).toBe('Order');
  });

  test('M9 группа 2, Ctrl+S во время набора описания: общее содержимое на обеих связях (Р-03), без потери', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, SHARED2, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' G');
    await page.keyboard.press('ControlOrMeta+S');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Same G',
    );

    expect(description(contractsFile, 'e_qb')).toBe('Same G');
    await expect(behavior(page)).toHaveValue('Same G');
  });
});

test.describe('обычный контракт — прежнее поведение', () => {
  test('M10 HTTP: описание пишется на нажатие — в файле без ухода с поля, поле в фокусе', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, AUTH_WORLD, AUTH_WORLD.edges[0]!.id);
    const edgeId = AUTH_WORLD.edges[0]!.id;

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type('zq');
    await contractsOnDisk(page, contractsPath, (contractsFile) =>
      String(description(contractsFile, edgeId) ?? '').endsWith('zq'),
    );
    await expect(behavior(page)).toBeFocused();
  });
});

test.describe('доступность', () => {
  test('M11 axe: деталь сообщения очереди в режиме правки — 0 serious/critical', async ({
    page,
  }) => {
    await openFirst(page, CONFLICT, 'e_oq');
    await behavior(page).click();
    await page.keyboard.type('x');
    const result = await new AxeBuilder({ page }).analyze();
    const bad = result.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    );

    expect(bad.map((violation) => `${violation.id}: ${violation.nodes.length}`)).toEqual([]);
    expect(result.passes.length, 'контроль: axe проверил страницу').toBeGreaterThan(5);
  });
});

test.describe('присоединение одним шагом (SSD-813)', () => {
  const NEW = { id: 'm1', form: 'async', name: 'New', channel: 'orders', direction: 'forward' };
  const JOIN: World = {
    ...QUEUE_WORLD,
    contracts: {
      e_oq: [NEW],
      e_qb: [
        message('m3', {
          description: 'Order created',
          payload: [{ id: 'p1', name: 'orderId', type: 'string' }],
        }),
      ],
    },
  };
  const JOINED = 'Queue message found, description filled in';
  const nameBox = (page: Page) =>
    editor(page).getByRole('textbox', { name: 'Message name', exact: true });
  const undoButton = (page: Page) => page.locator('[data-testid=btn-undo]:visible');

  async function joinByName(page: Page): Promise<string> {
    const contractsPath = await openFirst(page, JOIN, 'e_oq');

    await retype(page, nameBox(page), 'OrderCreated');
    await page.keyboard.press('Tab');
    await expect(behavior(page)).toHaveValue('Order created');

    return contractsPath;
  }

  async function savedJoin(page: Page, contractsPath: string): Promise<ContractsFile> {
    return contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created',
    );
  }

  async function undoBy(page: Page, way: 'кнопка верхней панели' | 'Ctrl+Z'): Promise<void> {
    if (way === 'Ctrl+Z') {
      await nameBox(page).blur();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press('ControlOrMeta+Z');
    } else {
      await undoButton(page).click();
    }
  }

  async function savedUndo(page: Page, contractsPath: string): Promise<ContractsFile> {
    return contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges['e_oq']?.[0]?.['name'] === 'New',
    );
  }

  for (const way of ['кнопка верхней панели', 'Ctrl+Z'] as const) {
    test(`M12 S-1, S-11 ${way}: одна отмена возвращает имя и пустое описание, уведомления нет`, async ({
      page,
    }) => {
      const contractsPath = await joinByName(page);

      // Control: before the undo the text stands above the fields and in the status line.
      await expect(editor(page).getByText(JOINED)).toHaveCount(1);
      await expect(announcement(page)).toContainText(JOINED);
      const joined = await savedJoin(page, contractsPath);

      expect(payloadNames(joined, 'e_oq')).toEqual(['orderId']);

      await undoBy(page, way);

      await expect(nameBox(page)).toHaveValue('New');
      await expect(behavior(page)).toHaveValue('');
      await expect(page.getByText(JOINED)).toHaveCount(0);
      await expect(undoButton(page)).toBeDisabled();
      const back = await savedUndo(page, contractsPath);

      expect(back.edges['e_oq']).toEqual([NEW]);
    });

    test(`M12 S-1, S-11 ${way}: повтор после отмены возвращает слияние целиком`, async ({
      page,
    }) => {
      const contractsPath = await joinByName(page);

      await savedJoin(page, contractsPath);
      await undoBy(page, way);
      await expect(nameBox(page)).toHaveValue('New');
      await savedUndo(page, contractsPath);

      // One step both ways: redo brings back the whole merge.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press('ControlOrMeta+Shift+Z');
      await expect(nameBox(page)).toHaveValue('OrderCreated');
      await expect(behavior(page)).toHaveValue('Order created');
    });
  }

  test('M13 S-7: удаление поля уравняло сообщения - объявление, «Undo» возвращает поле', async ({
    page,
  }) => {
    const part = (id: string, name: string) => ({ id, name, type: 'string' });
    const contractsPath = await openFirst(
      page,
      {
        ...QUEUE_WORLD,
        contracts: {
          e_oq: [message('m1', { payload: [part('p1', 'orderId'), part('p2', 'note')] })],
          e_qb: [message('m3', { payload: [part('p3', 'orderId')] })],
        },
      },
      'e_oq',
    );

    await expect(editor(page)).not.toContainText(USED_ON_2);
    await editor(page).getByRole('button', { name: 'Delete field note' }).click();
    await expect(announcement(page)).toContainText(MERGED);
    await expect(editor(page)).toContainText(USED_ON_2);
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => payloadNames(contractsFile, 'e_oq').length === 1,
    );
    await announcement(page).getByRole('button', { name: 'Undo' }).click();
    await expect(editor(page)).not.toContainText(USED_ON_2);
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => payloadNames(contractsFile, 'e_oq').length === 2,
    );

    expect(payloadNames(contractsFile, 'e_oq')).toEqual(['orderId', 'note']);
    expect(payloadNames(contractsFile, 'e_qb')).toEqual(['orderId']);
  });
});
