// SSD-816, высота описания поля: S-3…S-6, сверка невидимой копии с полем, фокус и состояния. Высота сверяется со второй
// меркой (support/ssd816.ts, fitOf), а не с копией, на которой её держит код.
import { expect, test, type Page } from '@playwright/test';
import { box, editor } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import { setTheme } from './support/world';
import { bodyOf, descriptionAt, expectFits, fieldRow, fitOf, openEdit } from './support/ssd816';

test.use({ locale: 'en-US' });

function lines(count: number) {
  return Array.from({ length: count }, (_, i) => `line ${i + 1}`).join('\n');
}

const LONG = 'several words of text '.repeat(19).slice(0, 400).trimEnd().padEnd(400, 'x');
const URL200 = `https://example.com/${'a'.repeat(180)}`;
const WIDE = { width: 1280, height: 800 };

function noFieldSizing(page: Page) {
  return page.addStyleTag({ content: 'textarea { field-sizing: fixed !important }' });
}

function columns(page: Page) {
  return editor(page)
    .locator('[data-block="body"] th')
    .evaluateAll((headCells) =>
      headCells.map((headCell) => Math.round(headCell.getBoundingClientRect().width * 10) / 10),
    );
}

function regionOverflow(page: Page) {
  return editor(page)
    .locator('[data-block="body"] [role=region]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
}

for (const [name, text, tall] of [
  ['пусто', '', 32],
  ['одна строка', 'one line', 32],
  ['три строки', lines(3), null],
  ['двенадцать строк', lines(12), null],
  ['400 знаков с пробелами', LONG, null],
  ['адрес в 200 знаков', URL200, null],
  ['one и пустая строка', 'one\n', null],
] as const) {
  test(`S-3 ${name}: видно целиком, колонки прежние`, async ({ page }) => {
    await openEdit(page, bodyOf([text, 'x']), WIDE);
    const field = descriptionAt(page, 0);

    await expect(field).toHaveValue(text);
    const fit = await expectFits(field, name);

    if (tall !== null) {
      expect(fit.height).toBe(tall);
    } else {
      expect(fit.height).toBeGreaterThan(32 + 10);
    }

    const wide = await columns(page);

    expect(await regionOverflow(page)).toBe(0);

    if (name === 'три строки') {
      // на две строки текста больше: высота строки из вычисленного стиля поля
      const line = await field.evaluate((element) =>
        parseFloat(getComputedStyle(element).lineHeight),
      );

      expect(fit.height - 32).toBeCloseTo(2 * line, 0);
    }

    if (name === 'одна строка') {
      const tops = await fieldRow(page, 0).evaluate((row) =>
        Array.from(row.querySelectorAll('input,textarea'), (element) => {
          const [rect, style] = [element.getBoundingClientRect(), getComputedStyle(element)];
          const line = parseFloat(style.lineHeight);

          // первая строка: у однострочного поля текст по центру, у многострочного - от верхнего отступа
          return element.tagName === 'INPUT'
            ? rect.top + rect.height / 2
            : rect.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop) + line / 2;
        }),
      );

      expect(tops).toHaveLength(2);
      expect(Math.abs(tops[0]! - tops[1]!)).toBeLessThanOrEqual(1);
    }

    await field.fill('x');
    expect((await fitOf(field)).height).toBe(32);
    expect(await columns(page)).toEqual(wide);
  });
}

// Минимум описания - число из кода (`min-w-41`, ui/components/textarea), а не ширина однострочного поля в браузере: та
// зависит от машины (Chromium на Mac - 164 px, на Linux - 184). Подставленное однострочное поле - мерка колонок: таблица
// не добавляет описанию сдвига сверх разницы самих полей.
// Допуск роста прочих колонок включает freed: поле описания уже однострочного отдаёт освободившееся место соседним, но
// не больше разницы их минимумов - иначе описание, сжатое разросшейся соседней колонкой, само оправдывало бы её рост.
const MIN_DESCRIPTION = 164;
// Допуск прочих колонок: их доли зависят от ширины подставленного поля и шрифта машины.
const NEAR = 8;

