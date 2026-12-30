// The list of contracts stands where it stood after a return from the detail. The place of a row is its top from the
// top of the scroll area: the scroll number would not do, as heights of unseen rows are estimated.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { buttonNamed } from '@tests/e2e/shared/locators';
import {
  AUTH_WORLD,
  clickEdge,
  enterContracts,
  openWorld,
  QUEUE_WORLD,
  selectEdge,
} from './support/world';

test.use({ locale: 'en-US' });

const VIEW = { width: 1280, height: 800 };

function twoDigits(i: number) {
  return String(i).padStart(2, '0');
}

const responses = Array.from({ length: 30 }, (_, index) => ({
  id: `r${index}`,
  status: 200 + index,
  description: 'ok',
}));

/** Rows of different height, so that estimated heights are wrong */
function many(total: number) {
  return Array.from({ length: total }, (_, i) => contractOfRow(i));
}

function contractOfRow(i: number) {
  const fields: Record<string, unknown> = {
    title: `${i % 4 === 3 ? 'drop' : 'keep'} ${twoDigits(i)}`,
    path: `/p${i}`,
  };

  if (i % 3 !== 2) {
    fields['responses'] = responses;
  }

  return createHttpEntry(`c${twoDigits(i)}`, fields);
}

interface Box {
  key: string;
  top: number;
  bottom: number;
}

interface Seen {
  scroll: number;
  scrollable: number;
  /** The top of the scroll area in the window */
  origin: number;
  /** The visible part: from the bottom of the sticky bar to the lower edge of the area */
  from: number;
  to: number;
  rows: Box[];
  focus: Box;
}

/** The view is read only after no row has moved for 8 frames in a row */
function look(page: Page): Promise<Seen> {
  return page.evaluate(async () => {
    const scroller = (from: Element) => {
      for (let element: Element | null = from; element !== null; element = element.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(element).overflowY)) {
          return element as HTMLElement;
        }
      }

      throw new Error('there is no scroll region');
    };

    const read = () => {
      const back = [...document.querySelectorAll<HTMLElement>('button')].find((element) =>
        /^Back to /.test(element.textContent.trim()),
      )!;
      const root = scroller(back);
      let bar: HTMLElement = back;

      while (getComputedStyle(bar).position !== 'sticky') {
        bar = bar.parentElement!;
      }

      const origin = root.getBoundingClientRect().top;
      const box = (element: Element, key: string) => {
        const rect = element.getBoundingClientRect();

        return { key, top: rect.top - origin, bottom: rect.bottom - origin };
      };

      const active = document.activeElement as HTMLElement;

      return {
        scroll: root.scrollTop,
        scrollable: root.scrollHeight - root.clientHeight,
        origin,
        from: bar.getBoundingClientRect().bottom - origin,
        to: root.clientHeight,
        rows: [...root.querySelectorAll('[data-testid="contract-row"]')].map((item) =>
          box(item, (item as HTMLElement).dataset['contractId']!),
        ),
        focus: box(
          active.closest('[data-testid="contract-row"]') ?? active,
          active.closest<HTMLElement>('[data-testid="contract-row"]')?.dataset['contractId'] ??
            active.getAttribute('type') ??
            active.tagName,
        ),
      };
    };

    let last = '';
    let still = 0;

    for (let i = 0; i < 300; i++) {
      await new Promise((done) => requestAnimationFrame(done));
      const now = read();
      const text = JSON.stringify(now);

      still = text === last ? still + 1 : 0;
      last = text;

      if (still === 8) {
        return now;
      }
    }

    throw new Error('the list did not settle within 300 frames');
  });
}

function at(seen: Seen, id: string): Box {
  const box = seen.rows.find((row) => row.key === id);

  if (box === undefined) {
    throw new Error(`no row ${id}`);
  }

  return box;
}

function whole(seen: Seen) {
  return seen.rows.filter((row) => row.top >= seen.from && row.bottom <= seen.to);
}

function expectWhole(seen: Seen, box: Box) {
  expect(box.top).toBeGreaterThanOrEqual(seen.from - 1);
  expect(box.bottom).toBeLessThanOrEqual(seen.to + 1);
}

function near(got: number, want: number, what: string) {
  expect(Math.abs(got - want), `${what}: ${got} instead of ${want}`).toBeLessThanOrEqual(1);
}

