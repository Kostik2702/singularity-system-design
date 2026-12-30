import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { QueueMessageGroup } from '@/common/types/model/contracts/queue';
import { PickDialog } from './pick-dialog';

afterEach(cleanup);

const t = ((key: string) => key) as unknown as Translate;

function group(name: string) {
  return {
    key: { name, channel: 'ch' },
    sample: { edgeId: 'e', contractId: name },
  };
}

function open(names: string[]) {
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
}

describe('PickDialog', () => {
  it.each([1, 3])('%i foreign messages: only the list scrolls', (count) => {
    const body = open(['a', 'b', 'c'].slice(0, count));

    expect(body).not.toBe(screen.getByTestId('pick-message-dialog'));
    expect(body.className.split(' ')).toContain('overflow-y-auto');
    expect(body.contains(screen.getByRole('button', { name: 'queue.pickConfirm' }))).toBe(false);
  });

  it('with no foreign messages there is no wrapper: nothing to scroll', () => {
    expect(open([])).toBe(screen.getByTestId('pick-message-dialog'));
  });
});
