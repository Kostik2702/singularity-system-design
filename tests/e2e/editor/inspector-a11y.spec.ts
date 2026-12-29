// SSD-364 (проверка SSD-353, UX-13): кольцо фокуса узла, пустые «Связи узла», ID не виден,
// разбивка выделения, затемнение под диалогом, контраст новых состояний в двух темах.
// Критерии: docs/ux-review/2026-12-12-ux-epic.md, «### UX-13», п. 1–5, 7, 9.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { chooseTheme, closeSettings, expectTheme, openSettings } from '@tests/e2e/projects/support';
import { blank, connect, dropNode, edges, nodes, openEmptySheet, tid } from './support';

test.use({ locale: 'ru-RU' });

const inspector = (page: Page) => tid(page, 'inspector');
const count = (page: Page) => tid(page, 'inspector-count');
const NO_EDGES = 'У узла нет связей. Протяните линию от его точки соединения.';

/** Цвет токена акцента, вычисленный браузером (rgb), — эталон цвета кольца берётся из токена, не из узла. */
const accentRgb = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const probe = document.createElement('span');

    probe.style.color = 'var(--color-accent)';
    document.body.append(probe);
    const rgb = getComputedStyle(probe).color;

    probe.remove();

    return rgb;
  });

/** Вычисленный стиль кольца и выделения у `canvas-node` внутри обёртки. */
const ringOf = (node: Locator) =>
  node.evaluate((el) => {
    const s = getComputedStyle(el);

    return {
      style: s.outlineStyle,
      width: s.outlineWidth,
      color: s.outlineColor,
      shadow: s.boxShadow,
      wrapperFocusVisible: el.closest('.react-flow__node')?.matches(':focus-visible') ?? false,
    };
  });

/** Клавиатурой: фокус на палитре, затем Tab, пока фокус не встанет на обёртку узла. */
async function tabToNode(page: Page): Promise<string> {
  await page.locator('[data-testid=palette-item]').first().focus();

  for (let i = 0; i < 60; i += 1) {
    await page.keyboard.press('Tab');
    const id = await page.evaluate(() => {
      const el = document.activeElement;

      return el?.classList.contains('react-flow__node') ? el.getAttribute('data-id') : null;
    });

    if (id) {
      return id;
    }
  }

  throw new Error('Tab от палитры не дошёл до узла за 60 нажатий');
}

const nodeById = (page: Page, id: string) =>
  page.locator(`.react-flow__node[data-id="${id}"] [data-testid=canvas-node]`);

test.describe('UX-13 п.1–2: кольцо фокуса узла', () => {
  test('F1: Tab от палитры к узлу — кольцо 2px цвета токена акцента; клик мышью кольца не даёт', async ({
    page,
  }) => {
    await openEmptySheet(page, 'Focus');
    await dropNode(page, 'service', 400, 300);
    await blank(page);
    const accent = await accentRgb(page);

    const id = await tabToNode(page);
    const ring = await ringOf(nodeById(page, id));

    expect(ring.wrapperFocusVisible).toBe(true);
    expect(ring.style).not.toBe('none');
    expect(ring.width).toBe('2px');
    expect(ring.color).toBe(accent);

    await blank(page);
    await nodeById(page, id).click();
    await expect(nodeById(page, id)).toHaveAttribute('data-selected', 'true');
    const mouse = await ringOf(nodeById(page, id));

    // контроль: фокус действительно на обёртке, но не «видимый»
    expect(mouse.wrapperFocusVisible).toBe(false);
    expect(mouse.style === 'none' || mouse.width === '0px').toBe(true);
  });

  test('F2: выделенный клавиатурой узел с фокусом показывает и кольцо, и выделение', async ({
    page,
  }) => {
    await openEmptySheet(page, 'Focus');
    await dropNode(page, 'service', 400, 300);
    await blank(page);
    const accent = await accentRgb(page);

    const id = await tabToNode(page);
    const before = await ringOf(nodeById(page, id));

    await page.keyboard.press('Enter');
    await expect(nodeById(page, id)).toHaveAttribute('data-selected', 'true');
    const both = await ringOf(nodeById(page, id));

    expect(both.wrapperFocusVisible).toBe(true);
    expect(both.style).not.toBe('none');
    expect(both.color).toBe(accent);
    // выделение — box-shadow цвета акцента, которого не было до выделения
    expect(both.shadow).toContain(accent);
    expect(before.shadow).not.toContain(accent);
  });
});

