// Repeated ids of parts and contracts in the real browser; the rest is in tests/features/contracts-edit and
// tests/format/contracts-ops. Expected values are counted by hand from the rules, not taken from the code.
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  exportVia,
  reopenChat,
  startLog,
  takeLog,
  writesTo,
} from '@tests/fixtures/contracts/states';
import {
  blockOf,
  blurField,
  box,
  diskText,
  editor,
  rows,
  saved,
  UNDO,
} from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { AUTH_WORLD, enterContracts, fileText, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US' });

/** `p:A` is a part with the id `p` and the name (or description) A. */
function list(spec: string, make: (id: string, mark: string, i: number) => RawRecord): RawRecord[] {
  return spec.split(' ').map((part, i) => {
    const [id, mark] = part.split(':') as [string, string];

    return make(id, mark, i);
  });
}

function fields(spec: string) {
  return list(spec, (id, name) => ({ id, name, type: 'string' }));
}

function answers(spec: string) {
  return list(spec, (id, description, i) => ({ id, status: 200 + i, description }));
}

async function openContracts(
  page: Page,
  contracts: RawRecord[],
): Promise<{ contractsPath: string }> {
  const world = await openWorld(page, { ...AUTH_WORLD, contracts: { e_web_auth: contracts } });

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(contracts.length);

  return world;
}

async function openFirst(page: Page) {
  await rows(page).first().locator('[data-row-key]').click();
  await expect(byTestId(page, 'contract-detail')).toBeVisible();
}

function edit(page: Page) {
  return page.getByRole('button', { name: 'Edit', exact: true }).click();
}

const KINDS = {
  поля: {
    extra: (spec: string) => ({ query: fields(spec) }),
    items: (page: Page) => blockOf(editor(page), 'Query parameters').locator('tbody tr'),
    label: 'Field',
  },
  карточки: {
    extra: (spec: string) => ({ responses: answers(spec) }),
    items: (page: Page) => editor(page).locator('[data-parts="responses"] > [role="group"]'),
    label: 'Description',
  },
} as const;

function values(items: Locator, label: string) {
  return items.evaluateAll(
    (elements, name) =>
      elements.map(
        (element) =>
          Array.from(element.querySelectorAll('input')).find(
            (input) => input.labels?.[0]?.textContent === name,
          )?.value,
      ),
    label,
  );
}

async function expectOrder(items: Locator, label: string, marks: string) {
  await expect.poll(async () => (await values(items, label)).join('')).toBe(marks);
}

for (const [kind, { extra, items, label }] of Object.entries(KINDS)) {
  for (const spec of ['p:A p:B p:C', 'p:A q:B r:C']) {
    test(`S-11 ${kind} [${spec}]: удержание Enter на «Удалить» убирает одну строку`, async ({
      page,
    }) => {
      await openContracts(page, [createHttpEntry('c1', extra(spec))]);
      await openFirst(page);
      await edit(page);
      await expectOrder(items(page), label, 'ABC');
      await items(page)
        .first()
        .getByRole('button', { name: /^Delete/ })
        .first()
        .focus();

      // A press and five auto-repeats: the browser marks a second `down` without `up` as `repeat`
      for (let i = 0; i < 6; i++) {
        await page.keyboard.down('Enter');
      }

      await page.keyboard.up('Enter');
      await expectOrder(items(page), label, 'BC');
      await blurField(page);
      await page.keyboard.press(UNDO);
      await expectOrder(items(page), label, 'ABC');
      // A second step of undo would show: the parts change no more
      await page.keyboard.press(UNDO);
      await expectOrder(items(page), label, 'ABC');
    });
  }
}

for (const [was, becomes, focused] of [
  ['q:D q2:C p:A r:E p:B', 'DCABE', ['B']],
  // Two rows of one id cannot be told apart, so the focus may stay at the former place
  ['q:D p:A p:B', 'DBA', ['A', 'B']],
  ['q:D r:A s:B', 'DBA', ['B']],
] as const) {
  test(`S-22 [${was}]: после «Выше» нажатие действует на строку с фокусом`, async ({ page }) => {
    await openContracts(page, [createHttpEntry('c1', { query: fields(was) })]);
    await openFirst(page);
    await edit(page);
    const items = KINDS['поля'].items(page);
    const start = was.split(' ').map((part) => part.split(':')[1]!);

    await items.nth(start.indexOf('B')).getByRole('button', { name: 'Move up' }).focus();
    await page.keyboard.press('Enter');
    await expectOrder(items, 'Field', becomes);
    const focus = () =>
      page.evaluate(() => ({
        button: document.activeElement?.getAttribute('aria-label'),
        row: document.activeElement?.closest('tr')?.querySelector('input')?.value,
      }));
    const at = await focus();

    expect(at.button).toBe('Move up');
    expect(focused).toContain(at.row);
    const next = [...becomes];
    const place = next.indexOf(at.row!);

    next.splice(place - 1, 0, ...next.splice(place, 1));
    await page.keyboard.press('Enter');
    await expectOrder(items, 'Field', next.join(''));
  });
}

test('S-20 чтение: переход к следующему контракту и обратно, предупреждений о ключах нет', async ({
  page,
}) => {
  const noise: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') {
      noise.push(message.text());
    }
  });

  await openContracts(page, [
    createHttpEntry('c1', { query: fields('p:nA p:nB q:nD') }),
    createHttpEntry('c2', { query: fields('p:nE p:nF') }),
  ]);
  await openFirst(page);
  const names = async () =>
    (await byTestId(page, 'contract-detail').locator('tbody tr').allInnerTexts()).map(
      (row) => /n[A-Z]/.exec(row)?.[0],
    );

  await expect.poll(names).toEqual(['nA', 'nB', 'nD']);
  await page.getByRole('button', { name: 'Next contract' }).click();
  await expect.poll(names).toEqual(['nE', 'nF']);
  await page.getByRole('button', { name: 'Previous contract' }).click();
  await expect.poll(names).toEqual(['nA', 'nB', 'nD']);
  expect(noise.filter((message) => message.includes('key'))).toEqual([]);
});

