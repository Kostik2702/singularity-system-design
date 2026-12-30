// SSD-873 (тестер): список контрактов после возврата из детали стоит там же, где стоял. Сценарии S-1…S-5, S-10 и S-11
// тикета, каждая строка Examples; ожидания из FR-1, FR-2 и решений G-1…G-3, G-6…G-9, G-12, не из кода.
// Место строки - верх её прямоугольника от верха области прокрутки: число прокрутки не годится, высота невиденных
// строк приблизительная (G-1). Подсказки и образец (S-6…S-8): tests/features/contracts-read и contracts-edit.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  AUTH_WORLD,
  clickEdge,
  enterContracts,
  http,
  openWorld,
  QUEUE_WORLD,
  selectEdge,
} from './support/world';

test.use({ locale: 'en-US' });

const VIEW = { width: 1280, height: 800 };

function two(i: number) {
  return String(i).padStart(2, '0');
}

const responses = Array.from({ length: 30 }, (_, index) => ({
  id: `r${index}`,
  status: 200 + index,
  description: 'ok',
}));

/** Строки разной высоты: у каждой третьей нет ответов. Слово «keep» - у трёх из четырёх, для фильтра. */
function many(total: number) {
  return Array.from({ length: total }, (_, i) =>
    http(`c${two(i)}`, {
      title: `${i % 4 === 3 ? 'drop' : 'keep'} ${two(i)}`,
      path: `/p${i}`,
      ...(i % 3 === 2 ? {} : { responses }),
    }),
  );
}

interface Box {
  key: string;
  top: number;
  bottom: number;
}
interface Seen {
  scroll: number;
  scrollable: number;
  /** Верх области прокрутки в окне. */
  origin: number;
  /** Видимая часть: низ липкой строки действий и нижний край области (FR-2). */
  from: number;
  to: number;
  rows: Box[];
  focus: Box;
}

/** Снимок экрана вида после того, как место каждой строки не менялось 8 кадров подряд. */
function look(page: Page): Promise<Seen> {
  return page.evaluate(async () => {
    const scroller = (from: Element) => {
      for (let element: Element | null = from; element !== null; element = element.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(element).overflowY)) {
          return element as HTMLElement;
        }
      }

      throw new Error('нет области прокрутки');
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

    throw new Error('список не успокоился за 300 кадров');
  });
}

