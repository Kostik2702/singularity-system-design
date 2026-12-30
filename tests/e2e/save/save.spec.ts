import { expect, test } from '@playwright/test';
import { blank, connect, dropNode, nodes, selectNode, setType } from '@tests/e2e/editor/support';
import {
  addSelectedNode,
  alerts,
  autosaveSwitch,
  expectState,
  failNextWrite,
  nodeByName,
  openEmptySheet,
  PERSIST_URL,
  recordDialogs,
  reloadAndReopen,
  saveButton,
  setAutosave,
  setDelay,
  setName,
  startPersistent,
  status,
  byTestId,
} from './support';

test.use({ locale: 'en-US' });

// Сохранение схемы — 4 обращения к диску (чтение project.json, запись схемы, чтение, запись project.json):
// при задержке 1500 мс это 6 с, больше предела по умолчанию (5 с). Ещё 6 с — запас на машину CI.
const SLOW_SAVE_TIMEOUT = 4 * 1500 + 6000;

test.beforeEach(({ page }) => {
  // reload при несохранённых правках вызывает beforeunload; без обработчика он зависает
  recordDialogs(page);
});

test.describe('Сохранение: состояния и кнопки', () => {
  test('S1, П1: saved → dirty после правки → saved после кнопки «Сохранить»', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await expectState(page, 'saved');
    await addSelectedNode(page, 'One');
    await expectState(page, 'dirty');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await expect(alerts(page)).toHaveCount(0);
  });

  test('S2, П1/П2: ControlOrMeta+s сохраняет, в том числе из поля ввода панели свойств', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'One');
    await expectState(page, 'dirty');
    await page.keyboard.press('ControlOrMeta+s'); // фокус остался в поле имени панели свойств
    await expectState(page, 'saved');
    await setName(page, 'Two');
    await expectState(page, 'dirty');
    await blank(page);
    await page.keyboard.press('ControlOrMeta+s'); // фокус на листе
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
  });

  test('S3, П2: на свежем проекте автосохранение включено', async ({ page }) => {
    await openEmptySheet(page, { project: 'Chat', url: PERSIST_URL });
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'true');
  });

  test('S25, П1: каждая правка выводит из saved в dirty, сохранение возвращает в saved', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    const one = await addSelectedNode(page, 'One', { x: 140, y: 140 });

    await expectState(page, 'dirty');
    const checkpoint = async () => {
      await saveButton(page).click();
      await expectState(page, 'saved');
    };

    await checkpoint();

    await setName(page, 'One renamed'); // правка в панели свойств
    await expectState(page, 'dirty');
    await checkpoint();

    await setType(page, 'Database'); // смена типа
    await expectState(page, 'dirty');
    await checkpoint();

    const two = await dropNode(page, 'cache', { x: 520, y: 300 }); // второй узел

    await expectState(page, 'dirty');
    await checkpoint();

    await connect(page, { node: one, side: 'right' }, { node: two, side: 'left' }); // связь
    await expect(byTestId(page, 'canvas-edge')).toHaveCount(1);
    await expectState(page, 'dirty');
    await checkpoint();

    const box = (await two.boundingBox())!; // перемещение

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 60, { steps: 8 });
    await page.mouse.up();
    await expectState(page, 'dirty');
    await checkpoint();

    await selectNode(page, two); // удаление
    await byTestId(page, 'inspector-delete').click();
    await expect(nodes(page)).toHaveCount(1);
    await expectState(page, 'dirty');
    await checkpoint();
  });

  test('S24, П1: отмена после сохранения — правка относительно диска, сохранение пишет её', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await dropNode(page, 'service', { x: 200, y: 200 });
    await saveButton(page).click();
    await expectState(page, 'saved');
    await byTestId(page, 'btn-undo').click();
    await expect(nodes(page)).toHaveCount(0);
    await expectState(page, 'dirty');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(0);
  });
});

