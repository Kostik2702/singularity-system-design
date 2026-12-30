import { expect, test, type Page } from '@playwright/test';
import { NODE_LABEL, blank, connect, nodes, place, selectEdgeVia, tid } from './support';

/** Видимый текст страницы вне ⟦…⟧: текстовые узлы, aria-label, title, placeholder. */
async function foreignStrings(page: Page, allowed: string[]): Promise<string[]> {
  const found = await page.evaluate(() => {
    const out: string[] = [];
    const visible = (el: Element) => {
      const rect = el.getBoundingClientRect();
      const st = getComputedStyle(el);

      return (
        rect.width > 0 && rect.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'
      );
    };

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? '').trim();
      const parent = node.parentElement;

      if (
        text &&
        parent &&
        visible(parent) &&
        parent.tagName !== 'SCRIPT' &&
        parent.tagName !== 'STYLE'
      ) {
        out.push(text);
      }
    }

    for (const el of document.querySelectorAll('[aria-label],[title],[placeholder]')) {
      if (!visible(el)) {
        continue;
      }

      for (const attribute of ['aria-label', 'title', 'placeholder']) {
        const value = el.getAttribute(attribute)?.trim();

        if (value) {
          out.push(`@${attribute}: ${value}`);
        }
      }
    }

    return out;
  });

  return found.filter((entry) => {
    const text = entry.replace(/^@[a-z-]+: /, '');

    if (/⟦.*⟧/s.test(text)) {
      // строка из переводов
      return false;
    }

    if (!/\p{L}/u.test(text)) {
      // цифры и знаки
      return false;
    }

    // данные, а не надписи: путь к папке проектов, идентификатор узла или связи, дата штампа
    // (дату форматирует Intl, для псевдоязыка он отдаёт английский формат)
    if (/^\/[\w./-]*$/.test(text) || /^[ne]_[a-z0-9]+$/.test(text)) {
      return false;
    }

    if (/^[A-Z][a-z]+ \d{1,2}, \d{4}$/.test(text)) {
      return false;
    }

    return !allowed.includes(text);
  });
}

test.describe('Строки не из переводов в псевдоязыке', () => {
  test('L1: экраны проектов и редактора с ?lang=qps не содержат текста вне ⟦…⟧', async ({
    page,
  }) => {
    const types = [
      ...Object.values(NODE_LABEL),
      'HTTP',
      'WebSocket',
      'gRPC',
      'Async',
      'Data',
      'Generic',
    ];
    const user = ['PseudoProject', 'Alpha', 'Beta', 'Note text'];
    const allowed = [...types, ...types.map((typeName) => typeName.toLowerCase()), ...user];
    const report: Record<string, string[]> = {};
    const screen = async (name: string) => {
      report[name] = await foreignStrings(page, allowed);
    };

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?lang=qps');
    await expect(tid(page, 'create-project')).toBeVisible();
    await screen('проекты, пусто');
    // контроль: сам обход видит текст — на экране есть строки в ⟦…⟧
    await expect(page.getByText(/⟦/).first()).toBeVisible();
    await tid(page, 'create-project').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await screen('проекты, окно создания');
    await page.getByRole('dialog').locator('input').fill('PseudoProject');
    await page.keyboard.press('Enter');
    // A-12 (SSD-348): новый проект открывается сам; к списку — явно, последней кнопкой экрана без схем («К проектам»)
    await expect(tid(page, 'create-first-schema')).toBeVisible();
    await screen('проект без схем');
    await tid(page, 'editor-no-sheet').getByRole('button').last().click();
    await expect(tid(page, 'project-row')).toHaveCount(1);
    await screen('проекты, список');
    await tid(page, 'project-row').click();
    await expect(tid(page, 'create-first-schema')).toBeVisible();
    await tid(page, 'create-first-schema').click();
    await expect(tid(page, 'title-block')).toBeVisible();
    await screen('редактор, пустой лист');

    const first = await place(page, 'client', 100, 200, 'Alpha');
    const second = await place(page, 'service', 500, 200, 'Beta');

    await place(page, 'note', 300, 500, 'Note text');
    await screen('редактор, узлы, ничего не выделено');
    await first.click();
    await screen('редактор, выделен узел');
    await connect(page, first, 'right', second, 'left');
    await expect(tid(page, 'edge-count')).toBeVisible();
    await selectEdgeVia(page, first, 'Beta');
    await screen('редактор, выделена связь');
    await blank(page);
    await first.click();
    await tid(page, 'inspector-delete').click();
    await expect(nodes(page)).toHaveCount(2);
    await tid(page, 'create-schema').click();
    await screen('редактор, переименование схемы');
    await page.keyboard.press('Escape');

    // контроль: обход находит чужую строку, если она есть
    await page.evaluate(() => {
      const stray = document.createElement('p');

      stray.textContent = 'Stray english label';
      document.body.append(stray);
    });
    expect(await foreignStrings(page, allowed)).toContain('Stray english label');

    const dirty = Object.fromEntries(
      Object.entries(report).filter(([, value]) => value.length > 0),
    );

    expect(dirty, 'строки не из переводов').toEqual({});
  });
});
