import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { initI18n } from '../../i18n';
import { LazyWindow } from './lazy-window';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

/** A code each read of which fails only when the test says so. */
function source() {
  const failures: (() => Promise<void>)[] = [];
  const load = () =>
    new Promise<string>((_resolve, reject) => {
      failures.push(() => act(async () => reject(new Error('no chunk'))));
    });

  async function fail(read: number) {
    const answer = failures[read];

    if (answer === undefined) {
      throw new Error(`no read ${read}`);
    }

    await answer();
  }

  return { load, fail };
}

function Screen({ load }: Pick<ReturnType<typeof source>, 'load'>) {
  const [isOpen, setOpen] = useState(false);

  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <LazyWindow open={isOpen} onClose={() => setOpen(false)} title="Export" load={load}>
        {(body) => <p>{body}</p>}
      </LazyWindow>
    </>
  );
}

it('a refusal of the closed opening does not stop the next one, which is still loading', async () => {
  const user = userEvent.setup();
  const { load, fail } = source();

  render(<Screen load={load} />);
  await user.click(screen.getByRole('button', { name: 'Open' }));
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'Open' }));
  await fail(0);

  expect(screen.queryByTestId('window-failed')).toBeNull();
  expect(screen.queryByTestId('window-pending')).not.toBeNull();
});
