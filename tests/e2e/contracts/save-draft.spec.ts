// SSD-479 CT-T6, группа «сохранение»: закрытие страницы с черновиком имени сообщения очереди (FR-98, группа из
// одной связи) — черновик уходит в файл контрактов при КАЖДОМ beforeunload, а не только при первом (лента SSD-479,
// подсадка лида LEAD1-flush-once). Закрытие окна Tauri — tests/manual/contracts-platforms.md.
import { expect, test, type Page } from '@playwright/test';
import {
  EDGE_LABEL,
  connect,
  openEmptySheet,
  place,
  selectEdgeVia,
  setType,
  tid,
} from '@tests/e2e/editor/support';
import { enterContracts } from './support/world';

test.use({ locale: 'en-US' });

/** Событие beforeunload, как при закрытии вкладки; страница остаётся (ответ «остаться»). */
const beforeUnload = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  });

/** Все файлы контрактов из снимка хранилища, текстом. */
const storedC = (page: Page) =>
  page.evaluate(() => {
    const raw = sessionStorage.getItem('ssd.web-storage.v1');

    if (raw === null) {
      return '';
    }

    const snap = JSON.parse(raw) as { nodes: { path: string; data?: string }[] };

    return snap.nodes
      .filter((n) => n.path.endsWith('.contracts.json') && typeof n.data === 'string')
      .map((n) => new TextDecoder().decode(Uint8Array.from(atob(n.data!), (c) => c.charCodeAt(0))))
      .join('\n');
  });

// Регрессия: на HEAD f5387aa зелёный (draft-flush.ts слушает beforeunload на каждом событии); SSD-552 переносит
// сброс черновиков в сессию — тест держит «второй черновик учтён» и после его правки.
test('S-16.5 / FR-98 черновик имени сообщения (группа 1) дважды: второй beforeunload учитывает второй черновик', async ({
  page,
}) => {
  await openEmptySheet(page, 'Chat', '/?storage=session');
  const a = await place(page, 'service', 300, 300, 'Orders');
  const q = await place(page, 'queue', 700, 300, 'Bus');

  await connect(page, a, 'right', q, 'left');
  await selectEdgeVia(page, a, 'Bus');
  await setType(page, EDGE_LABEL.async);
  await enterContracts(page);
  await page.getByRole('button', { name: 'Add message' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add' }).click();
  const name = page.getByLabel('Message name');

  await expect(name).toBeFocused();
  await page.keyboard.type('OrderYak');
  // черновик ещё не в файле: поле не покидали
  expect(await storedC(page)).not.toContain('"OrderYak"');
  await beforeUnload(page);
  await expect.poll(() => storedC(page), { timeout: 5000 }).toContain('"OrderYak"');
  // страница осталась; новый набор в том же поле — второй черновик
  await expect(name).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('OrderZed');
  await expect(name).toHaveValue('OrderZed');
  expect(await storedC(page)).not.toContain('"OrderZed"');
  await beforeUnload(page);
  await expect.poll(() => storedC(page), { timeout: 5000 }).toContain('"OrderZed"');
  expect(await storedC(page)).not.toContain('"OrderYak"');
  await expect(tid(page, 'contracts-view')).toBeVisible();
});
