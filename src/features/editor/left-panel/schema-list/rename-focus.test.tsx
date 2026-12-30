import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import { SchemaList } from '@/features/editor/left-panel/schema-list';
import { createEntry, deferred, resetRussianPage } from './testing/rendered-list';

const ENTRY = createEntry('in', 'Вход');
const PAY = createEntry('pay', 'Оплата');
const STORE = createEntry('store', 'Склад');
const ALL = [ENTRY, PAY, STORE];

let focused: string[] = [];
let timers: { id: number; run: () => void }[] = [];
let lastTimerId = 0;

// A browser runs zero-delay timers in the order they were set; fake timers would put a nested one later
function queueTimer(run: () => void) {
  lastTimerId += 1;
  timers.push({ id: lastTimerId, run });

  return lastTimerId;
}

function dropTimer(id: number) {
  timers = timers.filter((timer) => timer.id !== id);
}

/** Names whatever got the focus: a row, "+", the name field or anything else. */
function describeTarget(target: Element | null): string {
  if (target instanceof HTMLInputElement) {
    return 'field';
  }

  if (target?.getAttribute('data-testid') === 'create-schema') {
    return '+';
  }

  const row = target?.closest('[data-schema-id]');

  return row ? `row:${row.getAttribute('data-schema-id')}` : (target?.textContent ?? 'none');
}

function noteFocus(event: Event) {
  focused.push(describeTarget(event.target as Element));
}

beforeEach(() => {
  resetRussianPage();
  timers = [];
  vi.stubGlobal('setTimeout', queueTimer);
  vi.stubGlobal('clearTimeout', dropTimer);
  focused = [];
  document.addEventListener('focusin', noteFocus);
});

afterEach(() => {
  document.removeEventListener('focusin', noteFocus);
  cleanup();
  vi.unstubAllGlobals();
});

function open(schemas: readonly ProjectSchemaEntry[] = ALL, activeId = 'in') {
  const writes: ReturnType<typeof deferred>[] = [];
  const removals: ReturnType<typeof deferred>[] = [];
  const onSelect = vi.fn();
  const onRename = vi.fn(() => {
    writes.push(deferred());

    return writes[writes.length - 1]?.promise ?? true;
  });
  const onCreate = vi.fn(onRename);
  const onDelete = vi.fn(() => {
    removals.push(deferred());

    return removals[removals.length - 1]?.promise ?? true;
  });

  function draw(entries: readonly ProjectSchemaEntry[]) {
    return (
      <>
        <SchemaList
          schemas={entries}
          activeId={activeId}
          onSelect={onSelect}
          onCreate={onCreate}
          onRename={onRename}
          onDelete={onDelete}
        />
        <button>outside</button>
      </>
    );
  }

  const view = render(draw(schemas));

  async function finishWrite(isDone: boolean) {
    await act(async () => writes[writes.length - 1]?.resolve(isDone));
  }

  async function finishRemoval() {
    await act(async () => removals[removals.length - 1]?.resolve(true));
  }

  return {
    onSelect,
    onRename,
    onCreate,
    finishWrite,
    finishRemoval,
    show: (entries: readonly ProjectSchemaEntry[]) => view.rerender(draw(entries)),
  };
}

function rowOf(id: string): HTMLElement {
  const found = screen
    .queryAllByTestId('schema-item')
    .find((element) => element.dataset.schemaId === id);

  if (!found) {
    throw new Error(`no row ${id}`);
  }

  return found;
}

function buttonOf(id: string, name: string) {
  return within(rowOf(id)).getByRole('button', { name });
}

function press(button: HTMLElement) {
  act(() => button.focus());
  fireEvent.click(button);
}

function focusMain(id: string) {
  act(() => rowOf(id).querySelector('button')?.focus());
}

function textField() {
  return screen.getByRole<HTMLInputElement>('textbox');
}

function enter() {
  act(() => {
    fireEvent.keyDown(textField(), { key: 'Enter' });
  });
}

function escape() {
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  });
}

function typeAndEnter(name: string) {
  fireEvent.change(textField(), { target: { value: name } });
  enter();
}

function beginRename(id: string, name = 'Платежи') {
  press(buttonOf(id, 'Переименовать'));
  typeAndEnter(name);
}

/** What a browser does on Enter for whatever holds the focus. */
function pressEnterAnywhere() {
  const active = document.activeElement;

  if (active instanceof HTMLButtonElement) {
    fireEvent.click(active);
  } else {
    fireEvent.keyDown(active ?? document.body, { key: 'Enter' });
  }
}