for (const width of [800, 700, 640]) {
  test(`S-3 узкое окно ${width}: описание не уже своего минимума, колонки те же`, async ({
    page,
  }) => {
    await openEdit(page, bodyOf(['x', 'y']), WIDE);
    await page.setViewportSize({ width, height: 800 });
    const block = editor(page).locator('[data-block="body"]');
    const field = descriptionAt(page, 0);
    const own = await field.evaluate((element) => element.getBoundingClientRect().width);
    const column = await field.evaluate((element) => element.closest('td')!.cellIndex);
    const now = await columns(page);
    // каждая ячейка описания получает копию поля имени своей строки (подпись и ввод), шрифт - обычный, как у описания
    const single = await block.locator('tbody tr').evaluateAll((rows) =>
      rows
        .map((row) => {
          const copy = row.querySelector('input')!.parentElement!.cloneNode(true) as HTMLElement;
          const input = copy.querySelector('input')!;

          input.classList.remove('font-mono');
          row.querySelector('textarea')!.closest('td')!.replaceChildren(copy);

          return input;
        })
        .map((input) => input.getBoundingClientRect().width),
    );

    await expect(block.locator('textarea'), 'контроль: описания подменены').toHaveCount(0);
    expect(single).toHaveLength(2);
    const before = await columns(page);
    // собственная ширина однострочного поля на этой машине: копия вне таблицы, где её ничто не растягивает
    const natural = await block
      .locator(`tbody tr:first-child td:nth-child(${column + 1}) input`)
      .evaluate((element) => {
        const loose = element.cloneNode() as HTMLInputElement;

        loose.style.width = 'auto';
        document.body.append(loose);
        const { width } = loose.getBoundingClientRect();

        loose.remove();

        return width;
      });
    const seen = `колонки есть ${now.join(' ')} / с однострочным ${before.join(' ')}, поле ${own} / ${single[0]}, своя ${natural}`;

    expect(own, `ширина описания: ${seen}`).toBeGreaterThanOrEqual(MIN_DESCRIPTION - 1);
    expect(now).toHaveLength(5);
    expect(before).toHaveLength(5);
    const freed = Math.max(0, Math.min(single[0]! - own, natural - MIN_DESCRIPTION));
    let gained = 0;

    now.forEach((widthNow, i) => {
      const gain = widthNow - before[i]!;

      if (i === column) {
        expect(
          Math.abs(-gain - (single[0]! - own)),
          `колонка описания: ${seen}`,
        ).toBeLessThanOrEqual(1);
      } else {
        expect(gain, `колонка ${i} уже: ${seen}`).toBeGreaterThanOrEqual(-NEAR);
        expect(gain, `колонка ${i} шире: ${seen}`).toBeLessThanOrEqual(NEAR + freed);
        gained += Math.max(0, gain);
      }
    });
    expect(gained, `прибавка прочих колонок: ${seen}`).toBeLessThanOrEqual(freed + NEAR);
  });
}

test('S-4 без field-sizing: одна, три и двенадцать строк, дописали и стёрли строку', async ({
  page,
}) => {
  await openEdit(page, bodyOf(['one line', lines(3), lines(12)]), WIDE);
  await noFieldSizing(page);
  const heights: number[] = [];

  for (const i of [0, 1, 2]) {
    heights.push((await expectFits(descriptionAt(page, i), `поле ${i}`)).height);
  }

  expect(heights[0]).toBe(32);
  expect(heights[2]).toBeGreaterThan(heights[1]!);
  const middle = descriptionAt(page, 1);

  await middle.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const grown = await expectFits(middle, 'пустая новая строка');

  expect(grown.height).toBeGreaterThan(heights[1]! + 10);
  await page.keyboard.type('more');
  expect((await expectFits(middle, 'дописали')).height).toBe(grown.height);

  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Backspace');
  }

  expect((await expectFits(middle, 'стёрли')).height).toBe(heights[1]);
});

test.describe('S-5 текст сменился не набором', () => {
  test('отмена вернула одну строку, возврат - три', async ({ page }) => {
    await openEdit(page, bodyOf(['one']), WIDE);
    const field = descriptionAt(page, 0);

    await field.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('two');
    await page.keyboard.press('Enter');
    await page.keyboard.type('three');
    const tall = (await expectFits(field, 'три строки')).height;

    while ((await field.inputValue()) !== 'one') {
      await byTestId(page, 'btn-undo').click();
    }

    expect((await expectFits(field, 'после отмены')).height).toBe(32);

    while (await byTestId(page, 'btn-redo').isEnabled()) {
      await byTestId(page, 'btn-redo').click();
    }

    await expect(field).toHaveValue('one\ntwo\nthree');
    expect((await expectFits(field, 'после возврата')).height).toBe(tall);
  });

  test('окно сузили вдвое и вернули', async ({ page }) => {
    await openEdit(page, bodyOf([LONG, 'x']), { width: 1440, height: 800 });
    const field = descriptionAt(page, 0);
    const wide = (await expectFits(field, '1440')).height;

    await page.setViewportSize({ width: 720, height: 800 });
    expect((await expectFits(field, '720')).height).toBeGreaterThan(wide + 10);
    await page.setViewportSize({ width: 1440, height: 800 });
    expect((await expectFits(field, 'снова 1440')).height).toBe(wide);
  });

  test('поле в три строки переставили вниз', async ({ page }) => {
    await openEdit(page, bodyOf([lines(3), 'x']), WIDE);
    await fieldRow(page, 0).getByRole('button', { name: 'Move down' }).click();
    await expect(descriptionAt(page, 0)).toHaveValue('x');
    expect((await expectFits(descriptionAt(page, 0), 'первое')).height).toBe(32);
    expect((await expectFits(descriptionAt(page, 1), 'второе')).height).toBeGreaterThan(50);
  });

  test('поле в три строки удалили, на его месте одна строка', async ({ page }) => {
    await openEdit(page, bodyOf([lines(3), 'x']), WIDE);
    await page.getByRole('button', { name: 'Delete field f1' }).click();
    await expect(descriptionAt(page, 0)).toHaveValue('x');
    expect((await expectFits(descriptionAt(page, 0), 'первое')).height).toBe(32);
  });
});

