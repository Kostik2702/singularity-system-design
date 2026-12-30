// SSD-835 (tester), S-33: the code of the window does not come: its text stands as a yellow bar with a cross alone.
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PHRASE,
  TEXT,
  SCHEMA_X,
  barButton,
  barComes,
  barGoes,
  enter,
  is,
  learn,
  move,
  placed,
  ready,
  recorded,
  retitle,
  settle,
  shut,
  takeOut,
  titleOf,
  toContracts,
  toSheet,
} from './apart-room';

const refused = vi.hoisted(() => ({ times: 0 }));

vi.mock('@/features/editor/screen/saved-apart', () => {
  refused.times += 1;

  throw new Error('the chunk did not come');
});
afterEach(shut);

function told(): HTMLElement[] {
  return screen
    .queryAllByRole('status')
    .filter((one) => /Ваши правки сохранены отдельной схемой/.test(one.textContent!));
}

describe('S-33: the code of the window did not come', () => {
  it.each([
    ['opened and edited', false],
    ['not opened', true],
  ])('contracts %s', async (contracts, phrase) => {
    const { world, user, seen } = await enter();

    if (!phrase) {
      await toContracts();
      await ready();
      retitle('правлен');
      await toSheet(user);
      await is('saved');
    }

    await takeOut(world, SCHEMA_X);

    if (!phrase) {
      await toContracts();
      retitle('ещё');
      await toSheet(user);
    }

    const x = move();

    await placed(world, SCHEMA_X.file, x);
    await waitFor(() => expect(told()).toHaveLength(1));
    await settle();
    expect(refused.times).toBeGreaterThan(0);
    expect(told()[0]!.querySelector('span')!.textContent).toBe(
      TEXT.ru('Заказы') + (phrase ? ` ${PHRASE.ru}` : ''),
    );
    const buttons = within(told()[0]!).getAllByRole('button');

    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['Закрыть']);
    expect(screen.getByTestId('title-block')).toBeDefined();
    expect(seen.windows).toEqual([]);

    if (!phrase) {
      expect(await titleOf(world)).toBe('ещё');
    }

    const next = move();

    await placed(world, SCHEMA_X.file, next);
    await is('saved');
    await user.click(buttons[0]!);
    await settle();
    expect(told()).toEqual([]);
    await recorded(world);
  });

  it('the bar of the lost schema keeps its button, and it saves', async () => {
    const { world, user } = await enter({ autosave: false });

    await takeOut(world, SCHEMA_X);
    await learn(user);
    await barComes();
    await settle();
    await user.click(barButton());
    await barGoes();
    await recorded(world);
    expect(await world.has(SCHEMA_X.file)).toBe(true);
    await settle();
    expect(told()).toEqual([]);
  });
});