function oneTick() {
  return act(async () => {
    timers.shift()?.run();
  });
}

async function settle() {
  await act(async () => {});

  while (timers.length > 0) {
    await oneTick();
  }
}

function neighbourFocuses() {
  return focused.filter((label) => label === '+' || /^row:(?!pay)/.test(label));
}

function fieldState() {
  return { isFocused: document.activeElement === textField(), value: textField().value };
}

const KEPT = { isFocused: true, value: 'Платежи' };

async function passTicks(count: number) {
  for (let i = 0; i < count; i += 1) {
    await oneTick();
  }
}

describe('a refused rename keeps the field', () => {
  it.each([
    ['before the first tick', 0],
    ['between the two ticks', 1],
    ['after both ticks', 2],
  ])('focuses the field with the typed text after a refusal %s', async (_when, ticks) => {
    const list = open();

    beginRename('pay');
    await passTicks(ticks);
    await list.finishWrite(false);
    await settle();

    expect(fieldState()).toEqual(KEPT);
    expect(neighbourFocuses()).toEqual([]);
  });

  it('closes the field on Escape and shows the former name', async () => {
    const list = open();

    beginRename('pay');
    await oneTick();
    await list.finishWrite(false);
    await settle();
    escape();
    await settle();

    expect(screen.queryByRole('textbox')).toBeNull();
    expect(rowOf('pay').textContent).toBe('Оплата');
  });

  it('keeps the field after a press on empty space that confirmed the name', async () => {
    const list = open();

    press(buttonOf('pay', 'Переименовать'));
    fireEvent.change(textField(), { target: { value: 'Платежи' } });
    fireEvent.pointerDown(document.body);
    act(() => textField().blur());
    await settle();
    await list.finishWrite(false);
    await settle();

    expect(fieldState()).toEqual(KEPT);
    expect(neighbourFocuses()).toEqual([]);
  });

  it.each([
    ['several schemas', ALL],
    ['the only schema', [PAY]],
  ])('gives keys pressed during the write to nobody with %s', async (_name, schemas) => {
    const list = open(schemas);

    beginRename('pay');
    await settle();
    pressEnterAnywhere();
    await list.finishWrite(false);
    await settle();

    expect(neighbourFocuses()).toEqual([]);
    expect(list.onSelect).not.toHaveBeenCalled();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(fieldState()).toEqual(KEPT);
  });

  it('passes no focus to neighbours after a successful early write', async () => {
    const list = open();

    beginRename('pay');
    await settle();
    await list.finishWrite(true);
    list.show([ENTRY, { ...PAY, name: 'Платежи' }, STORE]);
    await settle();

    expect(rowOf('pay').textContent).toBe('Платежи');
    expect(neighbourFocuses()).toEqual([]);
  });

  it('leaves the focus where the person moved it during the write', async () => {
    const list = open();
    const outside = screen.getByRole('button', { name: 'outside' });

    beginRename('pay');
    await oneTick();
    act(() => outside.focus());
    await list.finishWrite(false);
    await settle();

    expect(document.activeElement).toBe(outside);
    expect(textField().value).toBe('Платежи');
  });

  it('retries on every Enter and asks for one write each time', async () => {
    const list = open();

    beginRename('pay');
    await oneTick();
    await list.finishWrite(false);
    await settle();
    enter();
    await list.finishWrite(false);
    await settle();
    const afterSecondRefusal = fieldState();

    enter();
    await list.finishWrite(true);
    await settle();

    expect(afterSecondRefusal).toEqual(KEPT);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(list.onRename).toHaveBeenCalledTimes(3);
  });

  it.each(['pay', 'in'])('behaves the same when the open schema is "%s"', async (activeId) => {
    const list = open(ALL, activeId);

    beginRename('pay');
    await oneTick();
    await list.finishWrite(false);
    await settle();

    expect(fieldState()).toEqual(KEPT);
    expect(neighbourFocuses()).toEqual([]);
  });

  it.each(['say "hi"', 'two words', 'constructor', '__proto__', 'a]b\\c'])(
    'keeps and passes the focus for the schema id "%s"',
    async (id) => {
      const odd = createEntry(id, 'Оплата');
      const list = open([ENTRY, odd, STORE]);

      beginRename(id);
      await oneTick();
      await list.finishWrite(false);
      await settle();

      expect(fieldState()).toEqual(KEPT);

      escape();
      await settle();
      focusMain(id);
      list.show([ENTRY, STORE]);
      await settle();

      expect(describeTarget(document.activeElement)).toBe('row:store');
    },
  );
});

