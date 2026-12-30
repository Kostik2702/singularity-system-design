// The draft of a message name reaches the contracts file at every beforeunload, not only at the first.
// The closing of the Tauri window is checked by hand: tests/manual/contracts-platforms.md.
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

/** As on closing the tab; the page stays, as after the answer to stay. */
function beforeUnload(page: Page) {
  return page.evaluate(() => {
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  });
}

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

// The drafts are flushed at every beforeunload, so the second draft has to be counted too.
test('a draft of the name of a message of one connection, typed twice: the second beforeunload takes the second draft into account', async ({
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
  // The draft is not in the file yet: the field was not left
  expect(await storedContracts(page)).not.toContain('"OrderYak"');
  await beforeUnload(page);
  await expect.poll(() => storedContracts(page), { timeout: 5000 }).toContain('"OrderYak"');
  // The page stayed; new typing in the same field is the second draft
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
