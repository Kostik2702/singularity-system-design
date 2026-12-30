/// <reference lib="dom" />
// SSD-905: общий мир create-held.spec.ts и create-held-window.spec.ts. Диск держат сами проверки: операция хранилища
// стоит, пока её не отпустят, поэтому «до конца создания» не зависит от скорости машины.
import { expect, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import { expectState, reloadToProjects, schemaItem, setDelay, byTestId } from './support';
import { dialogs, field, openName, start } from './gesture-support';

/** Задержка-метка: операция с ней не ждёт по часам, её ведёт `__HELD__`. */
const PARK = 77_777_777;

type Held = {
  hold: string[];
  delay: number;
  parked: { call: string; go: () => void }[];
  log: string[];
  names: string[];
  read(): string;
};
type Page$ = { __HELD__: Held };

/** Ставить до первой загрузки страницы. */
export async function heldDisk(page: Page): Promise<void> {
  await page.addInitScript((park: number) => {
    const real = window.setTimeout.bind(window);
    const held: Held = {
      hold: [],
      delay: 0,
      parked: [],
      log: [],
      names: [],
      read: () => {
        const calls = window.__SSD_TEST__?.takeLog() ?? [];

        held.log.push(...calls.map((entry) => `${entry.op} ${entry.path}`));

        return held.log.at(-1) ?? '';
      },
    };

    window.setTimeout = ((go: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms !== park) {
        return real(go, ms, ...rest);
      }

      const call = held.read();

      if (held.hold.some((pattern) => new RegExp(pattern).test(call))) {
        held.parked.push({ call, go });
      } else {
        return real(go, held.delay);
      }

      return 0;
    }) as typeof window.setTimeout;
    // каждое название, которое когда-либо лежало в project.json
    const set = Storage.prototype.setItem;

    Storage.prototype.setItem = function (key: string, value: string) {
      set.call(this, key, value);

      if (key !== 'ssd.web-storage.v1') {
        return;
      }

      const snap = JSON.parse(value) as { nodes: { path: string; data?: string }[] };
      const root = snap.nodes.find((node) => node.path.endsWith('/project.json'));

      if (root?.data === undefined) {
        return;
      }

      const text = new TextDecoder().decode(
        Uint8Array.from(atob(root.data), (character) => character.charCodeAt(0)),
      );

      for (const schema of (JSON.parse(text) as { schemas: { name: string }[] }).schemas) {
        if (!held.names.includes(schema.name)) {
          held.names.push(schema.name);
        }
      }
    };

    (window as unknown as Page$).__HELD__ = held;
  }, PARK);
}

function tell<Value>(
  page: Page,
  run: (held: Held, arg: never) => Value,
  arg?: unknown,
): Promise<Value> {
  return page.evaluate(
    ([body, value]) =>
      (new Function(`return (${body as string})`)() as (held: Held, args: unknown) => unknown)(
        (window as unknown as Page$).__HELD__,
        value,
      ),
    [run.toString(), arg] as const,
  ) as Promise<Value>;
}

/** Журнал с этого мига; операции идут по `ms` каждая. */
export async function slow(page: Page, ms = 200): Promise<void> {
  await page.evaluate(() => window.__SSD_TEST__!.startLog());
  await tell(page, (held) => {
    held.read();
    held.log.length = 0;
    held.names.length = 0;

    return held.names.length;
  });
  await tell(
    page,
    (held, delay) => {
      held.hold = [];
      held.delay = delay;
    },
    ms,
  );
  await setDelay(page, PARK);
}

/** Операции, чья запись журнала подходит под `what`, стоят до `release`. */
export async function hold(page: Page, ...what: string[]): Promise<void> {
  await slow(page);
  await tell(
    page,
    (held, wanted) => {
      held.hold = wanted;
    },
    what.length === 0 ? ['.'] : what,
  );
}

/** Отпускает всё, дальше каждая операция идёт `ms`. */
export function release(page: Page, ms = 60) {
  return tell(
    page,
    (held, delay) => {
      held.hold = [];
      held.delay = delay;

      for (const pending of held.parked.splice(0)) {
        pending.go();
      }
    },
    ms,
  );
}