/** The focus is on the row and the row is where it was */
function expectKept(before: Seen, after: Seen, id: string) {
  expect(after.focus.key).toBe(id);
  near(at(after, id).top, at(before, id).top, `position of ${id}`);
}

/** A row with a long detail whose neighbours above and below are whole on screen */
function middle(seen: Seen): { id: string; above: string } {
  const shown = whole(seen);
  const centre = Math.floor(shown.length / 2);
  const i = [centre, centre + 1].find((index) => Number(shown[index]!.key.slice(1)) % 3 !== 2)!;

  expect(i).toBeLessThan(shown.length - 1);

  return { id: shown[i]!.key, above: shown[i - 1]!.key };
}

async function wheel(page: Page, dy: number, isEnough: (seen: Seen) => boolean): Promise<Seen> {
  await page.mouse.move(640, 450);

  for (let i = 0; i < 80; i++) {
    const seen = await look(page);

    if (isEnough(seen)) {
      return seen;
    }

    await page.mouse.wheel(0, dy);
  }

  throw new Error('the wheel did not bring it to the spot');
}

function toMiddle(page: Page) {
  return wheel(page, 300, (seen) => seen.scroll >= 1200);
}

function toEnd(page: Page) {
  return wheel(page, 700, (seen) => seen.scroll >= seen.scrollable - 1);
}

const BROWSERS = ['a plain browser', 'without help from the browser'] as const;

type Browser = (typeof BROWSERS)[number];

async function openList(page: Page, total = 40, browser: Browser = 'a plain browser') {
  await openWorld(
    page,
    { ...AUTH_WORLD, contracts: { e_web_auth: many(total) } },
    { viewport: VIEW },
  );

  if (browser === 'without help from the browser') {
    await page.addStyleTag({ content: '* { overflow-anchor: none !important }' });
  }

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row')).toHaveCount(total);
}

function getRow(page: Page, id: string) {
  return page.locator(`[data-row-key$="/${id}"]`);
}

function trail(page: Page) {
  return page.getByRole('navigation', { name: 'Contracts' });
}

function onDetail(page: Page) {
  return expect(buttonNamed(page, 'Back to list')).toBeVisible();
}

function onList(page: Page) {
  return expect(buttonNamed(page, 'Back to diagram')).toBeVisible();
}

async function openRow(page: Page, id: string) {
  await getRow(page, id).click();
  await onDetail(page);
}

type Way = 'Esc' | 'the "Back to list" button' | 'a breadcrumb';

async function goBack(page: Page, way: Way) {
  if (way === 'Esc') {
    await page.keyboard.press('Escape');
  } else if (way === 'a breadcrumb') {
    await trail(page)
      .getByRole('button', { name: /Web App/ })
      .click();
  } else {
    await buttonNamed(page, 'Back to list').click();
  }

  await onList(page);
}

for (const browser of BROWSERS) {
  for (const [total, list, which, isDeep, way] of [
    [40, 'to the middle', 'in the middle of the screen', false, 'Esc'],
    [40, 'to the middle', 'in the middle of the screen', true, 'the "Back to list" button'],
    [40, 'to the middle', 'in the middle of the screen', true, 'a breadcrumb'],
    [40, 'to the end', 'the last', false, 'Esc'],
    [40, 'not scrolled', 'the first', true, 'Esc'],
    [5, 'no scrolling', 'the third', false, 'Esc'],
  ] as const) {
    test(`${browser}: ${total}, list ${list}, row ${which}, detail ${isDeep ? 'to the end' : 'not scrolled'}, ${way}`, async ({
      page,
    }) => {
      await openList(page, total, browser);

      const scrollList = () => {
        if (list === 'to the middle') {
          return toMiddle(page);
        }

        if (list === 'to the end') {
          return toEnd(page);
        }

        return look(page);
      };

      const before = await scrollList();

      if (list === 'no scrolling') {
        expect(before.scrollable).toBe(0);
      }

      const id = {
        'in the middle of the screen': () => middle(before).id,
        'the last': () => before.rows.at(-1)!.key,
        'the first': () => before.rows[0]!.key,
        'the third': () => before.rows[2]!.key,
      }[which]();

      expectWhole(before, at(before, id));
      await openRow(page, id);

      if (isDeep) {
        expect((await toEnd(page)).scroll).toBeGreaterThan(300);
      }

      await goBack(page, way);
      expectKept(before, await look(page), id);
    });
  }

  test(`${browser}: a second visit returns to the same spot, the shift does not pile up`, async ({
    page,
  }) => {
    await openList(page, 40, browser);
    const first = await toMiddle(page);
    const firstId = middle(first).id;

    await openRow(page, firstId);
    await goBack(page, 'Esc');
    const returned = await look(page);
    const before = await wheel(page, 300, (seen) => seen.scroll >= returned.scroll + 600);
    const secondId = middle(before).id;

    expect(secondId).not.toBe(firstId);

    for (const time of ['second visit', 'third visit']) {
      await test.step(time, async () => {
        await openRow(page, secondId);
        await goBack(page, 'Esc');
        expectKept(before, await look(page), secondId);
      });
    }
  });
}

