import { cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEdge, http, mount, newStore, createNode, rowButton } from './test-support';

/**
 * A fake devtools hook counts the components with work in each commit; it must exist before react-dom loads
 * (`vi.hoisted`).
 * A `memo` component gives two fibers and is counted twice, and the limits of the tests allow for that.
 */
const census = vi.hoisted(() => {
  const state = { isOn: false, counts: new Map<string, number>(), commits: 0 };

  interface Fiber {
    tag: number;
    flags: number;
    child: Fiber | null;
    sibling: Fiber | null;
    alternate: Fiber | null;
    type: unknown;
    elementType: unknown;
  }
  interface FiberType {
    displayName?: string;
    name?: string;
    render?: { name?: string };
    type?: { name?: string };
  }
  const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
  const PERFORMED_WORK = 1;
  const ownNameOf = (type: FiberType | null) => type?.displayName ?? type?.name;
  const wrappedNameOf = (type: FiberType | null) => type?.render?.name ?? type?.type?.name;
  const nameOf = (fiber: Fiber): string => {
    const type = (fiber.elementType ?? fiber.type) as FiberType | null;

    return ownNameOf(type) ?? wrappedNameOf(type) ?? '(anon)';
  };

  const walk = (first: Fiber | null, { isFresh }: { isFresh: boolean }): void => {
    for (let fiber = first; fiber !== null; fiber = fiber.sibling) {
      const previous = fiber.alternate;
      const isMounted = isFresh || previous === null;

      if (COMPONENT_TAGS.has(fiber.tag) && (isMounted || (fiber.flags & PERFORMED_WORK) !== 0)) {
        const name = nameOf(fiber);

        state.counts.set(name, (state.counts.get(name) ?? 0) + 1);
      }

      if (!isMounted && previous !== null && fiber.child === previous.child) {
        continue;
      }

      walk(fiber.child, { isFresh: isMounted });
    }
  };

  (globalThis as Record<string, unknown>)['__REACT_DEVTOOLS_GLOBAL_HOOK__'] = {
    supportsFiber: true,
    renderers: new Map(),
    checkDCE() {},
    inject: () => 1,
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id: number, root: { current: Fiber }) {
      if (!state.isOn) {
        return;
      }

      state.commits += 1;
      walk(root.current.child, { isFresh: false });
    },
  };

  return state;
});

afterEach(cleanup);

/** A large contract of the EDGE200 shape: 50 body fields, 20 responses, an example; one more contract beside it. */
const FIELDS = 50;
const RESPONSES = 20;

function fieldsOf(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p_${i}`,
    name: `field${i}`,
    type: 'string',
    description: `about ${i}`,
  }));
}

async function openBig() {
  const user = userEvent.setup();
  const store = newStore(
    [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
    [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
    {
      e1: [
        http('c_big', {
          title: 'big',
          body: fieldsOf(FIELDS),
          example: '{"a":1}',
          responses: Array.from({ length: RESPONSES }, (_, i) => ({
            id: `r_${i}`,
            status: 200 + i,
            description: `answer ${i}`,
          })),
        }),
        http('c_2', { title: 'second' }),
      ],
    },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' });
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[0]!));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
}

function sumOf(counts: Iterable<number>) {
  let sum = 0;

  for (const count of counts) {
    sum += count;
  }

  return sum;
}

/** A keystroke in `field`: how many components render (by name) and how many times `JSON.stringify` is called on it. */
function press(field: HTMLElement, text: string) {
  const stringify = vi.spyOn(JSON, 'stringify');

  census.counts.clear();
  census.commits = 0;
  census.isOn = true;
  fireEvent.change(field, { target: { value: text } });
  census.isOn = false;
  const stringified = stringify.mock.calls.length;

  stringify.mockRestore();
  const total = sumOf(census.counts.values());

  return { total, stringified, count: (name: string) => census.counts.get(name) ?? 0 };
}

/** The wrappers of the form fields: a keystroke in one field leaves each of them untouched except the edited one. */
const SHELLS = [
  'PartCards',
  'FieldBlock',
  'ExampleField',
  'PickField',
  'SegField',
  'CommonFields',
  'HttpForm',
];

describe('нажатие в поле большого контракта перерисовывает только это поле (NFR-06)', () => {
  it('«Поведение»: ни одной оболочки полей, ни карточки ответа, всего не больше 25 отрисовок', async () => {
    await openBig();
    const behavior = screen.getByLabelText('Behavior');

    press(behavior, 'warm-up one');
    press(behavior, 'warm-up two');

    const run = press(behavior, 'typed');

    expect(run.count('AreaField')).toBe(1);
    expect(run.count('DataTableRowView')).toBe(0);

    for (const name of SHELLS) {
      expect(run.count(name), name).toBe(0);
    }

    expect(run.count('TextField')).toBe(0);
    expect(run.total).toBeLessThanOrEqual(25);
    // props are compared by content without serialising: only the calls of the editing code itself remain per keystroke
    expect(run.stringified).toBeLessThanOrEqual(10);
  });

  it('имя поля блока: перерисовывается блок этого поля, остальные 40 блоков и 20 карточек - нет', async () => {
    await openBig();
    const name = screen.getAllByRole('textbox', { name: 'Field' })[3]!;

    press(name, 'warm-up one');
    press(name, 'warm-up two');

    const run = press(name, 'typed');

    expect(run.count('FieldBlock')).toBe(1);
    // 50 rows of the block: only the row of the edited field renders (two entries because of memo), the other 49 do not
    expect(run.count('DataTableRowView')).toBeLessThanOrEqual(2);
    expect(run.count('DataTableRowView')).toBeGreaterThan(0);

    for (const shell of SHELLS.filter((shellName) => shellName !== 'FieldBlock')) {
      expect(run.count(shell), shell).toBe(0);
    }

    expect(run.count('TextField')).toBe(0);
    expect(run.count('AreaField')).toBe(0);
    expect(run.total).toBeLessThanOrEqual(45);
    expect(run.stringified).toBeLessThanOrEqual(10);
  });

  it('добавление ответа перерисовывает карточки: контроль, что перепись видит оболочки', async () => {
    const user = userEvent.setup();

    await openBig();
    census.counts.clear();
    census.isOn = true;
    await user.click(screen.getByRole('button', { name: 'Add response' }));
    census.isOn = false;

    expect(census.counts.get('PartCards')).toBeGreaterThan(0);
    expect(census.counts.get('TextField')).toBeGreaterThan(0);
  });
});
