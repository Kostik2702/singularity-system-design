import { expect, test } from '@playwright/test';
import { blank, connect, dropNode, nodes, selectNode, setType } from '@tests/e2e/editor/support';
import { alertOf } from '@tests/e2e/shared/locators';
import {
  addSelectedNode,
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

// A save is 4 disk operations, 6 s at a 1500 ms delay, over the default limit of 5 s; 6 s more for a CI machine.
const SLOW_SAVE_TIMEOUT = 4 * 1500 + 6000;

test.beforeEach(({ page }) => {
  // A reload with unsaved edits raises beforeunload, and without a handler it hangs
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
    await expect(alertOf(page)).toHaveCount(0);
  });

  test('S2, П1/П2: ControlOrMeta+s сохраняет, в том числе из поля ввода панели свойств', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'One');
    await expectState(page, 'dirty');
    await page.keyboard.press('ControlOrMeta+s'); // The focus stayed in the name field of the panel
    await expectState(page, 'saved');
    await setName(page, 'Two');
    await expectState(page, 'dirty');
    await blank(page);
    await page.keyboard.press('ControlOrMeta+s'); // Focus on the sheet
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

    await setName(page, 'One renamed'); // An edit in the properties panel
    await expectState(page, 'dirty');
    await checkpoint();

    await setType(page, 'Database'); // A change of type
    await expectState(page, 'dirty');
    await checkpoint();

    const two = await dropNode(page, 'cache', { x: 520, y: 300 });

    await expectState(page, 'dirty');
    await checkpoint();

    await connect(page, { node: one, side: 'right' }, { node: two, side: 'left' });
    await expect(byTestId(page, 'canvas-edge')).toHaveCount(1);
    await expectState(page, 'dirty');
    await checkpoint();

    const box = (await two.boundingBox())!;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 60, { steps: 8 });
    await page.mouse.up();
    await expectState(page, 'dirty');
    await checkpoint();

    await selectNode(page, two);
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
    // The button is not pressed: autosave has to write by itself in 1 s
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
    await expect(nodes(page)).toHaveCount(0);

    // Control: the same edit, but saved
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
    // An absence check: there is nothing to wait for, so sit out three times the autosave delay of 1 s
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
    await expect(alertOf(page)).toHaveCount(0); // Control: no message before the error
    await failNextWrite(page);
    await saveButton(page).click();
    await expectState(page, 'error');
    await expect(alertOf(page)).toHaveCount(1);
    await expect(alertOf(page)).toBeVisible();
    await expect(nodeByName(page, 'Precious')).toHaveCount(1);
    await expect(byTestId(page, 'inspector-name')).toHaveValue('Precious');

    await saveButton(page).click(); // The error happens once
    await expectState(page, 'saved');
    await expect(alertOf(page)).toHaveCount(0);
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
    await expect(alertOf(page)).toBeVisible();
    await expect(nodeByName(page, 'First')).toHaveCount(1);

    await dropNode(page, 'cache', { x: 520, y: 300 });
    await expectState(page, 'saved');
    await expect(alertOf(page)).toHaveCount(0);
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
    await expectState(page, 'saving'); // The timer fired, the write is going
    await autosaveSwitch(page).click();
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await setName(page, 'Two'); // The second edit while the first is being written
    // The first write is done, the second edit waits; 4 operations of 1000 ms leave too little under the default 5 s
    await expectState(page, 'dirty', 10_000);
    await setDelay(page, 0);
    // An absence check: three times the autosave delay of 1 s
    await page.waitForTimeout(3000);
    await expectState(page, 'dirty');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'One')).toHaveCount(1); // The first edit is written
    await expect(nodeByName(page, 'Two')).toHaveCount(0); // The second one is not
  });

  test('S15b, П2: таймер сработал во время записи, затем автосохранение выключили — запись «по инерции» не повторяется', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await startPersistent(page, { isAutosaveOn: true });
    await setDelay(page, 3000); // One write takes over 3 s
    await addSelectedNode(page, 'One');
    await expectState(page, 'saving');
    await setName(page, 'Two'); // The autosave timer of this edit (1 s) fires while the write is still going
    // A fixed wait: the firing of the timer is not visible outside, and the write takes at least 3 s
    await page.waitForTimeout(1500);
    await expectState(page, 'saving');
    await autosaveSwitch(page).click();
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await expectState(page, 'dirty', 60_000); // The first write is over; the second edit must not be written by itself
    await setDelay(page, 0);
    await page.waitForTimeout(3000); // Three times the autosave delay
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
    await setName(page, 'Two'); // The second edit while the first is being written
    // The write ends either with the second edit too (saved) or with it left over (dirty)
    await expect
      .poll(() => status(page).getAttribute('data-state'), { timeout: 20000 })
      .not.toBe('saving');
    await setDelay(page, 0);

    const settledState = await status(page).getAttribute('data-state');

    if (settledState === 'dirty') {
      await saveButton(page).click();
    }

    await expectState(page, 'saved');
    // «saved» has to mean «on disk»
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
    await back(page).click(); // Before the autosave timer fires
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
    // A question instead of a silent write; all three answers are in leave.spec.ts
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
    await setName(page, 'Two'); // An edit while the first one is being written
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
    await setName(page, 'Keep 2'); // An edit during an error must already take the state off «saved»
    await expect(status(page)).not.toHaveAttribute('data-state', 'saved');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Keep 2')).toHaveCount(1);
  });
});