for (const times of [1, 15]) {
  test(`"›" ${times}: the list shifts no more than needed`, async ({ page }) => {
    await openList(page);
    const before = await toMiddle(page);
    const { id } = middle(before);

    await openRow(page, id);

    for (let i = 0; i < times; i++) {
      await buttonNamed(page, 'Next contract').click();
    }

    await goBack(page, 'the "Back to list" button');
    const after = await look(page);

    expect(after.focus.key).toBe(`c${twoDigits(Number(id.slice(1)) + times)}`);
    expectWhole(after, after.focus);

    if (times === 1) {
      near(at(after, id).top, at(before, id).top, `position of ${id}`);
    } else {
      near(after.focus.bottom, after.to, 'the bottom of the focused row');
    }
  });
}

for (const action of ['Delete contract', 'Duplicate', 'Add contract'] as const) {
  test(`the list changed while the detail was open: ${action}`, async ({ page }) => {
    await openList(page);
    const before = await toMiddle(page);
    const { id, above } = middle(before);

    if (action !== 'Add contract') {
      await openRow(page, id);
    }

    await buttonNamed(page, action).click();

    if (action !== 'Delete contract') {
      await onDetail(page);
      await goBack(page, 'the "Back to list" button');
    }

    await onList(page);
    const after = await look(page);

    expect(after.rows).toHaveLength(action === 'Delete contract' ? 39 : 41);
    const was = before.rows.findIndex((row) => row.key === id);
    const place = { 'Delete contract': was, Duplicate: was + 1, 'Add contract': 40 }[action];

    expect(after.focus.key).toBe(after.rows[place]!.key);

    if (action !== 'Delete contract') {
      expect(before.rows.map((row) => row.key)).not.toContain(after.focus.key);
    }

    expectWhole(after, after.focus);

    if (action === 'Add contract') {
      expect(after.scroll).toBeGreaterThan(before.scroll);
    } else {
      near(at(after, above).top, at(before, above).top, `position of ${above}`);
    }
  });
}

/** A row without an id is keyed by its place in the list */
async function openRows(page: Page, noId: readonly number[], list = many(40)) {
  const contracts = list.map((contract, i) =>
    noId.includes(i) ? { ...contract, id: undefined } : contract,
  );

  await openWorld(
    page,
    { ...AUTH_WORLD, contracts: { e_web_auth: contracts } },
    { viewport: VIEW },
  );
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row')).toHaveCount(40);
}

/** Rows are told apart by title: ids repeat or are missing here */
function names(page: Page) {
  return byTestId(page, 'contract-row').evaluateAll((elements) =>
    elements.map((element) => element.querySelector('[title]')!.getAttribute('title')!),
  );
}

async function putAt(page: Page, i: number, top: (seen: Seen) => number): Promise<Seen> {
  await page.mouse.move(640, 450);

  for (let index = 0; index < 30; index++) {
    const seen = await look(page);
    const off = Math.round(seen.rows[i]!.top - top(seen));

    if (Math.abs(off) <= 1) {
      return seen;
    }

    await page.mouse.wheel(0, off);
  }

  throw new Error('the row did not land in place');
}

async function openAt(page: Page, i: number) {
  await byTestId(page, 'contract-row').nth(i).locator('[data-row-key]').click();
  await onDetail(page);
}

async function expectAfterDelete(
  page: Page,
  { name, top, focus }: { name: string; top: number; focus: string },
) {
  await onList(page);
  const after = await look(page);
  const now = await names(page);

  near(after.rows[now.indexOf(name)]!.top, top, `position of ${name}`);
  const focused = after.rows.findIndex((row) => row.top === after.focus.top);

  expect(now[focused]).toBe(focus);
  expectWhole(after, after.focus);
}