test('S-6 набор в последнем из 50 полей не дёргает экран', async ({ page }) => {
  await openEdit(page, bodyOf(Array.from({ length: 50 }, () => 'text')), WIDE);
  const field = descriptionAt(page, 49);

  await field.click();
  await page.keyboard.press('End');
  // вид прокручен до конца и устоялся: вход в правку и щелчок сами двигают его ещё сотни мс
  let still = 0;

  await expect
    .poll(
      async () => {
        const moved = await editor(page).evaluate((fieldElement) => {
          let element = fieldElement.parentElement!;

          while (!/auto|scroll/.test(getComputedStyle(element).overflowY)) {
            element = element.parentElement!;
          }

          const was = element.scrollTop;

          element.scrollTop = element.scrollHeight;

          return Math.abs(element.scrollTop - was);
        });

        still = moved < 1 ? still + 1 : 0;

        return still;
      },
      { intervals: [150] },
    )
    .toBeGreaterThan(5);
  const place = () =>
    field.evaluate((fieldElement) => {
      const at = [Math.round(fieldElement.getBoundingClientRect().top)];

      for (let element = fieldElement.parentElement; element; element = element.parentElement) {
        if (element.scrollHeight > element.clientHeight) {
          at.push(Math.round(element.scrollTop));
        }
      }

      return at;
    });
  const before = await place();

  expect(before[1], 'контроль: вид прокручен').toBeGreaterThan(1000);

  for (const key of 'abcdefghij') {
    await page.keyboard.type(key);
    await expect.poll(() => field.inputValue()).toMatch(new RegExp(`${key}$`));
    const now = await place();

    expect(now).toHaveLength(before.length);
    now.forEach((value, i) =>
      expect(Math.abs(value - before[i]!), `${key}: ${now} против ${before}`).toBeLessThanOrEqual(
        1,
      ),
    );
  }

  // отложенная прокрутка (запаздывает на сотни мс): место держится и после набора
  let calm = 0;

  await expect
    .poll(
      async () => {
        const now = await place();

        now.forEach((value, i) =>
          expect(Math.abs(value - before[i]!), `${now}`).toBeLessThanOrEqual(1),
        );

        return ++calm;
      },
      { intervals: [150] },
    )
    .toBeGreaterThan(5);
});

// Тексты, на которых копия (псевдоэлемент) и поле могли бы переноситься по-разному.
const HARD: [string, string][] = [
  ['хвостовые переносы', 'one\n\n\n'],
  ['перенос в начале', '\none'],
  ['табуляции', `a\tb\t\tc\t${'word\t'.repeat(30)}`],
  ['пробелы на краю строки', `${'word '.repeat(30)}${' '.repeat(120)}`],
  ['длинное слово', 'W'.repeat(300)],
  ['кириллица', 'Широкая электрификация южных губерний '.repeat(8)],
  ['слово кириллицей без пробелов', 'Щ'.repeat(150)],
  ['иероглифы', '漢字仮名交じり文'.repeat(20)],
  ['эмодзи и склейки', '👩‍👩‍👧‍👦🇺🇦é́ '.repeat(25)],
  ['неразрывные пробелы', 'слово\u00a0слово\u00a0'.repeat(20)],
  ['мягкие переносы и дефисы', 'пере\u00adнос-слова/путь?a=b&c '.repeat(12)],
  ['нулевая ширина', 'abc\u200bdef\u2060ghi'.repeat(30)],
  ['разделители строк Юникода', 'one\u2028two\u2029three\u0085four'],
  ['одиночный \\r и \\r\\n', 'one\rtwo\r\nthree'],
  ['справа налево', 'שלום עולם '.repeat(30)],
  ['кавычки и косые', "\"\\a \\'attr(x)\\' ".repeat(20)],
];