test.describe('Сохранение: автосохранение и перезагрузка', () => {
  test('S4, П2: автосохранение записывает правку само; она переживает перезагрузку', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'Auto');
    // кнопку не нажимаем: через 1 с автосохранение должно записать само
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Auto')).toHaveCount(1);
  });

  test('S5, П2: автосохранение выключено — без сохранения перезагрузка теряет правку, с сохранением нет', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Lost');
    await expectState(page, 'dirty');
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(0); // без сохранения правки нет

    // контроль: та же правка, но с сохранением
    await addSelectedNode(page, 'Kept');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Kept')).toHaveCount(1);
    await expect(nodes(page)).toHaveCount(1);
  });

  test('S6, П2: автосохранение выключено — дольше задержки автосохранения правка остаётся dirty и не пишется', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Quiet');
    await expectState(page, 'dirty');
    // отрицательная проверка: ждать нечего, нужно просто выдержать срок, втрое больший задержки (1 с)
    await page.waitForTimeout(3000);
    await expectState(page, 'dirty');
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(0);
  });

  test('S7, П2: переключатель меняет положение в обе стороны и помнится после перезагрузки', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await autosaveSwitch(page).click();
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await reloadAndReopen(page);
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await autosaveSwitch(page).click();
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'true');
    await reloadAndReopen(page);
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'true');
  });

  test('S8, П2: включили автосохранение при несохранённой правке — она записывается сама', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Later');
    await expectState(page, 'dirty');
    await setAutosave(page, { isOn: true });
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Later')).toHaveCount(1);
  });
});

test.describe('Сохранение: ошибка записи', () => {
  test('S9/S10, П3: ошибка показана, данные на листе целы, повторное сохранение проходит', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Precious');
    await expect(alerts(page)).toHaveCount(0); // контроль: до ошибки сообщения нет
    await failNextWrite(page);
    await saveButton(page).click();
    await expectState(page, 'error');
    await expect(alerts(page)).toHaveCount(1);
    await expect(alerts(page)).toBeVisible();
    await expect(nodeByName(page, 'Precious')).toHaveCount(1);
    await expect(byTestId(page, 'inspector-name')).toHaveValue('Precious');

    await saveButton(page).click(); // ошибка была одноразовой
    await expectState(page, 'saved');
    await expect(alerts(page)).toHaveCount(0);
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Precious')).toHaveCount(1);
  });

  test('S11, П3: ошибка при автосохранении показана; следующая правка записывает всё', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await failNextWrite(page);
    await addSelectedNode(page, 'First');
    await expectState(page, 'error');
    await expect(alerts(page)).toBeVisible();
    await expect(nodeByName(page, 'First')).toHaveCount(1);

    await dropNode(page, 'cache', { x: 520, y: 300 }); // следующая правка
    await expectState(page, 'saved');
    await expect(alerts(page)).toHaveCount(0);
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(2);
    await expect(nodeByName(page, 'First')).toHaveCount(1);
  });

  test('S12, П3: неудачная запись ничего не пишет на диск: после перезагрузки правки нет', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Unwritten');
    await failNextWrite(page);
    await saveButton(page).click();
    await expectState(page, 'error');
    await expect(nodeByName(page, 'Unwritten')).toHaveCount(1);
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(0);
  });
});