test('"Delete contract", a row 17 below has the same id: neighbours stay in place', async ({
  page,
}) => {
  const list = many(40).map((contract, i) => (i === 35 ? { ...contract, id: 'c18' } : contract));

  await openRows(page, [], list);
  const before = await putAt(page, 18, () => 400);

  await openAt(page, 18);
  await buttonNamed(page, 'Delete contract').click();
  await expectAfterDelete(page, { name: 'keep 17', top: before.rows[17]!.top, focus: 'drop 19' });
});

test('"Delete contract", rows below the deleted one have no id: the next one stays in place', async ({
  page,
}) => {
  await openRows(page, [17, 18, 19, 20, 21, 22, 23, 24]);
  const before = await putAt(page, 16, (seen) => seen.from + 3);

  expect(whole(before)[0]).toEqual(before.rows[16]);
  await openAt(page, 16);
  await buttonNamed(page, 'Delete contract').click();
  await expectAfterDelete(page, { name: 'keep 17', top: before.rows[17]!.top, focus: 'keep 17' });
});

for (const back of [1, 2]) {
  test(`went ${back} back in the detail, duplicated and deleted the copy`, async ({ page }) => {
    await openRows(page, []);
    const before = await putAt(page, 7, () => 400);

    expect(before.scroll).toBeGreaterThan(200);
    await openAt(page, 7);

    for (let i = 0; i < back; i++) {
      await buttonNamed(page, 'Previous contract').click();
    }

    await buttonNamed(page, 'Duplicate').click();
    await expect(trail(page)).toBeVisible();
    await buttonNamed(page, 'Delete contract').click();
    await onList(page);
    expect(await names(page)).toEqual(
      many(40).map((contract) => (contract as { title?: string }).title),
    );
    // The copy stood right under the original
    const focus = back === 1 ? 'drop 07' : 'keep 06';

    await expectAfterDelete(page, { name: 'drop 07', top: before.rows[7]!.top, focus });
  });
}

test("a deletion in the list is undone in another row's detail, then that row is deleted", async ({
  page,
}) => {
  await openRows(page, []);
  await putAt(page, 5, () => 400);
  await byTestId(page, 'contract-row').nth(5).hover();
  await byTestId(page, 'contract-row')
    .nth(5)
    .getByRole('button', { name: 'Delete contract' })
    .click();
  await expect(byTestId(page, 'contract-row')).toHaveCount(39);
  // Without row 05 every later row has a number one less
  const before = await putAt(page, 17, () => 400);
  const first = before.rows.findIndex((row) => row.top >= before.from);
  const name = (await names(page))[first]!;

  expect(first).toBeGreaterThanOrEqual(10);
  expect(first).toBeLessThan(17);
  await openAt(page, 17);
  await page.locator('[data-testid=btn-undo]:visible').click();
  await buttonNamed(page, 'Delete contract').click();
  await onList(page);
  const now = await names(page);

  expect(now).toHaveLength(39);
  expect(now[5]).toBe('keep 05');
  expect(now).not.toContain('keep 18');
  await expectAfterDelete(page, { name, top: before.rows[first]!.top, focus: 'drop 19' });
});

test('a chain\'s position does not carry over to an edge: "Open on the connection", "Back to list"', async ({
  page,
}) => {
  const upTo = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
  const message = (side: string) => (i: number) => ({
    id: `${side}${twoDigits(i)}`,
    form: 'async',
    name: `Msg${twoDigits(i)}`,
    channel: `ch${i}`,
    direction: i < 33 ? 'forward' : 'backward',
  });
  // Messages 33…39 go backwards: they are last in the chain, but their group is first on the second connection. So the
  // place of 33 in the chain, carried over, would shift the list.
  const readers = [...upTo(0, 33), 34, 35, 33, ...upTo(36, 40)];

  await openWorld(
    page,
    {
      ...QUEUE_WORLD,
      contracts: { e_oq: upTo(0, 40).map(message('p')), e_qb: readers.map(message('s')) },
    },
    { viewport: VIEW },
  );
  await clickEdge(page, 'e_oq');
  await clickEdge(page, 'e_qb', 'Shift');
  await enterContracts(page);
  const before = await toEnd(page);

  expect(before.rows).toHaveLength(40);
  expect(before.scroll).toBeGreaterThan(600);
  expectWhole(before, at(before, 's33'));
  await openRow(page, 's33');
  await buttonNamed(page, 'Open on connection Orders Queue — Billing').click();
  await expect(trail(page)).toContainText('Orders Queue → Billing');
  await buttonNamed(page, 'Back to list').click();
  await onList(page);
  const after = await look(page);

  expect(after.rows[2]!.key).toBe('s33');
  expect(after.focus.key).toBe('s33');
  expect(at(after, 's33').top).toBeGreaterThan(at(before, 's33').top);
  expect(after.scroll).toBe(0);
});