/** Отпускает по одной операции, пока не стоит та, что подходит под `next`: всё до неё сделано, она не начата. */
export async function releaseTo(page: Page, next: string): Promise<void> {
  await expect
    .poll(
      () =>
        tell(
          page,
          (held, pattern) => {
            if (held.parked.some((pending) => new RegExp(pattern).test(pending.call))) {
              return true;
            }

            held.parked.shift()?.go();

            return false;
          },
          next,
        ),
      { timeout: 10_000, intervals: [15] },
    )
    .toBe(true);
}

export function waitParked(page: Page) {
  return expect.poll(() => tell(page, (held) => held.parked.length)).toBeGreaterThan(0);
}

export function calls(page: Page): Promise<string[]> {
  return tell(page, (held) => (held.read(), [...held.log]));
}

export function namesEver(page: Page): Promise<string[]> {
  return tell(page, (held) => [...held.names]);
}

export async function writesOf(page: Page, file: string) {
  return (await calls(page)).filter(
    (call) => call.startsWith('writeText') && call.endsWith(`/${file}`),
  ).length;
}

export function alerts(page: Page) {
  return page.getByRole('alert');
}

export function exportWindow(page: Page) {
  return byTestId(page, 'export-dialog');
}

export async function shownNames(page: Page) {
  return (await byTestId(page, 'schema-item').allInnerTexts()).map((text) => text.trim());
}

/** Список project.json; сами файлы схем не читаются: один из них может быть испорчен. */
function entries(page: Page) {
  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };
    const { data } = snap.nodes.find((node) => node.path.endsWith('/project.json'))!;
    const text = new TextDecoder().decode(
      Uint8Array.from(atob(data!), (character) => character.charCodeAt(0)),
    );

    return (JSON.parse(text) as { schemas: { name: string; file: string }[] }).schemas;
  });
}

export async function onDisk(page: Page) {
  return (await entries(page)).map((schema) => schema.name);
}

export async function fileOf(page: Page, name: string) {
  return (await entries(page)).find((stage) => stage.name === name)!.file;
}

/** Открытая схема; пусто - ни одной. */
export async function openOrNone(page: Page) {
  return (await page.locator('[data-testid=schema-item][data-active=true]').count()) === 0
    ? ''
    : openName(page);
}

async function button(page: Page, row: string, name: string) {
  await schemaItem(page, row).hover();
  await schemaItem(page, row).getByRole('button', { name }).click();
}

export function pencil(page: Page, row: string) {
  return button(page, row, 'Rename');
}

export function trash(page: Page, row: string) {
  return button(page, row, 'Delete diagram');
}

export function pressPlus(page: Page) {
  return byTestId(page, 'create-schema').click();
}

export function choose(page: Page, row: string) {
  return schemaItem(page, row).getByText(row, { exact: true }).click();
}

export function answerDelete(page: Page, name: 'Delete' | 'Cancel') {
  return dialogs(page).getByRole('button', { name, exact: true }).click();
}

interface RenameOptions {
  from: string;
  to: string;
  delay?: number;
}

/** Карандаш и название по буквам; поле в фокусе. */
export async function rename(page: Page, { from, to, delay = 0 }: RenameOptions): Promise<void> {
  await pencil(page, from);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue(from);
  await page.keyboard.type(to, { delay });
  await expect(field(page)).toHaveValue(to);
}

export function focusInDialog(page: Page) {
  return page.evaluate(() => document.activeElement?.closest('[role=dialog]') != null);
}

/** Где фокус: строка списка, поле, окно, кнопка… */
export function focusAt(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement;

    if (element === null || element === document.body) {
      return 'body';
    }

    if (element.closest('[role=dialog]')) {
      return 'window';
    }

    if (element.matches('input, textarea')) {
      return 'field';
    }

    const row = element.closest<HTMLElement>('[data-schema-id]');

    if (row) {
      return `row ${row.innerText.trim()}`;
    }

    return (
      element.getAttribute('data-testid') ?? element.getAttribute('aria-label') ?? element.tagName
    );
  });
}