test.describe('UX-13 п.3–4: панель узла и связи', () => {
  test('E1: узел без связей — пояснение; с одной связью — строка связи и без пояснения', async ({
    page,
  }) => {
    await openEmptySheet(page, 'Edges');
    await dropNode(page, 'service', 300, 300);
    const a = nodes(page).nth(0);

    await a.click();
    await expect(inspector(page)).toHaveAttribute('data-mode', 'node');
    await expect(inspector(page).getByText(NO_EDGES, { exact: true })).toBeVisible();
    await expect(tid(page, 'inspector-edge-row')).toHaveCount(0);

    await dropNode(page, 'database', 650, 300);
    await connect(page, a, 'right', nodes(page).nth(1), 'left');
    await expect(edges(page)).toHaveCount(1);
    await blank(page);
    await nodes(page).first().click();
    await expect(tid(page, 'inspector-edge-row')).toHaveCount(1);
    await expect(inspector(page).getByText(NO_EDGES, { exact: true })).toHaveCount(0);
  });

  test('I1: в панелях узла и связи нет видимого «ID:», заголовок несёт id в title', async ({
    page,
  }) => {
    await openEmptySheet(page, 'Ids');
    await dropNode(page, 'service', 300, 300);
    await dropNode(page, 'database', 650, 300);
    const [a, b] = [nodes(page).nth(0), nodes(page).nth(1)];

    await connect(page, a, 'right', b, 'left');
    await expect(edges(page)).toHaveCount(1);
    await blank(page);

    const nodeId = await page.locator('.react-flow__node').first().getAttribute('data-id');

    await nodes(page).first().click();
    await expect(inspector(page)).toHaveAttribute('data-mode', 'node');
    const heading = inspector(page).getByRole('heading', { level: 2 });

    await expect(heading).toHaveAttribute('title', nodeId!);
    await expect(page.getByText(/^ID:/)).toHaveCount(0);

    await tid(page, 'inspector-edge-row').first().click();
    await expect(inspector(page)).toHaveAttribute('data-mode', 'edge');
    const edgeId = await page.locator('.react-flow__edge').first().getAttribute('data-id');

    await expect(heading).toHaveAttribute('title', edgeId!);
    await expect(page.getByText(/^ID:/)).toHaveCount(0);

    // контроль запроса: тот же getByText находит подставленный образец
    await inspector(page).evaluate((el) => {
      const s = document.createElement('span');

      s.textContent = 'ID: e_control';
      el.append(s);
    });
    await expect(page.getByText(/^ID:/)).toHaveCount(1);
  });
});

test.describe('UX-13 п.5: разбивка множественного выделения (Cmd/Ctrl+клик)', () => {
  test('S1: 3 узла и 2 связи; 2 узла; 1 узел и 1 связь; 2 связи', async ({ page }) => {
    await openEmptySheet(page, 'Multi');
    await dropNode(page, 'service', 200, 300);
    await dropNode(page, 'database', 500, 300);
    await dropNode(page, 'cache', 800, 300);
    const [a, b, c] = [0, 1, 2].map((i) => nodes(page).nth(i)) as [Locator, Locator, Locator];

    await connect(page, a, 'right', b, 'left');
    await expect(edges(page)).toHaveCount(1);
    await connect(page, b, 'right', c, 'left');
    await expect(edges(page)).toHaveCount(2);
    await blank(page);
    const [n1, n2, n3] = await nodes(page).all();
    const [e1, e2] = await edges(page).all();
    const add = (el: Locator) => el.click({ modifiers: ['ControlOrMeta'] });
    // связь — тонкая линия: клик в середину её пути (по геометрии SVG), а не в центр рамки группы
    const onEdge = async (el: Locator, withMod: boolean) => {
      const p = await el.evaluate((g) => {
        const path = g.querySelector('path')!;
        const pt = path.getPointAtLength(path.getTotalLength() / 2);
        const m = path.getScreenCTM()!;

        return { x: pt.x * m.a + pt.y * m.c + m.e, y: pt.x * m.b + pt.y * m.d + m.f };
      });

      if (withMod) {
        await page.keyboard.down('ControlOrMeta');
      }

      await page.mouse.click(p.x, p.y);

      if (withMod) {
        await page.keyboard.up('ControlOrMeta');
      }
    };

    await n1!.click();
    await add(n2!);
    await add(n3!);
    await onEdge(e1!, true);
    await onEdge(e2!, true);
    await expect(inspector(page)).toHaveAttribute('data-mode', 'multiple');
    await expect(count(page)).toHaveText('Выбрано: 3 узла, 2 связи');

    await blank(page);
    await n1!.click();
    await add(n2!);
    await expect(count(page)).toHaveText('Выбрано: 2 узла');

    await blank(page);
    await n1!.click();
    await onEdge(e2!, true);
    await expect(count(page)).toHaveText('Выбрано: 1 узел, 1 связь');

    await blank(page);
    await onEdge(e1!, false);
    await onEdge(e2!, true);
    await expect(count(page)).toHaveText('Выбрано: 2 связи');
  });
});