test("leaving to the sheet and entering the same edge's contracts: the list starts at the top", async ({
  page,
}) => {
  await openList(page);
  const before = await toEnd(page);

  expect(before.scroll).toBeGreaterThan(1200);
  await openRow(page, 'c39');
  await trail(page).getByRole('button').first().click();
  await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
  await enterContracts(page);
  const after = await look(page);

  expect(after.rows).toHaveLength(40);
  expect(after.scroll).toBe(0);
});

async function putRow(page: Page, want: (seen: Seen, height: number) => number) {
  const { id } = middle(await toMiddle(page));

  for (let i = 0; i < 20; i++) {
    const seen = await look(page);
    const box = at(seen, id);
    const off = Math.round(box.top - want(seen, box.bottom - box.top));

    if (Math.abs(off) <= 1) {
      return { id, before: seen, box };
    }

    await page.mouse.wheel(0, off);
  }

  throw new Error('the row did not land in place');
}

/** A click on the element itself would scroll the list first */
async function clickSeen(page: Page, seen: Seen, box: Box) {
  const top = Math.max(box.top, seen.from);
  const bottom = Math.min(box.bottom, seen.to);

  await page.mouse.click(640, seen.origin + (top + bottom) / 2);
}

for (const [name, want, shrink] of [
  [
    'upper half under the actions row',
    (seen: Seen, height: number) => seen.from - height / 2,
    null,
  ],
  [
    'lower half beyond the bottom border',
    (seen: Seen, height: number) => seen.to - height / 2,
    null,
  ],
  [
    'window shorter, its border crosses the row',
    (seen: Seen, height: number) => seen.to - height - 4,
    'across-row',
  ],
  [
    'window shorter, the old spot is beyond the border',
    (seen: Seen, height: number) => seen.to - height - 4,
    'past-border',
  ],
] as const) {
  test(`${name}`, async ({ page }) => {
    await openList(page);
    const { id, before, box } = await putRow(page, want);

    await clickSeen(page, before, box);
    await onDetail(page);

    if (shrink !== null) {
      const edge = shrink === 'across-row' ? (box.top + box.bottom) / 2 : box.top - 40;

      await page.setViewportSize({
        width: VIEW.width,
        height: Math.round(VIEW.height - (before.to - edge)),
      });
    }

    await goBack(page, 'Esc');
    const after = await look(page);

    expect(after.focus.key).toBe(id);

    if (shrink !== null) {
      expect(after.to).toBeLessThan(before.to - 20);
    }

    if (shrink === 'past-border') {
      expectWhole(after, after.focus);
      near(after.focus.bottom, after.to, 'the bottom of the row');
    } else {
      near(at(after, id).top, box.top, `position of ${id}`);
    }
  });
}

test('deleted a row truncated by the bottom side: the one taking its place is fully visible', async ({
  page,
}) => {
  await openList(page);
  const { id, before, box } = await putRow(page, (seen, height) => seen.to - height / 2);

  await clickSeen(page, before, box);
  await onDetail(page);
  await buttonNamed(page, 'Delete contract').click();
  await onList(page);
  const after = await look(page);

  expect(after.focus.key).toBe(
    before.rows[before.rows.findIndex((row) => row.key === id) + 1]!.key,
  );
  expectWhole(after, after.focus);
  near(after.focus.bottom, after.to, 'the bottom of the focused row');
});