test.describe('S-19 файл с повторами меняется только там, где была правка', () => {
  const contracts: RawRecord[] = [
    createHttpEntry('c1', {
      title: 'First',
      query: fields('p:a p:b'),
      responses: answers('p:one p:two q:three'),
    }),
    createHttpEntry('c2', { title: 'Other' }),
    createHttpEntry('c1', { title: 'Twin', responses: answers('p:x p:y') }),
  ];

  /** The file as the application writes it: an edit and its reverse, then the project opened anew. */
  async function inAppForm(page: Page): Promise<{ contractsPath: string; text: string }> {
    const { contractsPath } = await openContracts(page, contracts);

    await openFirst(page);
    await edit(page);
    await box(editor(page), 'Title').fill('First1');
    await diskText(
      page,
      contractsPath,
      (content) => content !== null && content.includes('First1'),
    );
    await box(editor(page), 'Title').fill('First');
    const text = await diskText(
      page,
      contractsPath,
      (content) => content !== null && !content.includes('First1'),
    );

    await saved(page);
    await reopenChat(page);
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await openFirst(page);
    await edit(page);
    // Control: the file holds the repeats, in the form the application writes
    const edges = (JSON.parse(text!) as { edges: Record<string, RawRecord[]> }).edges;

    expect(edges['e_web_auth']).toEqual(contracts);

    return { contractsPath, text: text! };
  }

  const second = (page: Page) => KINDS['карточки'].items(page).nth(1);
  const idsOf = (text: string) => text.match(/"id": "[^"]*"/g);

  test('просмотр, правка без изменений, экспорт и закрытие проекта файл не пишут', async ({
    page,
  }) => {
    const { contractsPath, text } = await inAppForm(page);

    await startLog(page);
    expect(await values(KINDS['карточки'].items(page), 'Description')).toEqual([
      'one',
      'two',
      'three',
    ]);
    const out = await exportVia(page, 'currentDiagram');

    expect(out.error).toBeNull();
    await byTestId(page, 'btn-back').first().click();
    await expect(byTestId(page, 'project-row').first()).toBeVisible();
    const log = await takeLog(page);

    expect(writesTo(log, contractsPath)).toEqual([]);
    // Control: the log was kept, the export is in it
    expect(log.length).toBeGreaterThan(0);
    expect(await fileText(page, contractsPath)).toBe(text);
  });

  test('правка второго ответа меняет одну строку файла, отмена возвращает байты', async ({
    page,
  }) => {
    const { contractsPath, text } = await inAppForm(page);

    await box(second(page), 'Description').fill('changed');
    const after = await diskText(
      page,
      contractsPath,
      (content) => content !== null && content.includes('changed'),
    );

    await saved(page);
    const was = text.split('\n');
    const now = after!.split('\n');

    expect(now).toHaveLength(was.length);
    const other = now.flatMap((line, i) =>
      line === was[i] ? [] : [[was[i]!.trim(), line.trim()]],
    );

    expect(other).toEqual([['"description": "two"', '"description": "changed"']]);
    expect(idsOf(after!)).toEqual(idsOf(text));
    await blurField(page);
    await page.keyboard.press(UNDO);
    expect(await diskText(page, contractsPath, (content) => content === text)).toBe(text);
  });

  test('удаление второго ответа переживает закрытие и открытие проекта', async ({ page }) => {
    const { contractsPath } = await inAppForm(page);

    await second(page)
      .getByRole('button', { name: /^Delete response/ })
      .click();
    await diskText(
      page,
      contractsPath,
      (content) => content !== null && !content.includes('"two"'),
    );
    await saved(page);
    await byTestId(page, 'btn-back').first().click();
    await reopenChat(page);
    await selectEdge(page, 'Web App', 'Auth Service');
    await enterContracts(page);
    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).nth(2)).toContainText('duplicate id');
    await openFirst(page);
    await edit(page);
    expect(await values(KINDS['карточки'].items(page), 'Description')).toEqual(['one', 'three']);
    const file = JSON.parse((await fileText(page, contractsPath))!) as {
      edges: Record<string, RawRecord[]>;
    };
    const [first, ...rest] = contracts;
    const kept = (first!['responses'] as RawRecord[]).filter(
      (response) => response['description'] !== 'two',
    );

    expect(file.edges['e_web_auth']).toEqual([{ ...first, responses: kept }, ...rest]);
  });
});
