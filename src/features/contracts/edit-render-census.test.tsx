import { cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEdge, http, mount, newStore, createNode, rowButton } from './test-support';

/**
 * Перепись отрисовок по дереву fiber (как зонд SSD-619): подставной хук devtools видит каждый коммит и считает
 * компоненты, у которых в этом коммите была работа. Хук ставится до загрузки react-dom, поэтому он в `vi.hoisted`.
 * Функция с `memo` даёт два fiber (обёртка и сама функция) - перепись считает оба, так что число
 * отрисовок одного компонента с `memo` вдвое больше его настоящего числа; границы теста поставлены с этим запасом.
 */
const census = vi.hoisted(() => {
  const state = { on: false, counts: new Map<string, number>(), commits: 0 };

  interface Fiber {
    tag: number;
    flags: number;
    child: Fiber | null;
    sibling: Fiber | null;
    alternate: Fiber | null;
    type: unknown;
    elementType: unknown;
  }
  const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
  const PERFORMED_WORK = 1;
  const nameOf = (fiber: Fiber): string => {
    const type = (fiber.elementType ?? fiber.type) as {
      displayName?: string;
      name?: string;
      render?: { name?: string };
      type?: { name?: string };
    } | null;

    return type?.displayName ?? type?.name ?? type?.render?.name ?? type?.type?.name ?? '(anon)';
  };

  const walk = (first: Fiber | null, fresh: boolean): void => {
    for (let fiber = first; fiber !== null; fiber = fiber.sibling) {
      const previous = fiber.alternate;
      const mounted = fresh || previous === null;

      if (COMPONENT_TAGS.has(fiber.tag) && (mounted || (fiber.flags & PERFORMED_WORK) !== 0)) {
        const name = nameOf(fiber);

        state.counts.set(name, (state.counts.get(name) ?? 0) + 1);
      }

      if (!mounted && previous !== null && fiber.child === previous.child) {
        continue;
      }

      walk(fiber.child, mounted);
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
      if (!state.on) {
        return;
      }

      state.commits += 1;
      walk(root.current.child, false);
    },
  };

  return state;
});

afterEach(cleanup);

/** Большой контракт формы EDGE200: 50 полей тела, 20 ответов, пример; рядом ещё один контракт. */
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

/** Нажатие в `field`: сколько компонентов отрисовано (по имени) и сколько вызовов `JSON.stringify` на нём. */
function press(field: HTMLElement, text: string) {
  const stringify = vi.spyOn(JSON, 'stringify');

  census.counts.clear();
  census.commits = 0;
  census.on = true;
  fireEvent.change(field, { target: { value: text } });
  census.on = false;
  const stringified = stringify.mock.calls.length;

  stringify.mockRestore();
  const total = [...census.counts.values()].reduce((sum, count) => sum + count, 0);

  return { total, stringified, count: (name: string) => census.counts.get(name) ?? 0 };
}

/** Оболочки полей формы: на нажатие в одном поле каждая из них, кроме самой правимой, остаётся нетронутой. */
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
    // сравнение пропсов идёт по содержимому без сериализации: на нажатие остаются только вызовы самого кода правки
    expect(run.stringified).toBeLessThanOrEqual(10);
  });

  it('имя поля блока: перерисовывается блок этого поля, остальные 40 блоков и 20 карточек - нет', async () => {
    await openBig();
    const name = screen.getAllByRole('textbox', { name: 'Field' })[3]!;

    press(name, 'warm-up one');
    press(name, 'warm-up two');

    const run = press(name, 'typed');

    expect(run.count('FieldBlock')).toBe(1);
    // 50 строк блока: перерисовывается строка с правимым полем (две записи на memo), остальные 49 - нет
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
    census.on = true;
    await user.click(screen.getByRole('button', { name: 'Add response' }));
    census.on = false;

    expect(census.counts.get('PartCards')).toBeGreaterThan(0);
    expect(census.counts.get('TextField')).toBeGreaterThan(0);
  });
});