/** Средняя яркость (Rec. 709 по значениям sRGB, 0–255) пикселей снимка вне прямоугольника `box`. */
async function meanLuma(
  page: Page,
  png: Buffer,
  box: { x: number; y: number; width: number; height: number },
): Promise<number> {
  return page.evaluate(
    async ({ b64, box }) => {
      const img = new Image();

      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = document.createElement('canvas');

      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;

      ctx.drawImage(img, 0, 0);
      const k = img.width / window.innerWidth;
      const { data } = ctx.getImageData(0, 0, img.width, img.height);
      let sum = 0;
      let n = 0;

      for (let y = 0; y < img.height; y += 1) {
        for (let x = 0; x < img.width; x += 1) {
          const inside =
            x >= box.x * k &&
            x < (box.x + box.width) * k &&
            y >= box.y * k &&
            y < (box.y + box.height) * k;

          if (inside) {
            continue;
          }

          const i = (y * img.width + x) * 4;

          sum += 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
          n += 1;
        }
      }

      return sum / n;
    },
    { b64: png.toString('base64'), box },
  );
}

/** Падение средней яркости вне окна настроек: 1 - (с окном / без окна). */
async function scrimDrop(page: Page, theme: 'light' | 'dark'): Promise<number> {
  await openEmptySheet(page, 'Scrim');
  await dropNode(page, 'service', 300, 300);
  await blank(page);
  await openSettings(page, 'ru');
  await chooseTheme(page, 'ru', theme);
  await expectTheme(page, theme);
  const dialog = tid(page, 'settings-dialog');
  const box = (await dialog.boundingBox())!;
  // подложка без анимации: ждём, пока её цвет устоится (два одинаковых снимка подряд)
  let shot = await page.screenshot({ animations: 'disabled' });

  await expect
    .poll(async () => {
      const next = await page.screenshot({ animations: 'disabled' });
      const same = next.equals(shot);

      shot = next;

      return same;
    })
    .toBe(true);
  const withDialog = await meanLuma(page, shot, box);

  await closeSettings(page);
  await expect(page.locator('[data-state=open].fixed.inset-0')).toHaveCount(0);
  const without = await meanLuma(page, await page.screenshot({ animations: 'disabled' }), box);

  test.info().annotations.push({
    type: 'luma',
    description: `${theme}: без окна ${without.toFixed(2)}, с окном ${withDialog.toFixed(2)}, падение ${((1 - withDialog / without) * 100).toFixed(2)}%`,
  });

  return 1 - withDialog / without;
}

test.describe('UX-13 п.7: затемнение под диалогом', () => {
  test('D1: светлая тема — яркость вне окна настроек падает не меньше чем на 15 %', async ({
    page,
  }) => {
    const drop = await scrimDrop(page, 'light');

    expect(drop, `падение яркости ${drop}`).toBeGreaterThanOrEqual(0.15);
  });

  // База (3c97221, bg-canvas/70) в тёмной теме дала падение 0.1164 (замер SSD-364 тем же кодом);
  // «не хуже прежнего» — затемнение не слабее базового.
  const DARK_BASE_DROP = 0.1164;

  test('D2: тёмная тема — затемнение не слабее базы', async ({ page }) => {
    const drop = await scrimDrop(page, 'dark');

    expect(drop).toBeGreaterThan(0);
    expect(drop, `падение яркости ${drop}`).toBeGreaterThanOrEqual(DARK_BASE_DROP);
  });
});

test.describe('UX-13 п.9: контраст новых состояний в двух темах', () => {
  for (const theme of ['dark', 'light'] as const) {
    test(`A1: панель узла без связей, тема ${theme}: нет нарушений color-contrast`, async ({
      page,
    }) => {
      await openEmptySheet(page, 'Contrast');
      await openSettings(page, 'ru');
      await chooseTheme(page, 'ru', theme);
      await expectTheme(page, theme);
      await closeSettings(page);
      const a = await dropNode(page, 'service', 300, 300);

      await a.click();
      await expect(inspector(page).getByText(NO_EDGES, { exact: true })).toBeVisible();
      const result = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();

      expect(result.violations.map((v) => v.nodes.map((n) => n.target))).toEqual([]);
      // контроль: правило видело само пояснение (оно среди проверенных узлов)
      const checked = [...result.passes, ...result.incomplete]
        .filter((r) => r.id === 'color-contrast')
        .flatMap((r) => r.nodes.map((n) => n.html));

      expect(
        checked.some((html) => html.includes('inspector-no-edges') || html.includes(NO_EDGES)),
      ).toBe(true);
    });
  }
});
