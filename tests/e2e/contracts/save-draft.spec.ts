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
  byTestId,
} from '@tests/e2e/editor/support';
import { enterContracts } from './support/world';

test.use({ locale: 'en-US' });

/** Событие beforeunload, как при закрытии вкладки; страница остаётся (ответ «остаться»). */
function beforeUnload(page: Page) {
  return page.evaluate(() => {
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  });
}

/** Все файлы контрактов из снимка хранилища, текстом. */
function storedContracts(page: Page) {
  return page.evaluate(() => {
    const raw = sessionStorage.getItem('ssd.web-storage.v1');

    if (raw === null) {
      return '';
    }

    const snap = JSON.parse(raw) as { nodes: { path: string; data?: string }[] };

    return snap.nodes
      .filter((node) => node.path.endsWith('.contracts.json') && typeof node.data === 'string')
      .map((node) =>
        new TextDecoder().decode(
          Uint8Array.from(atob(node.data!), (character) => character.charCodeAt(0)),
        ),
      )
      .join('\n');
  });
}

// Регрессия: на HEAD f5387aa зелёный (draft-flush.ts слушает beforeunload на каждом событии); SSD-552 переносит
// сброс черновиков в сессию — тест держит «второй черновик учтён» и после его правки.
test('S-16.5 / FR-98 черновик имени сообщения (группа 1) дважды: второй beforeunload учитывает второй черновик', async ({
  page,
}) => {
  await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
  const first = await place(page, { type: 'service', name: 'Orders', x: 300, y: 300 });
  const queue = await place(page, { type: 'queue', name: 'Bus', x: 700, y: 300 });

  await connect(page, { node: first, side: 'right' }, { node: queue, side: 'left' });
  await selectEdgeVia(page, first, 'Bus');
  await setType(page, EDGE_LABEL.async);
  await enterContracts(page);
  await page.getByRole('button', { name: 'Add message' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add' }).click();
  const name = page.getByLabel('Message name');

  await expect(name).toBeFocused();
  await page.keyboard.type('OrderYak');
  // черновик ещё не в файле: поле не покидали
  expect(await storedContracts(page)).not.toContain('"OrderYak"');
  await beforeUnload(page);
  await expect.poll(() => storedContracts(page), { timeout: 5000 }).toContain('"OrderYak"');
  // страница осталась; новый набор в том же поле — второй черновик
  await expect(name).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('OrderZed');
  await expect(name).toHaveValue('OrderZed');
  expect(await storedContracts(page)).not.toContain('"OrderZed"');
  await beforeUnload(page);
  await expect.poll(() => storedContracts(page), { timeout: 5000 }).toContain('"OrderZed"');
  expect(await storedContracts(page)).not.toContain('"OrderYak"');
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
});