function at(seen: Seen, id: string): Box {
  const box = seen.rows.find((row) => row.key === id);

  if (box === undefined) {
    throw new Error(`нет строки ${id}`);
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
  expect(Math.abs(got - want), `${what}: ${got} вместо ${want}`).toBeLessThanOrEqual(1);
}

/** FR-1: фокус на строке, строка на записанном месте. */
function expectKept(before: Seen, after: Seen, id: string) {
  expect(after.focus.key).toBe(id);
  near(at(after, id).top, at(before, id).top, `место ${id}`);
}

/** Строка в середине экрана: у неё длинная деталь, соседи сверху и снизу видны целиком. */
function middle(seen: Seen): { id: string; above: string } {
  const shown = whole(seen);
  const centre = Math.floor(shown.length / 2);
  const i = [centre, centre + 1].find((index) => Number(shown[index]!.key.slice(1)) % 3 !== 2)!;

  expect(i).toBeLessThan(shown.length - 1);

  return { id: shown[i]!.key, above: shown[i - 1]!.key };
}

/** Колесо над серединой вида, пока не выполнится условие. */
async function wheel(page: Page, dy: number, enough: (seen: Seen) => boolean): Promise<Seen> {
  await page.mouse.move(640, 450);

  for (let i = 0; i < 80; i++) {
    const seen = await look(page);

    if (enough(seen)) {
      return seen;
    }

    await page.mouse.wheel(0, dy);
  }

  throw new Error('колесо не довело до места');
}

function toMiddle(page: Page) {
  return wheel(page, 300, (seen) => seen.scroll >= 1200);
}

function toEnd(page: Page) {
  return wheel(page, 700, (seen) => seen.scroll >= seen.scrollable - 1);
}

const BROWSERS = ['обычный браузер', 'без помощи браузера'] as const;

type Browser = (typeof BROWSERS)[number];

async function openList(page: Page, total = 40, browser: Browser = 'обычный браузер') {
  await openWorld(
    page,
    { ...AUTH_WORLD, contracts: { e_web_auth: many(total) } },
    { viewport: VIEW },
  );

  if (browser === 'без помощи браузера') {
    await page.addStyleTag({ content: '* { overflow-anchor: none !important }' });
  }

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row')).toHaveCount(total);
}

function getRow(page: Page, id: string) {
  return page.locator(`[data-row-key$="/${id}"]`);
}

function getButton(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

function trail(page: Page) {
  return page.getByRole('navigation', { name: 'Contracts' });
}

function onDetail(page: Page) {
  return expect(getButton(page, 'Back to list')).toBeVisible();
}

function onList(page: Page) {
  return expect(getButton(page, 'Back to schema')).toBeVisible();
}

async function openRow(page: Page, id: string) {
  await getRow(page, id).click();
  await onDetail(page);
}

type Way = 'Esc' | 'кнопка «К списку»' | 'звено пути';

async function goBack(page: Page, way: Way) {
  if (way === 'Esc') {
    await page.keyboard.press('Escape');
  } else if (way === 'звено пути') {
    await trail(page)
      .getByRole('button', { name: /Web App/ })
      .click();
  } else {
    await getButton(page, 'Back to list').click();
  }

  await onList(page);
}

for (const browser of BROWSERS) {
  for (const [total, list, which, deep, way] of [
    [40, 'до середины', 'в середине экрана', false, 'Esc'],
    [40, 'до середины', 'в середине экрана', true, 'кнопка «К списку»'],
    [40, 'до середины', 'в середине экрана', true, 'звено пути'],
    [40, 'до конца', 'последняя', false, 'Esc'],
    [40, 'не листали', 'первая', true, 'Esc'],
    [5, 'прокрутки нет', 'третья', false, 'Esc'],
  ] as const) {
    test(`S-1 ${browser}: ${total}, список ${list}, строка ${which}, деталь ${deep ? 'до конца' : 'не листали'}, ${way}`, async ({
      page,
    }) => {
      await openList(page, total, browser);

      const scrollList = () => {
        if (list === 'до середины') {
          return toMiddle(page);
        }

        if (list === 'до конца') {
          return toEnd(page);
        }

        return look(page);
      };

      const before = await scrollList();

      if (list === 'прокрутки нет') {
        expect(before.scrollable).toBe(0);
      }

      const id = {
        'в середине экрана': () => middle(before).id,
        последняя: () => before.rows.at(-1)!.key,
        первая: () => before.rows[0]!.key,
        третья: () => before.rows[2]!.key,
      }[which]();

      expectWhole(before, at(before, id));
      await openRow(page, id);

      if (deep) {
        expect((await toEnd(page)).scroll).toBeGreaterThan(300);
      }

      await goBack(page, way);
      expectKept(before, await look(page), id);
    });
  }

  test(`S-2 ${browser}: второй заход возвращает на своё место, сдвиг не копится`, async ({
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

    for (const time of ['второй заход', 'третий заход']) {
      await test.step(time, async () => {
        await openRow(page, secondId);
        await goBack(page, 'Esc');
        expectKept(before, await look(page), secondId);
      });
    }
  });
}

for (const times of [1, 15]) {
  test(`S-3 «›» ${times}: список сдвинут не больше нужного`, async ({ page }) => {
    await openList(page);
    const before = await toMiddle(page);
    const { id } = middle(before);

    await openRow(page, id);

    for (let i = 0; i < times; i++) {
      await getButton(page, 'Next contract').click();
    }

    await goBack(page, 'кнопка «К списку»');
    const after = await look(page);

    expect(after.focus.key).toBe(`c${two(Number(id.slice(1)) + times)}`);
    expectWhole(after, after.focus);

    if (times === 1) {
      near(at(after, id).top, at(before, id).top, `место ${id}`);
    } else {
      near(after.focus.bottom, after.to, 'низ строки с фокусом');
    }
  });
}

for (const action of ['Delete contract', 'Duplicate', 'Add contract'] as const) {
  test(`S-4 список изменился, пока была открыта деталь: ${action}`, async ({ page }) => {
    await openList(page);
    const before = await toMiddle(page);
    const { id, above } = middle(before);

    if (action !== 'Add contract') {
      await openRow(page, id);
    }

    await getButton(page, action).click();

    if (action !== 'Delete contract') {
      await onDetail(page);
      await goBack(page, 'кнопка «К списку»');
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
      near(at(after, above).top, at(before, above).top, `место ${above}`);
    }
  });
}

/** Связь с контрактами `list`; номера в `noId` остаются без id: ключ такой строки - её место в списке. */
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

/** Названия строк по порядку: строку узнают по ним, id тут повторяются или их нет. */
function names(page: Page) {
  return byTestId(page, 'contract-row').evaluateAll((elements) =>
    elements.map((element) => element.querySelector('[title]')!.getAttribute('title')!),
  );
}

/** Пролистать так, чтобы строка номер `i` встала на `top`. */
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

  throw new Error('строка не встала на место');
}

async function openAt(page: Page, i: number) {
  await byTestId(page, 'contract-row').nth(i).locator('[data-row-key]').click();
  await onDetail(page);
}

/** Строка `name` стоит на `top`, строка с фокусом - `focus`, она видна целиком. */
async function expectAfterDelete(page: Page, name: string, top: number, focus: string) {
  await onList(page);
  const after = await look(page);
  const now = await names(page);

  near(after.rows[now.indexOf(name)]!.top, top, `место ${name}`);
  const focused = after.rows.findIndex((row) => row.top === after.focus.top);

  expect(now[focused]).toBe(focus);
  expectWhole(after, after.focus);
}

test('S-4 «Удалить контракт», тот же id у строки на 17 ниже: соседи на месте', async ({ page }) => {
  const list = many(40).map((contract, i) => (i === 35 ? { ...contract, id: 'c18' } : contract));

  await openRows(page, [], list);
  const before = await putAt(page, 18, () => 400);

  await openAt(page, 18);
  await getButton(page, 'Delete contract').click();
  await expectAfterDelete(page, 'keep 17', before.rows[17]!.top, 'drop 19');
});

test('S-4 «Удалить контракт», ниже удалённой строки без id: следующая на месте', async ({
  page,
}) => {
  await openRows(page, [17, 18, 19, 20, 21, 22, 23, 24]);
  const before = await putAt(page, 16, (seen) => seen.from + 3);

  expect(whole(before)[0]).toEqual(before.rows[16]);
  await openAt(page, 16);
  await getButton(page, 'Delete contract').click();
  await expectAfterDelete(page, 'keep 17', before.rows[17]!.top, 'keep 17');
});

for (const back of [1, 2]) {
  test(`S-4 в детали ушли на ${back} назад, продублировали и удалили копию`, async ({ page }) => {
    await openRows(page, []);
    const before = await putAt(page, 7, () => 400);

    expect(before.scroll).toBeGreaterThan(200);
    await openAt(page, 7);

    for (let i = 0; i < back; i++) {
      await getButton(page, 'Previous contract').click();
    }

    await getButton(page, 'Duplicate').click();
    await expect(trail(page)).toBeVisible();
    await getButton(page, 'Delete contract').click();
    await onList(page);
    expect(await names(page)).toEqual(
      many(40).map((contract) => (contract as { title?: string }).title),
    );
    // фокус на строке, вставшей на место копии: копия стояла сразу под исходной
    const focus = back === 1 ? 'drop 07' : 'keep 06';

    await expectAfterDelete(page, 'drop 07', before.rows[7]!.top, focus);
  });
}

test(`S-4 удаление в списке отменено в детали другой строки, её удалили`, async ({ page }) => {
  await openRows(page, []);
  await putAt(page, 5, () => 400);
  await byTestId(page, 'contract-row').nth(5).hover();
  await byTestId(page, 'contract-row')
    .nth(5)
    .getByRole('button', { name: 'Delete contract' })
    .click();
  await expect(byTestId(page, 'contract-row')).toHaveCount(39);
  // без строки 05 номер каждой следующей на один меньше
  const before = await putAt(page, 17, () => 400);
  const first = before.rows.findIndex((row) => row.top >= before.from);
  const name = (await names(page))[first]!;

  expect(first).toBeGreaterThanOrEqual(10);
  expect(first).toBeLessThan(17);
  await openAt(page, 17);
  await page.locator('[data-testid=btn-undo]:visible').click();
  await getButton(page, 'Delete contract').click();
  await onList(page);
  const now = await names(page);

  expect(now).toHaveLength(39);
  expect(now[5]).toBe('keep 05');
  expect(now).not.toContain('keep 18');
  await expectAfterDelete(page, name, before.rows[first]!.top, 'drop 19');
});

test('S-5 место цепочки не переносится на связь: «Открыть на связи», «К списку»', async ({
  page,
}) => {
  const upTo = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
  const message = (side: string) => (i: number) => ({
    id: `${side}${two(i)}`,
    form: 'async',
    name: `Msg${two(i)}`,
    channel: `ch${i}`,
    direction: i < 33 ? 'forward' : 'backward',
  });
  // Сообщения 33…39 идут обратно: в цепочке они последние, и ключ их строк тот же, что на второй связи, а там эта
  // группа первая. 33 на своей связи третье; его место в цепочке выше: перенесённое, оно сдвинуло бы список.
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
  await getButton(page, 'Open on connection Orders Queue — Billing').click();
  await expect(trail(page)).toContainText('Orders Queue → Billing');
  await getButton(page, 'Back to list').click();
  await onList(page);
  const after = await look(page);

  expect(after.rows[2]!.key).toBe('s33');
  expect(after.focus.key).toBe('s33');
  expect(at(after, 's33').top).toBeGreaterThan(at(before, 's33').top);
  expect(after.scroll).toBe(0);
});

test('S-5 выход на лист и вход в контракты той же связи: список с начала', async ({ page }) => {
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

/** Пролистать так, чтобы верх строки встал на `want(строка)`. */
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

  throw new Error('строка не встала на место');
}

/** Щелчок по видимой части строки: щелчок по элементу сам прокрутил бы список. */
async function clickSeen(page: Page, seen: Seen, box: Box) {
  const top = Math.max(box.top, seen.from);
  const bottom = Math.min(box.bottom, seen.to);

  await page.mouse.click(640, seen.origin + (top + bottom) / 2);
}

for (const [name, want, shrink] of [
  [
    'верхняя половина под строкой действий',
    (seen: Seen, height: number) => seen.from - height / 2,
    null,
  ],
  ['нижняя половина за нижним краем', (seen: Seen, height: number) => seen.to - height / 2, null],
  [
    'окно ниже, край проходит по строке',
    (seen: Seen, height: number) => seen.to - height - 4,
    'по строке',
  ],
  [
    'окно ниже, прежнее место за краем',
    (seen: Seen, height: number) => seen.to - height - 4,
    'за краем',
  ],
] as const) {
  test(`S-10 ${name}`, async ({ page }) => {
    await openList(page);
    const { id, before, box } = await putRow(page, want);

    await clickSeen(page, before, box);
    await onDetail(page);

    if (shrink !== null) {
      const edge = shrink === 'по строке' ? (box.top + box.bottom) / 2 : box.top - 40;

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

    if (shrink === 'за краем') {
      expectWhole(after, after.focus);
      near(after.focus.bottom, after.to, 'низ строки');
    } else {
      near(at(after, id).top, box.top, `место ${id}`);
    }
  });
}

test('S-4 удалили строку, обрезанную нижним краем: вставшая на её место видна целиком', async ({
  page,
}) => {
  await openList(page);
  const { id, before, box } = await putRow(page, (seen, height) => seen.to - height / 2);

  await clickSeen(page, before, box);
  await onDetail(page);
  await getButton(page, 'Delete contract').click();
  await onList(page);
  const after = await look(page);

  expect(after.focus.key).toBe(
    before.rows[before.rows.findIndex((row) => row.key === id) + 1]!.key,
  );
  expectWhole(after, after.focus);
  near(after.focus.bottom, after.to, 'низ строки с фокусом');
});

// Охранный: место считается от первой оставшейся строки, видимой целиком (G-9), а это и есть следующая.
test('S-4 удалили строку, обрезанную верхним краем: следующая видна целиком и на прежнем месте', async ({
  page,
}) => {
  await openList(page);
  const { id, before, box } = await putRow(page, (seen, height) => seen.from - height / 2);
  const next = before.rows[before.rows.findIndex((row) => row.key === id) + 1]!;

  expectWhole(before, next);
  await clickSeen(page, before, box);
  await onDetail(page);
  await getButton(page, 'Delete contract').click();
  await onList(page);
  const after = await look(page);

  expectWhole(after, after.focus);
  expectKept(before, after, next.key);
});

for (const [press, step] of [
  ['Next contract', 1],
  ['Previous contract', -1],
] as const) {
  test(`S-3 соседняя строка обрезана краем: ${press}, она видна целиком`, async ({ page }) => {
    await openList(page);
    const { id } = middle(await toMiddle(page));
    const i = Number(id.slice(1));
    // открываемая строка целиком на экране, видна ровно половина соседней
    const before = await putAt(page, i + step, (seen) => {
      const height = seen.rows[i + step]!.bottom - seen.rows[i + step]!.top;

      return (step === 1 ? seen.to : seen.from) - height / 2;
    });

    expectWhole(before, before.rows[i]!);
    await openRow(page, id);
    await getButton(page, press).click();
    await goBack(page, 'кнопка «К списку»');
    const after = await look(page);

    expect(after.focus.key).toBe(`c${two(i + step)}`);
    expectWhole(after, after.focus);

    if (step === 1) {
      near(after.focus.bottom, after.to, 'низ строки с фокусом');
    } else {
      near(after.focus.top, after.from, 'верх строки с фокусом');
    }
  });
}

test('S-11 открытую строку скрыл фильтр: поле фильтра видно целиком, сдвиг наименьший', async ({
  page,
}) => {
  await openList(page);
  const filter = page.getByRole('searchbox', { name: 'Filter' });

  await filter.fill('keep');
  await expect(byTestId(page, 'contract-row')).toHaveCount(30);
  const { id } = middle(await toMiddle(page));

  await openRow(page, id);
  await getButton(page, 'Edit').click();
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('other');
  await goBack(page, 'кнопка «К списку»');
  await expect(byTestId(page, 'contract-row')).toHaveCount(29);
  await expect(filter).toBeFocused();
  await expect(filter).toHaveValue('keep');
  const after = await look(page);

  expectWhole(after, after.focus);
  near(after.focus.top, after.from, 'верх поля фильтра');
});

test('S-11 новый контракт отменён в детали: первая строка, список с начала', async ({ page }) => {
  await openList(page);
  await toMiddle(page);
  await getButton(page, 'Add contract').click();
  await onDetail(page);
  await getButton(page, 'Undo').click();
  await onList(page);
  await expect(page.getByRole('status').filter({ hasText: 'Contract deleted' })).toHaveCount(1);
  const after = await look(page);

  expect(after.rows).toHaveLength(40);
  expect(after.focus.key).toBe('c00');
  expect(after.scroll).toBe(0);
});

// Удержание места не спорит с человеком: он взялся за список сразу после возврата, на следующем же кадре.
for (const [name, type, init] of [
  ['колесо', 'wheel', { deltaY: 300 }],
  ['клавиша', 'keydown', { key: 'PageDown', code: 'PageDown' }],
  ['полоса прокрутки', 'pointerdown', {}],
] as const) {
  test(`прокрутка человека сразу после возврата остаётся: ${name}`, async ({ page }) => {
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
    near(at(after, id).top, at(before, id).top - 300, `место ${id}`);
  });
}
