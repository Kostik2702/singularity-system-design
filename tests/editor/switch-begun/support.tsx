// SSD-924 (tester): the whole editor screen over a storage whose every call takes a time of its own, on fake timers.
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { vi } from 'vitest';
import type { StorageAdapter } from '../../../src/common/types/storage/adapter';
import type { Project } from '../../../src/common/types/storage/project';
import { AppContextProvider } from '../../../src/features/app-context';
import { fakeAppContext } from '../../../src/features/app-context/test-support';
import { EditorScreen } from '../../../src/features/editor/screen/editor-screen';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '../../../src/storage/projects';

// Testing Library waits a timer after every action; it moves the clock by itself only under the name of jest
vi.stubGlobal('jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });

/** Mulberry32: the same seed gives the same run. */
export function dice(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;

    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    upTo: (n: number) => Math.floor(next() * n),
    pick: <T,>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!,
  };
}

const LATE = new Set([
  'readText',
  'readBytes',
  'writeText',
  'writeBytes',
  'exists',
  'list',
  'mkdir',
]);

export async function screenWorld(wait: () => number, names = ['Alpha', 'Beta', 'Gamma']) {
  const inner = new MemoryStorage();
  const created = await createProject(inner, '/p', 'Chat');

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;

  for (const name of names) {
    const next = await createSchema(inner, project, name);

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
  }

  const log: string[] = [];
  let failing: RegExp | null = null;
  let late = false;
  const storage = new Proxy(inner, {
    get(target, op: string) {
      const real = (target as never as Record<string, unknown>)[op];

      if (typeof real !== 'function') {
        return real;
      }

      if (!LATE.has(op)) {
        return real.bind(target);
      }

      return async (...args: unknown[]) => {
        const call = `${op} ${String(args[0])}`;

        log.push(call);
        const ms = late ? wait() : 0;

        if (ms > 0) {
          await new Promise((done) => setTimeout(done, ms));
        }

        if (failing?.test(call)) {
          failing = null;

          throw new Error('the disk is full');
        }

        return (real as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  }) as unknown as StorageAdapter;
  const onBack = vi.fn();

  render(
    <StrictMode>
      <AppContextProvider value={fakeAppContext({ storage })}>
        <EditorScreen dir={project.dir} onBack={onBack} />
      </AppContextProvider>
    </StrictMode>,
  );
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  await pass(50);
  late = true;
  log.length = 0;
  const user = userEvent.setup({
    delay: null,
    advanceTimers: (ms) => void vi.advanceTimersByTime(ms),
  });
  const manifest = async () =>
    (
      JSON.parse(await inner.readText(`${project.dir}/project.json`)) as {
        schemas: { id: string; name: string; file: string }[];
      }
    ).schemas;

  return {
    inner,
    log,
    user,
    pass,
    onBack,
    failNext: (call: RegExp | null) => void (failing = call),
    failed: () => failing === null,
    names: async () => (await manifest()).map((s) => s.name),
    /** The types on the disk by the id of the schema. */
    types: async () =>
      Object.fromEntries(
        await Promise.all(
          (await manifest()).map(async (s) => [
            s.id,
            (
              JSON.parse(await inner.readText(`${project.dir}/${s.file}`)) as {
                nodes: { type: string }[];
              }
            ).nodes.map((n) => n.type),
          ]),
        ),
      ) as Record<string, string[]>,
    close: cleanup,
  };
}

export type ScreenWorld = Awaited<ReturnType<typeof screenWorld>>;

const q = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);

export const at = {
  rows: () => [...document.querySelectorAll<HTMLElement>('[data-schema-id]')],
  rowButton: (id: string) =>
    at
      .rows()
      .find((el) => el.dataset.schemaId === id)
      ?.querySelector('button') ?? null,
  tool: (id: string, n: 1 | 2) =>
    at
      .rows()
      .find((el) => el.dataset.schemaId === id)
      ?.querySelectorAll('button')[n] ?? null,
  open: () => q('[data-schema-id][data-active=true]')?.dataset.schemaId ?? null,
  /** The title on the sheet: the open one also while a field stands in place of its row. */
  sheet: () => q('[data-testid=title-block]')?.textContent ?? '',
  field: () => q<HTMLInputElement>('[data-testid=schema-name-editor] input'),
  dialog: () => q('[role=dialog]'),
  alert: () => q('main [role=alert]')?.textContent ?? '',
  type: (type: string) => q(`[data-node-type=${type}]`),
  plus: () => q('[data-testid=create-schema]')!,
  header: (name: 'btn-export' | 'btn-save' | 'btn-back' | 'btn-undo') => q(`[data-testid=${name}]`),
  count: () => Number(/\d+/.exec(q('[data-testid=node-count]')?.textContent ?? '')?.[0] ?? 0),
};

/** A whole click with nothing between its parts. */
export function press(el: HTMLElement) {
  fireEvent.pointerDown(el, { buttons: 1 });
  fireEvent.mouseDown(el, { buttons: 1 });
  act(() => el.focus());
  fireEvent.pointerUp(el);
  fireEvent.mouseUp(el);
  fireEvent.click(el);
}