/** A, X по порядку, открыта X (вторая); `total` 3 - за ней B. Хранилище с журналом, пока без задержки. */
export const OTHER_DIAGRAM_ONE = 'Diagram 1';
export const DIAGRAM_X = 'Diagram 2';
export const FLOW_THREE = 'Flow 3';
export async function openSecond(page: Page, total = 2): Promise<void> {
  await start(page, { total });
  await choose(page, DIAGRAM_X);
  await expect.poll(() => openName(page)).toBe(DIAGRAM_X);
  await expect(nodes(page)).toHaveCount(0);
  await expectState(page, 'saved');
}

/** Проект открыт заново, первая схема ещё читается; `release` её отпустит. */
export async function openWhileRead(page: Page, total = 2): Promise<void> {
  await start(page, { total });
  const file = await fileOf(page, OTHER_DIAGRAM_ONE);

  await reloadToProjects(page);
  await hold(page, `^read\\w+ .*/${file.replace('.', '\\.')}$`);
  await tell(page, (held) => {
    held.delay = 0;
  });
  await byTestId(page, 'project-row').first().click();
  await expect(byTestId(page, 'schema-item')).toHaveCount(total);
  await waitParked(page);
  expect(await openOrNone(page)).toBe('');
}

/** Файл первой схемы испорчен: проект открыт, ни одной схемы на листе. */
export async function openBroken(page: Page, total = 2): Promise<void> {
  await start(page, { total });
  const file = await fileOf(page, OTHER_DIAGRAM_ONE);

  await page.evaluate((filePath) => {
    const key = 'ssd.web-storage.v1';
    const snap = JSON.parse(sessionStorage.getItem(key)!) as {
      nodes: { path: string; data?: string }[];
    };

    snap.nodes.find((node) => node.path.endsWith(`/${filePath}`))!.data = btoa('{ broken');
    sessionStorage.setItem(key, JSON.stringify(snap));
  }, file);
  await reloadToProjects(page);
  await byTestId(page, 'project-row').first().click();
  await expect(byTestId(page, 'schema-item')).toHaveCount(total);
  await expect(alerts(page)).toHaveCount(1);
  expect(await openOrNone(page)).toBe('');
}

/** Поле новой схемы открыто, в нём `name`; Enter начинает создание. */
export async function plusEnter(page: Page): Promise<void> {
  await pressPlus(page);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Enter');
}

type Frame = { value: string | null; focused: boolean; open: string; window: string; top: number };
/** Каждое изменение страницы и каждый кадр с этого мига: поле, фокус в нём, открытая схема, окно, прокрутка колонки. */
export async function watch(page: Page): Promise<() => Promise<Frame[]>> {
  await page.evaluate(() => {
    const seen = new Set<string>();
    const look = () => {
      const input = document.querySelector<HTMLInputElement>(
        '[data-testid=schema-name-editor] input',
      );
      const testWindow = document.querySelector('[role=dialog]');

      const windowName = () => {
        if (testWindow === null) {
          return '';
        }

        if (testWindow.querySelector('[data-testid=export-dialog]')) {
          return 'export';
        }

        return (
          testWindow.getAttribute('data-testid') ??
          testWindow.querySelector('[data-testid]')?.getAttribute('data-testid') ??
          'window'
        );
      };

      seen.add(
        JSON.stringify({
          value: input?.value ?? null,
          focused: input !== null && document.activeElement === input,
          open:
            document
              .querySelector<HTMLElement>('[data-testid=schema-item][data-active=true]')
              ?.innerText.trim() ?? '',
          window: windowName(),
          top: Math.round(document.querySelector('aside')!.scrollTop),
        }),
      );
    };

    new MutationObserver(look).observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
    });
    const frame = () => (look(), requestAnimationFrame(frame));

    frame();
    (window as unknown as { __FRAMES__: Set<string> }).__FRAMES__ = seen;
  });

  return async () =>
    (
      await page.evaluate(() => [...(window as unknown as { __FRAMES__: Set<string> }).__FRAMES__])
    ).map((frame) => JSON.parse(frame) as Frame);
}

/** Создание кончилось: `list` на диске, экран свободен. */
export async function settled(page: Page, list: string[]): Promise<void> {
  await expect.poll(() => onDisk(page), { timeout: 15_000 }).toEqual(list);
  await expect(page.locator('main [inert]')).toHaveCount(0);
  // такты приложения после последней записи
  await page.evaluate(async () => {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }
  });
}