test.describe('Сохранение: медленная запись и гонки', () => {
  test('S13, П1: при медленной записи по кнопке видно «сохранение», затем «сохранено»', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Slow');
    await setDelay(page, 1500);
    await saveButton(page).click();
    await expectState(page, 'saving');
    await expectState(page, 'saved', SLOW_SAVE_TIMEOUT);
  });

  test('S14, П2: при медленной записи автосохранения видно «сохранение», затем «сохранено»', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await setDelay(page, 1500);
    await addSelectedNode(page, 'Slow');
    await expectState(page, 'saving');
    await expectState(page, 'saved', SLOW_SAVE_TIMEOUT);
  });

  test('S15, П2: автосохранение выключили во время записи — правка, сделанная после, не пишется', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await setDelay(page, 1000);
    await addSelectedNode(page, 'One');
    await expectState(page, 'saving'); // таймер сработал, запись идёт
    await autosaveSwitch(page).click();
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await setName(page, 'Two'); // правка 2 при идущей записи правки 1
    // запись 1 кончилась, правка 2 ждёт; 4 обращения × 1000 мс = 4 с, предел 5 с оставлял меньше 2 с запаса
    await expectState(page, 'dirty', 10_000);
    await setDelay(page, 0);
    // отрицательная проверка: срок втрое больше задержки автосохранения (1 с)
    await page.waitForTimeout(3000);
    await expectState(page, 'dirty');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'One')).toHaveCount(1); // правка 1 дописана
    await expect(nodeByName(page, 'Two')).toHaveCount(0); // правка 2 не записана
  });

  test('S15b, П2: таймер сработал во время записи, затем автосохранение выключили — запись «по инерции» не повторяется', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await startPersistent(page, { isAutosaveOn: true });
    await setDelay(page, 3000); // одна запись идёт дольше 3 с
    await addSelectedNode(page, 'One');
    await expectState(page, 'saving');
    await setName(page, 'Two'); // правка 2; таймер автосохранения (1 с) сработает при ещё идущей записи
    // ожидание фиксированной длины: срабатывание таймера снаружи не видно, запись идёт ≥ 3 с
    await page.waitForTimeout(1500);
    await expectState(page, 'saving');
    await autosaveSwitch(page).click();
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await expectState(page, 'dirty', 60_000); // запись 1 кончилась; правка 2 не должна писаться сама
    await setDelay(page, 0);
    await page.waitForTimeout(3000); // втрое больше задержки автосохранения
    await expectState(page, 'dirty');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'One')).toHaveCount(1);
    await expect(nodeByName(page, 'Two')).toHaveCount(0);
  });

  test('S16, П1: правка во время записи не теряется и не помечается «сохранено», пока не записана', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'One');
    await setDelay(page, 1000);
    await saveButton(page).click();
    await expectState(page, 'saving');
    await setName(page, 'Two'); // правка 2 при идущей записи правки 1
    // запись кончается либо записью и правки 2 (saved), либо остатком «не сохранено» (dirty)
    await expect
      .poll(() => status(page).getAttribute('data-state'), { timeout: 20000 })
      .not.toBe('saving');
    await setDelay(page, 0);

    if ((await status(page).getAttribute('data-state')) === 'dirty') {
      await saveButton(page).click();
    }

    await expectState(page, 'saved');
    // инвариант: «сохранено» значит «на диске» — правка 2 после перезагрузки на месте
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
    await expect(nodeByName(page, 'One')).toHaveCount(0);
  });
});

test.describe('Сохранение: уход к списку проектов', () => {
  const back = (page: import('@playwright/test').Page) =>
    page.getByRole('button', { name: /Back to projects/ });

  async function reopenSameSession(page: import('@playwright/test').Page) {
    await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
    await expect(byTestId(page, 'title-block')).toBeVisible();
  }

  test('S21, П2: «назад» сразу после правки при автосохранении не теряет её', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'Hurry');
    await back(page).click(); // раньше, чем сработает таймер автосохранения
    await reopenSameSession(page);
    await expect(nodeByName(page, 'Hurry')).toHaveCount(1);
  });

  test('S30, сквозной §5, UX-11 кр. 7: «назад» при выключенном автосохранении спрашивает; «Сохранить» не теряет правку', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Kept');
    await expectState(page, 'dirty');
    await back(page).click();
    // C-02: вопрос вместо молчаливой записи (все три ответа — leave.spec.ts)
    await expect(byTestId(page, 'leave-dialog')).toBeVisible();
    await byTestId(page, 'leave-save').click();
    await reopenSameSession(page);
    await expect(nodeByName(page, 'Kept')).toHaveCount(1);
  });

  test('S27, П2: «назад» во время идущей записи с новой правкой не теряет и её', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await setDelay(page, 1500);
    await addSelectedNode(page, 'One');
    await expectState(page, 'saving');
    await setName(page, 'Two'); // правка во время записи правки 1
    await back(page).click();
    await setDelay(page, 0);
    await reopenSameSession(page);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
  });
});

test.describe('Сохранение: страница считается чистой только после записи', () => {
  test('S29, П1: контроль статуса — после ошибки правка снова dirty после новой правки не затирает старую', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Keep');
    await failNextWrite(page);
    await saveButton(page).click();
    await expectState(page, 'error');
    await setName(page, 'Keep 2'); // новая правка при ошибке: состояние уже не «сохранено»
    await expect(status(page)).not.toHaveAttribute('data-state', 'saved');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Keep 2')).toHaveCount(1);
  });
});
