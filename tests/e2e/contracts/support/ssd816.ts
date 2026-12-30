// SSD-816: помощники проверок чтения адресов и многострочного описания поля.
import { expect, type Locator, type Page } from '@playwright/test';
import {
  box,
  editor,
  rows,
  tokenWorld,
  type UnknownRecord,
} from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import { enterContracts, http, openWorld, selectEdge } from './world';

export const EDGE = 'e_web_auth';

/** Контракт HTTP, у которого в теле запроса поля `p1`, `p2`, … с описаниями `texts`. */
export function bodyOf(texts: (string | undefined)[]): UnknownRecord {
  return http('c1', {
    title: 'Login',
    description: 'about',
    example: '{"a": 1}',
    body: texts.map((description, i) => ({
      id: `p${i + 1}`,
      name: `f${i + 1}`,
      type: 'string',
      ...(description === undefined ? {} : { description }),
    })),
    responses: [{ id: 'r200', status: 200, description: 'ok' }],
  });
}

/** Первый контракт связи Web App → Auth Service открыт в правке. */
export async function openEdit(
  page: Page,
  contract: UnknownRecord,
  viewport?: { width: number; height: number },
): Promise<string> {
  const { contractsPath } = await openWorld(
    page,
    tokenWorld([contract]),
    viewport ? { viewport } : {},
  );

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await editFirst(page);

  return contractsPath;
}

export async function editFirst(page: Page): Promise<void> {
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor(page)).toBeVisible();
}

/** Строка блока полей по месту (с нуля) и её описание. */
export function fieldRow(page: Page, i: number, block = 'body'): Locator {
  return editor(page).locator(`[data-block="${block}"] tbody tr`).nth(i);
}

export function descriptionAt(page: Page, i: number, block = 'body'): Locator {
  return box(fieldRow(page, i, block), 'Description');
}

export interface Fit {
  height: number;
  /** Сколько нужно тексту: вторая, независимая мерка - пустое по высоте поле той же ширины. */
  need: number;
  hiddenY: number;
  hiddenX: number;
  scrolled: number;
  resize: string;
}

export function fitOf(field: Locator): Promise<Fit> {
  return field.evaluate((node) => {
    const element = node as HTMLTextAreaElement;
    const rect = element.getBoundingClientRect();
    const probe = element.cloneNode() as HTMLTextAreaElement;

    probe.removeAttribute('id');
    probe.value = element.value;
    const own = getComputedStyle(element);

    probe.style.cssText = `position:absolute;inset:auto;box-sizing:border-box;min-height:0;height:0;width:${own.width}`;
    element.parentElement!.append(probe);
    const need = Math.max(32, probe.scrollHeight + 2);

    probe.remove();

    return {
      height: rect.height,
      need,
      hiddenY: element.scrollHeight - element.clientHeight,
      hiddenX: element.scrollWidth - element.clientWidth,
      scrolled: element.scrollTop,
      resize: own.resize,
    };
  });
}

/** Текст виден целиком, лишнего места нет, ручки размера и прокрутки нет. */
export async function expectFits(field: Locator, what: string): Promise<Fit> {
  const fit = await fitOf(field);

  expect(fit.hiddenY, `${what}: скрыто по высоте`).toBeLessThanOrEqual(0);
  expect(fit.hiddenX, `${what}: скрыто по ширине`).toBeLessThanOrEqual(0);
  expect(fit.scrolled, `${what}: прокрутка внутри`).toBe(0);
  expect(fit.resize, `${what}: ручка размера`).toBe('none');
  expect(Math.abs(fit.height - fit.need), `${what}: ${JSON.stringify(fit)}`).toBeLessThanOrEqual(1);

  return fit;
}

/** Прокрутка вбок: страница и всё, что прокручивается внутри вида контрактов. */
export function sideways(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];

    for (const element of [document.documentElement, document.body]) {
      if (element.scrollWidth > element.clientWidth) {
        found.push(`${element.tagName} ${element.scrollWidth}>${element.clientWidth}`);
      }
    }

    const view = document.querySelector('[data-testid=contracts-view]')!;

    for (const element of [view, ...view.querySelectorAll('*')]) {
      if (
        element.scrollWidth > element.clientWidth + 1 &&
        /auto|scroll/.test(getComputedStyle(element).overflowX) &&
        element.clientWidth > 1
      ) {
        found.push(
          `${element.tagName}.${element.className} ${element.scrollWidth}>${element.clientWidth}`,
        );
      }
    }

    return found;
  });
}

export function section(page: Page, key: string): Locator {
  return byTestId(page, 'contract-detail').locator(`[data-section="${key}"]`);
}
