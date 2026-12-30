// SSD-815 (тестер): подписи контрактов в настоящем браузере. Сценарии S-3, S-5, S-9, S-13; остальное -
// tests/features/contracts-edit/ssd815-labels.test.tsx. Ожидания - из сценариев тикета.
import { expect, test, type Page } from '@playwright/test';
import { exportVia } from '@tests/fixtures/contracts/states';
import {
  UNDO,
  blurField,
  box,
  diskC,
  editor,
  rows,
  type Rec,
} from '@tests/fixtures/contracts/two-files';
import { tid } from '@tests/e2e/editor/support';
import { asText, writtenFiles } from '@tests/e2e/export/support';
import {
  QUEUE_WORLD,
  TYPES_WORLD,
  clickEdge,
  enterContracts,
  openWorld,
  selectEdge,
  type World,
} from './support/world';

test.use({ locale: 'ru-RU' });

function msg(id: string, name: string, direction: string, extra = {}): Rec {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction,
    description: 'd',
    ...extra,
  };
}

function queue(contracts: Record<string, Rec[]>): World {
  return { ...QUEUE_WORLD, contracts };
}

function path(page: Page) {
  return page.getByRole('navigation', { name: 'Контракты' });
}

async function edit(page: Page, i = 0) {
  await rows(page).nth(i).locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Изменить', exact: true }).click();
  await expect(editor(page)).toBeVisible();
}

/** Правка первого сообщения связи Order Service → Orders Queue. */
async function openMessage(page: Page, contracts: Record<string, Rec[]>) {
  const { cPath } = await openWorld(page, queue(contracts));

  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await edit(page);

  return cPath;
}

for (const [name, trail] of [
  ['Открыть на связи Order Service — Orders Queue', 'Order Service → Orders Queue · Async'],
  ['Открыть на связи Orders Queue — Billing', 'Orders Queue → Billing · Async'],
] as const) {
  test(`S-3 «${name}» открывает названную связь`, async ({ page }) => {
    await openWorld(
      page,
      queue({
        e_oq: [msg('m1', 'Paid', 'forward', { description: 'one' })],
        e_qb: [msg('m2', 'Paid', 'forward', { description: 'two' })],
      }),
    );
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await tid(page, 'contracts-entry').click();
    const note = tid(page, 'contracts-chain-conflicts');

    await expect(note.getByRole('button')).toHaveText([
      'Открыть на связи Order Service — Orders Queue',
      'Открыть на связи Orders Queue — Billing',
    ]);
    await note.getByRole('button', { name, exact: true }).click();
    await expect(path(page)).toContainText(trail);
    await expect(rows(page)).toHaveCount(1);
  });
}

for (const [type, arrow] of [
  ['websocket', '↔'],
  ['http', '→'],
  ['soap', '→'],
] as const) {
  test(`S-5 ${type}: в пути, в отмене и в экспорте «${arrow}»`, async ({ page }) => {
    const id = `e_${type}`;
    const { cPath } = await openWorld(page, {
      ...TYPES_WORLD,
      contracts: { [id]: [{ id: 'g', form: 'generic', operation: 'op' }] },
    });
    const label = `A ${type} ${arrow} B ${type}`;

    await selectEdge(page, `A ${type}`, `B ${type}`);
    await enterContracts(page);
    await expect(path(page)).toContainText(`${label} · `);
    await edit(page);
    await expect(path(page)).toContainText(`${label} · `);
    await box(editor(page), 'Описание поведения').fill('text');
    await blurField(page);
    await diskC(page, cPath, (contracts) => contracts.edges[id]?.[0]?.['description'] === 'text');
    await page.getByRole('button', { name: 'К списку' }).click();
    await page.getByRole('button', { name: 'К схеме' }).click();
    await expect(tid(page, 'title-block')).toBeVisible();
    await page.keyboard.press(UNDO);
    await expect(page.getByText(`Отменено: правка контрактов ${label}`)).toBeVisible();
    expect((await exportVia(page, 'currentDiagram', 'markdown', 'ru')).error).toBeNull();
    expect(asText((await writtenFiles(page, '.md'))[0]!)).toContain(`### ${label}, `);
  });
}

test('S-9 одна связь в двух ролях: строки «используется на …» нет', async ({ page }) => {
  await openMessage(page, { e_oq: [msg('m1', 'Paid', 'forward'), msg('m2', 'Paid', 'backward')] });
  await expect(box(editor(page), 'Имя сообщения')).toHaveValue('Paid'); // контроль: правка открыта
  await expect(editor(page).getByText(/используется на|Изменится на всех/)).toHaveCount(0);
});

test('S-9 три связи, на первой две роли: «на 3 связях»', async ({ page }) => {
  await openMessage(page, {
    e_oq: [msg('m1', 'Paid', 'forward'), msg('m2', 'Paid', 'backward')],
    e_qb: [msg('m3', 'Paid', 'forward')],
    e_iq: [msg('m4', 'Paid', 'forward')],
  });
  await expect(editor(page)).toContainText('Сообщение используется на 3 связях этой очереди');
  await expect(editor(page).getByText('Изменится на всех 3 связях')).toHaveCount(2);
});

test('S-13 одна связь: удержание Enter меняет имя у обеих записей одним шагом', async ({
  page,
}) => {
  const cPath = await openMessage(page, {
    e_oq: [msg('m1', 'Paid', 'forward'), msg('m2', 'Paid', 'backward')],
  });
  const name = box(editor(page), 'Имя сообщения');

  await name.fill('Settled');

  for (let i = 0; i < 5; i++) {
    await page.keyboard.down('Enter');
  }

  await page.keyboard.up('Enter');
  await expect(page.getByText(/Переименовать сообщение/)).toHaveCount(0);
  const namesAre = (value: string) =>
    diskC(
      page,
      cPath,
      (contracts) => (contracts.edges['e_oq'] ?? []).map((edge) => edge['name']).join() === value,
    );

  await namesAre('Settled,Settled');
  await blurField(page);
  await page.keyboard.press(UNDO);
  await namesAre('Paid,Paid');
  await expect(name).toHaveValue('Paid');
});

test('S-13 две связи: вопрос о двух, после подтверждения имя у трёх записей', async ({ page }) => {
  const cPath = await openMessage(page, {
    e_oq: [msg('m1', 'Paid', 'forward'), msg('m2', 'Paid', 'backward')],
    e_qb: [msg('m3', 'Paid', 'forward')],
  });

  await box(editor(page), 'Имя сообщения').fill('Settled');
  await page.keyboard.press('Tab');
  const question = page.getByRole('group', { name: 'Переименовать сообщение на 2 связях?' });

  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Переименовать' }).click();
  const all = (value: string) =>
    diskC(page, cPath, (contracts) =>
      [...(contracts.edges['e_oq'] ?? []), ...(contracts.edges['e_qb'] ?? [])].every(
        (edge) => edge['name'] === value,
      ),
    );

  expect((await all('Settled')).edges['e_oq']).toHaveLength(2);
  await blurField(page);
  await page.keyboard.press(UNDO);
  await all('Paid');
});
