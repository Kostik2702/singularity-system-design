// SSD-479 CT-T6: перенос свидетелей SSD-568 (тестер, $S/t552/e2e-src/t568/repeat.spec.ts, R1/R2) — повторный уход со
// страницы с черновиком Имени сообщения очереди группы 1: первый уход отменён, снова набор, второй уход видит второй
// черновик (FR-98, S-16.5 веб). Смысл тестов не менялся.
import { expect, test, type Page } from '@playwright/test';
import {
  EDGE_LABEL,
  SNAPSHOT_KEY,
  connect,
  openEmptySheet,
  place,
  selectEdgeVia,
  setType,
  byTestId,
} from '@tests/e2e/editor/support';

// SSD-568 return (tester): a SECOND leave of the page after the first one was answered "stay", group 1.
// Oracle (SSD-552 criterion 4, owner decision): every beforeunload sees the draft typed in «Message name»
// at that moment — the warning is raised although the document was saved after the first leave.
test.use({ locale: 'en-US' });
test.setTimeout(120_000);

async function newMessageWithDraft(page: Page, typed: string): Promise<void> {
  await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
  const first = await place(page, { type: 'service', name: 'Orders', x: 300, y: 300 });
  const queue = await place(page, { type: 'queue', name: 'Bus', x: 700, y: 300 });

  await connect(page, { node: first, side: 'right' }, { node: queue, side: 'left' });
  await selectEdgeVia(page, first, 'Bus');
  await setType(page, EDGE_LABEL.async);
  await byTestId(page, 'contracts-entry').click();
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
  await page.getByRole('button', { name: 'Add message' }).first().click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Add' }).click();
  const name = page.getByLabel('Message name');

  await expect(name).toBeFocused();
  await page.keyboard.type(typed);
  await expect(name).toHaveValue(typed);
}

function storedContracts(page: Page) {
  return page.evaluate((key) => {
    const raw = sessionStorage.getItem(key);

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
  }, SNAPSHOT_KEY);
}

function fireLeave(page: Page) {
  return page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });

    window.dispatchEvent(event);

    return event.defaultPrevented;
  });
}

async function saveAndWait(page: Page, stored: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => storedContracts(page), { timeout: 5000 }).toContain(`"${stored}"`);
}

test('T568-R1 beforeunload event: first leave cancelled (stay), save, type again -> the second leave sees the second draft', async ({
  page,
}, info) => {
  try {
    await newMessageWithDraft(page, 'OrderZed');
    await saveAndWait(page, 'OrderZed');
    await page.keyboard.type('Q');
    expect(await fireLeave(page)).toBe(true);
    await saveAndWait(page, 'OrderZedQ');
    await page.keyboard.type('W');
    await expect(page.getByLabel('Message name')).toHaveValue('OrderZedQW');
    // control: the same probe on a clean page with no draft says false (the oracle can say "no")
    expect(await fireLeave(page)).toBe(true);
    await saveAndWait(page, 'OrderZedQW');
    expect(await fireLeave(page)).toBe(false);
  } finally {
    await page.screenshot({ path: info.outputPath('r1.png') }).catch(() => undefined);
  }
});

test('T568-R2 real page close: "Leave site?" answered stay, save, type again -> the browser asks again', async ({
  page,
}, info) => {
  const dialogs: string[] = [];

  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });

  try {
    await newMessageWithDraft(page, 'OrderZed');
    await saveAndWait(page, 'OrderZed');
    await page.keyboard.type('Q');
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => dialogs.length, { timeout: 5000 }).toBe(1);
    expect(page.isClosed()).toBe(false);
    await saveAndWait(page, 'OrderZedQ');
    await page.getByLabel('Message name').focus();
    await page.keyboard.type('W');
    await expect(page.getByLabel('Message name')).toHaveValue('OrderZedQW');
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => dialogs.length, { timeout: 5000 }).toBe(2);
    expect(dialogs).toEqual(['beforeunload', 'beforeunload']);
    expect(page.isClosed()).toBe(false);
  } finally {
    if (!page.isClosed()) {
      await page.screenshot({ path: info.outputPath('r2.png') }).catch(() => undefined);
    }
  }
});