describe('a schema that left the list with the focus', () => {
  it.each([
    ['the next row', ALL, 'row:store'],
    ['the previous row', [ENTRY, PAY], 'row:in'],
    ['"+"', [PAY], '+'],
  ])('passes it to %s', async (_name, schemas, expected) => {
    const list = open(schemas);

    focusMain('pay');
    list.show(schemas.filter((schema) => schema !== PAY));
    await settle();

    expect(describeTarget(document.activeElement)).toBe(expected);
  });

  it('passes it to the next row after a confirmed deletion', async () => {
    const list = open();

    press(buttonOf('pay', 'Удалить схему'));
    press(screen.getByRole('button', { name: 'Удалить' }));
    await settle();
    list.show([ENTRY, STORE]);
    await list.finishRemoval();
    await settle();

    expect(describeTarget(document.activeElement)).toBe('row:store');
  });

  it('passes it on while the field of another schema is open', async () => {
    const list = open();

    beginRename('in');
    await settle();
    focusMain('pay');
    list.show([ENTRY, STORE]);
    await settle();

    expect(describeTarget(document.activeElement)).toBe('row:store');
  });

  it.each(['at once', 'later'])('passes it on after the open field closes %s', async (when) => {
    const list = open();

    press(buttonOf('pay', 'Переименовать'));
    list.show([ENTRY, STORE]);

    if (when === 'later') {
      await settle();
    }

    const before = neighbourFocuses();

    escape();
    await settle();

    expect(before).toEqual([]);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(describeTarget(document.activeElement)).toBe('row:store');
  });

  it('passes it on after the question about a vanished schema closes', async () => {
    const list = open();

    press(buttonOf('pay', 'Удалить схему'));
    list.show([ENTRY, STORE]);
    await settle();
    const before = neighbourFocuses();

    escape();
    await settle();

    expect(before).toEqual([]);
    expect(describeTarget(document.activeElement)).toBe('row:store');
  });

  it('passes it on from a row whose rename was cancelled earlier', async () => {
    const list = open();

    press(buttonOf('pay', 'Переименовать'));
    escape();
    await settle();
    focusMain('pay');
    list.show([ENTRY, STORE]);
    await settle();

    expect(describeTarget(document.activeElement)).toBe('row:store');
  });
});

function confirmDeletionOf(id: string) {
  press(buttonOf(id, 'Удалить схему'));
  press(screen.getByRole('button', { name: 'Удалить' }));
}

describe('a deletion of another schema that ends while a name field is open', () => {
  it('leaves the focus to the refused name field', async () => {
    const list = open();

    confirmDeletionOf('store');
    await settle();
    beginRename('pay');
    await settle();
    await list.finishRemoval();
    list.show([ENTRY, PAY]);
    await settle();
    await list.finishWrite(false);
    await settle();

    expect(fieldState()).toEqual(KEPT);
    expect(focused.filter((label) => label === 'row:in')).toEqual([]);
  });

  it('leaves the focus to the field of a new schema that is being written', async () => {
    const list = open();

    confirmDeletionOf('store');
    await settle();
    press(screen.getByTestId('create-schema'));
    typeAndEnter('Платежи');
    await settle();
    focused = [];
    await list.finishRemoval();
    list.show([ENTRY, PAY]);
    await settle();
    await list.finishWrite(false);
    await settle();

    expect(fieldState()).toEqual(KEPT);
    expect(neighbourFocuses()).toEqual([]);
  });

  it.each(['after the dialog gave the focus back', 'before the dialog gave the focus back'])(
    'does not leave the focus on the page when the removal ends %s',
    async (when) => {
      const list = open();

      beginRename('pay');
      await oneTick();
      act(() => screen.getByRole('button', { name: 'outside' }).focus());
      await list.finishWrite(false);
      await settle();
      confirmDeletionOf('store');

      if (when.startsWith('after')) {
        await settle();
      }

      await list.finishRemoval();
      list.show([ENTRY, PAY]);
      await settle();

      expect(screen.getByRole('textbox')).not.toBeNull();
      expect(describeTarget(document.activeElement)).toBe('row:in');
      expect(document.activeElement).not.toBe(document.body);
    },
  );
});