// A guard: the place is counted from the first remaining row that is whole, which is the next one
test('deleted a row truncated by the top side: the next one is fully visible and in the same spot', async ({
  page,
}) => {
  await openList(page);
  const { id, before, box } = await putRow(page, (seen, height) => seen.from - height / 2);
  const next = before.rows[before.rows.findIndex((row) => row.key === id) + 1]!;

  expectWhole(before, next);
  await clickSeen(page, before, box);
  await onDetail(page);
  await buttonNamed(page, 'Delete contract').click();
  await onList(page);
  const after = await look(page);

  expectWhole(after, after.focus);
  expectKept(before, after, next.key);
});

for (const [press, step] of [
  ['Next contract', 1],
  ['Previous contract', -1],
] as const) {
  test(`the neighbour row is truncated by the side: ${press}, it becomes fully visible`, async ({
    page,
  }) => {
    await openList(page);
    const { id } = middle(await toMiddle(page));
    const i = Number(id.slice(1));
    // The row to open is whole, exactly half of its neighbour is visible
    const before = await putAt(page, i + step, (seen) => {
      const height = seen.rows[i + step]!.bottom - seen.rows[i + step]!.top;

      return (step === 1 ? seen.to : seen.from) - height / 2;
    });

    expectWhole(before, before.rows[i]!);
    await openRow(page, id);
    await buttonNamed(page, press).click();
    await goBack(page, 'the "Back to list" button');
    const after = await look(page);

    expect(after.focus.key).toBe(`c${twoDigits(i + step)}`);
    expectWhole(after, after.focus);

    if (step === 1) {
      near(after.focus.bottom, after.to, 'the bottom of the focused row');
    } else {
      near(after.focus.top, after.from, 'the top of the focused row');
    }
  });
}

test('the filter hid the opened row: the filter field is fully visible, the shift is minimal', async ({
  page,
}) => {
  await openList(page);
  const filter = page.getByRole('searchbox', { name: 'Filter' });

  await filter.fill('keep');
  await expect(byTestId(page, 'contract-row')).toHaveCount(30);
  const { id } = middle(await toMiddle(page));

  await openRow(page, id);
  await buttonNamed(page, 'Edit').click();
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('other');
  await goBack(page, 'the "Back to list" button');
  await expect(byTestId(page, 'contract-row')).toHaveCount(29);
  await expect(filter).toBeFocused();
  await expect(filter).toHaveValue('keep');
  const after = await look(page);

  expectWhole(after, after.focus);
  near(after.focus.top, after.from, 'the top of the filter field');
});

test('a new contract undone in the detail: the first row, the list starts at the top', async ({
  page,
}) => {
  await openList(page);
  await toMiddle(page);
  await buttonNamed(page, 'Add contract').click();
  await onDetail(page);
  await buttonNamed(page, 'Undo').click();
  await onList(page);
  await expect(page.getByRole('status').filter({ hasText: 'Contract deleted' })).toHaveCount(1);
  const after = await look(page);

  expect(after.rows).toHaveLength(40);
  expect(after.focus.key).toBe('c00');
  expect(after.scroll).toBe(0);
});

// Holding the place must not fight the user who takes the list on the very next frame after the return
for (const [name, type, init] of [
  ['wheel', 'wheel', { deltaY: 300 }],
  ['key', 'keydown', { key: 'PageDown', code: 'PageDown' }],
  ['scrollbar', 'pointerdown', {}],
] as const) {
  test(`the user's scrolling right after returning stays: ${name}`, async ({ page }) => {
    await openList(page);
    const before = await toMiddle(page);
    const { id } = middle(before);

    await openRow(page, id);

    await page.evaluate(
      async ([event, options]) => {
        const back = [...document.querySelectorAll('button')].find(
          (button) => button.textContent.trim() === 'Back to list',
        )!;

        back.click();
        await new Promise((done) => requestAnimationFrame(done));
        const list = document.querySelector('[data-testid="contract-row"]')!;
        const make = { wheel: WheelEvent, keydown: KeyboardEvent, pointerdown: PointerEvent };

        list.dispatchEvent(new make[event](event, { bubbles: true, ...options }));
        let root = list.parentElement!;

        while (!/auto|scroll/.test(getComputedStyle(root).overflowY)) {
          root = root.parentElement!;
        }

        root.scrollTop += 300;
      },
      [type, init] as const,
    );

    const after = await look(page);

    expect(after.focus.key).toBe(id);
    near(at(after, id).top, at(before, id).top - 300, `position of ${id}`);
  });
}