async function sweep(page: Page, widths: number[], height = 900) {
  await openEdit(page, bodyOf(HARD.map(([, text]) => text)), { width: widths[0]!, height });
  const bad: string[] = [];

  for (const width of widths) {
    await page.setViewportSize({ width, height });

    for (const [i, [name]] of HARD.entries()) {
      const fit = await fitOf(descriptionAt(page, i));

      if (
        fit.hiddenY > 0 ||
        fit.hiddenX > 0 ||
        fit.scrolled !== 0 ||
        Math.abs(fit.height - fit.need) > 1
      ) {
        bad.push(`${width} ${name}: ${JSON.stringify(fit)}`);
      }
    }
  }

  expect(bad).toEqual([]);
}

test('копия и поле переносят трудные тексты одинаково, ширина окна 640-1440', async ({ page }) => {
  test.setTimeout(120_000);
  await sweep(page, [640, 701, 777, 853, 960, 1024, 1111, 1280, 1337, 1440]);
});

for (const [zoom, scale] of [
  ['90', 0.9],
  ['150', 1.5],
] as const) {
  test.describe(`масштаб ${zoom} %`, () => {
    test.use({ deviceScaleFactor: scale });
    test('копия и поле переносят одинаково', async ({ page }) => {
      test.setTimeout(120_000);
      const css = (px: number) => Math.round(px / scale);

      await sweep(page, [css(1024), css(1280), css(1440)], css(900));
    });
  });
}

test('набор по одному знаку через край строки: на каждом нажатии видно всё', async ({ page }) => {
  await openEdit(page, bodyOf(['one']), { width: 1024, height: 800 });
  const field = descriptionAt(page, 0);

  await field.click();
  await page.keyboard.press('End');
  const seen = new Set<number>();

  for (const key of `${' wide words and more words'.repeat(4)} ${'x'.repeat(20)}`) {
    await page.keyboard.type(key);
    seen.add((await expectFits(field, `после «${key}»`)).height);
  }

  expect(seen.size, 'контроль: строка переносилась').toBeGreaterThan(1);
});

for (const theme of ['light', 'dark'] as const) {
  test(`рамка, наведение и фокус как у имени поля, тема ${theme}`, async ({ page }, info) => {
    await openEdit(page, bodyOf([lines(3), 'x']), WIDE);
    await page.getByRole('button', { name: 'Back to list' }).click();
    await page.getByRole('button', { name: 'Back to schema' }).click();
    await setTheme(page, theme);
    await byTestId(page, 'contracts-entry').click();
    await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const field = descriptionAt(page, 0);
    const name = box(fieldRow(page, 0), 'Field');
    const look = (element: typeof field) =>
      element.evaluate((node) => {
        const style = getComputedStyle(node);

        return {
          border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor} ${style.borderTopLeftRadius}`,
          outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} ${style.outlineOffset}`,
          back: style.backgroundColor,
          color: style.color,
          opacity: style.opacity,
          cursor: style.cursor,
        };
      });
    const block = editor(page).locator('[data-block="body"]');
    const shot = (state: string) => block.screenshot({ path: info.outputPath(`${state}.png`) });
    const calm = await look(field);

    expect(calm).toEqual(await look(name));
    await name.hover();
    const hoverName = await look(name);

    await field.hover();
    expect(await look(field)).toEqual(hoverName);
    expect(hoverName.border).not.toBe(calm.border); // контроль: наведение меняет рамку
    await shot('hover');
    await page.mouse.move(2, 2);
    await name.focus();
    const focusName = await look(name);

    await field.focus();
    expect(await look(field)).toEqual(focusName);
    expect(focusName.outline).not.toBe(calm.outline);
    await shot('focus');
    // рамка фокуса (2px и отступ 1px) не обрезана ни одним предком
    const cut = await field.evaluate((fieldElement) => {
      const rect = fieldElement.getBoundingClientRect();

      for (let element = fieldElement.parentElement; element; element = element.parentElement) {
        const style = getComputedStyle(element);

        if (style.overflowX === 'visible' && !/paint|strict|content/.test(style.contain)) {
          continue;
        }

        const bounds = element.getBoundingClientRect();

        if (
          rect.left - 3 < bounds.left ||
          rect.right + 3 > bounds.right ||
          rect.top - 3 < bounds.top
        ) {
          return element.className;
        }
      }

      return null;
    });

    expect(cut).toBeNull();

    for (const element of [field, name]) {
      await element.evaluate((node) => {
        (node as HTMLInputElement).disabled = true;
      });
    }

    expect(await look(field)).toEqual(await look(name));
    await shot('disabled');
  });
}
