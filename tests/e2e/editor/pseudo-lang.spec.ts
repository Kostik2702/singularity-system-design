import { expect, test, type Page } from '@playwright/test';
import { NODE_LABEL, blank, connect, nodes, place, selectEdgeVia, byTestId } from './support';

async function foreignStrings(page: Page, allowed: string[]): Promise<string[]> {
  const found = await page.evaluate(() => {
    const out: string[] = [];
    const isVisible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);

      const hasSize = rect.width > 0 && rect.height > 0;

      return hasSize && style.visibility !== 'hidden' && style.display !== 'none';
    };

    function pushTexts(): void {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = (node.textContent ?? '').trim();
        const parent = node.parentElement;

        if (!text || !parent || !isVisible(parent)) {
          continue;
        }

        if (parent.tagName !== 'SCRIPT' && parent.tagName !== 'STYLE') {
          out.push(text);
        }
      }
    }

    function pushAttributes(): void {
      for (const element of document.querySelectorAll('[aria-label],[title],[placeholder]')) {
        if (!isVisible(element)) {
          continue;
        }

        for (const attribute of ['aria-label', 'title', 'placeholder']) {
          const value = element.getAttribute(attribute)?.trim();

          if (value) {
            out.push(`@${attribute}: ${value}`);
          }
        }
      }
    }

    pushTexts();
    pushAttributes();

    return out;
  });

  return found.filter((entry) => isForeign(entry, allowed));
}

/** Data, not interface texts: the path of the projects folder, a node or link id, the date of the title block. */
function isData(text: string): boolean {
  const isPathOrId = /^\/[\w./-]*$/.test(text) || /^[ne]_[a-z0-9]+$/.test(text);

  // Intl formats the date and gives the English format for the pseudo language
  return isPathOrId || /^[A-Z][a-z]+ \d{1,2}, \d{4}$/.test(text);
}

function isForeign(entry: string, allowed: string[]): boolean {
  const text = entry.replace(/^@[a-z-]+: /, '');
  const isTranslated = /⟦.*⟧/s.test(text);
  const hasLetters = /\p{L}/u.test(text);

  if (isTranslated || !hasLetters || isData(text)) {
    return false;
  }

  return !allowed.includes(text);
}

type Screen = (name: string) => Promise<void>;

async function walkProjectScreens(page: Page, screen: Screen): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?lang=qps');
  await expect(byTestId(page, 'create-project')).toBeVisible();
  await screen('проекты, пусто');
  // Control: the walk sees text at all, there are translated strings on the screen
  await expect(page.getByText(/⟦/).first()).toBeVisible();
  await byTestId(page, 'create-project').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await screen('проекты, окно создания');
  await page.getByRole('dialog').locator('input').fill('PseudoProject');
  await page.keyboard.press('Enter');
  // A new project opens by itself; the list is reached by the last button of the screen without diagrams
  await expect(byTestId(page, 'create-first-schema')).toBeVisible();
  await screen('проект без схем');
  await byTestId(page, 'editor-no-sheet').getByRole('button').last().click();
  await expect(byTestId(page, 'project-row')).toHaveCount(1);
  await screen('проекты, список');
  await byTestId(page, 'project-row').click();
  await expect(byTestId(page, 'create-first-schema')).toBeVisible();
  await byTestId(page, 'create-first-schema').click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await screen('редактор, пустой лист');
}

async function walkEditorScreens(page: Page, screen: Screen): Promise<void> {
  const first = await place(page, { type: 'client', name: 'Alpha', x: 100, y: 200 });
  const second = await place(page, { type: 'service', name: 'Beta', x: 500, y: 200 });

  await place(page, { type: 'note', name: 'Note text', x: 300, y: 500 });
  await screen('редактор, узлы, ничего не выделено');
  await first.click();
  await screen('редактор, выделен узел');
  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(byTestId(page, 'edge-count')).toBeVisible();
  await selectEdgeVia(page, first, 'Beta');
  await screen('редактор, выделена связь');
  await blank(page);
  await first.click();
  await byTestId(page, 'inspector-delete').click();
  await expect(nodes(page)).toHaveCount(2);
  await byTestId(page, 'create-schema').click();
  await screen('редактор, переименование схемы');
  await page.keyboard.press('Escape');
}

test.describe('strings not from the translations in the pseudo-language', () => {
  test('the projects and editor screens with ?lang=qps have no text outside ⟦…⟧', async ({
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

    await walkProjectScreens(page, screen);
    await walkEditorScreens(page, screen);

    // Control: the walk finds a foreign string if there is one
    await page.evaluate(() => {
      const stray = document.createElement('p');

      stray.textContent = 'Stray english label';
      document.body.append(stray);
    });

    expect(await foreignStrings(page, allowed)).toContain('Stray english label');

    const dirty = Object.fromEntries(
      Object.entries(report).filter(([, value]) => value.length > 0),
    );

    expect(dirty, 'strings not from the translations').toEqual({});
  });
});
