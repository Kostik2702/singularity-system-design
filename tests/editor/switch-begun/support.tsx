// SSD-924 (tester): the whole editor screen over a storage whose every call takes a time of its own, on fake timers.
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { vi } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from '@/features/editor/screen/editor-screen';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';

// Testing Library waits a timer after every action; it moves the clock by itself only under the name of jest
vi.stubGlobal('jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });

/** Mulberry32: the same seed gives the same run. */
export function createDice(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;

    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    upTo: (count: number) => Math.floor(next() * count),
    pick: <Item,>(all: readonly Item[]): Item => all[Math.floor(next() * all.length)]!,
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
  const created = await createProject(inner, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;

  for (const name of names) {
    const next = await createSchema({ adapter: inner, project }, name);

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

        return (real as (...args: unknown[]) => unknown).apply(target, args);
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
  const pass = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  await pass(50);
  late = true;
  log.length = 0;
  const user = userEvent.setup({
    delay: null,
    advanceTimers: (ms) => {
      vi.advanceTimersByTime(ms);
    },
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
    failNext: (call: RegExp | null) => {
      failing = call;
    },
    failed: () => failing === null,
    names: async () => (await manifest()).map((schema) => schema.name),
    /** The types on the disk by the id of the schema. */
    types: async () =>
      Object.fromEntries(
        await Promise.all(
          (await manifest()).map(async (schema) => [
            schema.id,
            (
              JSON.parse(await inner.readText(`${project.dir}/${schema.file}`)) as {
                nodes: { type: string }[];
              }
            ).nodes.map((node) => node.type),
          ]),
        ),
      ) as Record<string, string[]>,
    close: cleanup,
  };
}

export type ScreenWorld = Awaited<ReturnType<typeof screenWorld>>;

function query<Found extends HTMLElement>(selector: string) {
  return document.querySelector<Found>(selector);
}

export const at = {
  rows: () => [...document.querySelectorAll<HTMLElement>('[data-schema-id]')],
  rowButton: (id: string) =>
    at
      .rows()
      .find((element) => element.dataset.schemaId === id)
      ?.querySelector('button') ?? null,
  tool: (id: string, index: 1 | 2) =>
    at
      .rows()
      .find((element) => element.dataset.schemaId === id)
      ?.querySelectorAll('button')[index] ?? null,
  open: () => query('[data-schema-id][data-active=true]')?.dataset.schemaId ?? null,
  /** The title on the sheet: the open one also while a field stands in place of its row. */
  sheet: () => query('[data-testid=title-block]')?.textContent ?? '',
  field: () => query<HTMLInputElement>('[data-testid=schema-name-editor] input'),
  dialog: () => query('[role=dialog]'),
  alert: () => query('main [role=alert]')?.textContent ?? '',
  type: (type: string) => query(`[data-node-type=${type}]`),
  plus: () => query('[data-testid=create-schema]')!,
  header: (name: 'btn-export' | 'btn-save' | 'btn-back' | 'btn-undo') =>
    query(`[data-testid=${name}]`),
  count: () => Number(/\d+/.exec(query('[data-testid=node-count]')?.textContent ?? '')?.[0] ?? 0),
};

/** A whole click with nothing between its parts. */
export function press(element: HTMLElement) {
  fireEvent.pointerDown(element, { buttons: 1 });
  fireEvent.mouseDown(element, { buttons: 1 });
  act(() => element.focus());
  fireEvent.pointerUp(element);
  fireEvent.mouseUp(element);
  fireEvent.click(element);
}
