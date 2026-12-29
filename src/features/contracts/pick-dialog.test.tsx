import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueMessageGroup } from '../../model';
import { PickDialog } from './pick-dialog';
import type { T } from './use-t';

afterEach(cleanup);

const t = ((key: string) => key) as unknown as T;

const group = (name: string) => ({
  key: { name, channel: 'ch' },
  sample: { edgeId: 'e', contractId: name },
});

const open = (names: string[]) => {
  render(
    <PickDialog
      groups={names.map(group) as unknown as QueueMessageGroup[]}
      queueName="Q"
      t={t}
      onConfirm={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  return screen.getByRole('radiogroup').parentElement!;
};

describe('PickDialog', () => {
  it.each([1, 3])('чужих сообщений %i: прокручивается только список', (n) => {
    const body = open(['a', 'b', 'c'].slice(0, n));

    expect(body).not.toBe(screen.getByTestId('pick-message-dialog'));
    expect(body.className.split(' ')).toContain('overflow-y-auto');
    expect(body.contains(screen.getByRole('button', { name: 'queue.pickConfirm' }))).toBe(false);
  });

  it('без чужих сообщений обёртки нет: прокручивать нечего', () => {
    expect(open([])).toBe(screen.getByTestId('pick-message-dialog'));
  });
});
