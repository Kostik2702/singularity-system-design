/// <reference lib="dom" />
// The world of create-held.spec.ts and create-held-window.spec.ts. The checks hold the disk themselves, so «before the
// creation ends» does not depend on the speed of the machine.
import { expect, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import { anyDialog, diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import { expectState, reloadToProjects, schemaItem, setDelay, byTestId } from './support';
import { openName, start } from './gesture-support';

/** A marker delay: an operation with it does not wait by the clock, `__HELD__` drives it. */
const PARK = 77_777_777;

interface Held {
  hold: string[];
  delay: number;
  parked: { call: string; go: () => void }[];
  log: string[];
  names: string[];
  read(): string;
}
interface HeldPage {
  __HELD__: Held;
}

/** Has to be installed before the first load of the page. */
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

    (window as unknown as HeldPage).__HELD__ = held;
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
        (window as unknown as HeldPage).__HELD__,
        value,
      ),
    [run.toString(), arg] as const,
  ) as Promise<Value>;
}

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

/** Stops with everything before `next` done and `next` not started. */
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
  return tell(page, (held) => {
    held.read();

    return [...held.log];
  });
}

export function namesEver(page: Page): Promise<string[]> {
  return tell(page, (held) => [...held.names]);
}

export async function writesOf(page: Page, file: string) {
  return (await calls(page)).filter(
    (call) => call.startsWith('writeText') && call.endsWith(`/${file}`),
  ).length;
}

export function exportWindow(page: Page) {
  return byTestId(page, 'export-dialog');
}

export async function shownNames(page: Page) {
  return (await byTestId(page, 'schema-item').allInnerTexts()).map((text) => text.trim());
}

/** The sheets are not read: one of them may be damaged. */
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

export async function openOrNone(page: Page) {
  const active = await page.locator('[data-testid=schema-item][data-active=true]').count();

  return active === 0 ? '' : openName(page);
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
  return anyDialog(page).getByRole('button', { name, exact: true }).click();
}

interface RenameOptions {
  from: string;
  to: string;
  delay?: number;
}

export async function rename(page: Page, { from, to, delay = 0 }: RenameOptions): Promise<void> {
  await pencil(page, from);
  await expect(diagramNameField(page)).toBeFocused();
  await expect(diagramNameField(page)).toHaveValue(from);
  await page.keyboard.type(to, { delay });
  await expect(diagramNameField(page)).toHaveValue(to);
}

export function focusInDialog(page: Page) {
  return page.evaluate(() => (document.activeElement?.closest('[role=dialog]') ?? null) !== null);
}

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

/** A, then X, with X open; `total` 3 adds B after it. The storage is logged and not yet delayed. */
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

/** `release` lets the read of the first diagram finish. */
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

/** The project is open with no diagram on the sheet. */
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
  await expect(alertOf(page)).toHaveCount(1);
  expect(await openOrNone(page)).toBe('');
}

/** Enter in this field starts the creation. */
export async function plusEnter(page: Page): Promise<void> {
  await pressPlus(page);
  await expect(diagramNameField(page)).toBeFocused();
  await page.keyboard.press('Enter');
}

interface Frame {
  value: string | null;
  isFocused: boolean;
  open: string;
  window: string;
  top: number;
}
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
          isFocused: input !== null && document.activeElement === input,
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
    const frame = () => {
      look();

      return requestAnimationFrame(frame);
    };

    frame();
    (window as unknown as { __FRAMES__: Set<string> }).__FRAMES__ = seen;
  });

  return async () =>
    (
      await page.evaluate(() => [...(window as unknown as { __FRAMES__: Set<string> }).__FRAMES__])
    ).map((frame) => JSON.parse(frame) as Frame);
}

export async function settled(page: Page, list: string[]): Promise<void> {
  await expect.poll(() => onDisk(page), { timeout: 15_000 }).toEqual(list);
  await expect(page.locator('main [inert]')).toHaveCount(0);

  // ticks of the application after the last write
  await page.evaluate(async () => {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }
  });
}
