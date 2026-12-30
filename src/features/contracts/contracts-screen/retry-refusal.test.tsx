import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectError } from '@/common/types/storage/projects/project';
import { mount } from '@/features/contracts/test-support';
import { blockedStore, confirmStartOver, readHost, tryAgain } from './testing/blocked-store';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const selection = { kind: 'edge', edgeId: 'e1' } as const;
const failure = 'Could not start over';
const lostSchema = 'the diagram was removed outside this window';

function panelText(): string | null {
  return screen.getByTestId('contracts-block-text').textContent;
}

async function startOverOnce(onStartOver: () => Promise<null>) {
  const user = userEvent.setup();
  const store = blockedStore();
  const host = readHost(store);

  mount(store, selection, { onRetry: host.onRetry, onStartOver });
  await confirmStartOver(user);

  return { user, host };
}

describe('a new attempt on a blocked file', () => {
  it('erases the earlier failure while "Start over" is running', async () => {
    const onStartOver = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockReturnValueOnce(new Promise(() => {}));
    const { user } = await startOverOnce(onStartOver);

    await waitFor(() => expect(panelText()).toContain(failure));
    await confirmStartOver(user);

    expect(panelText()).not.toContain(failure);
  });

  it('erases the earlier reason when the next "Start over" fails without one', async () => {
    const onStartOver = vi
      .fn()
      .mockImplementationOnce(async (told: (error: ProjectError) => void) => {
        told({ code: 'schema_not_found', isSchemaLost: true, path: 'schemas/a.contracts.json' });

        return null;
      })
      .mockResolvedValueOnce(null);
    const { user } = await startOverOnce(onStartOver);

    await waitFor(() => expect(panelText()).toContain(lostSchema));
    await confirmStartOver(user);

    await waitFor(() => expect(panelText()).toContain(failure));
    expect(panelText()).not.toContain(lostSchema);
  });

  it('erases the earlier failure on "Try again"', async () => {
    const { user, host } = await startOverOnce(vi.fn().mockResolvedValue(null));

    await waitFor(() => expect(panelText()).toContain(failure));
    await tryAgain(user);
    host.refuse();

    expect(panelText()).not.toContain(failure);
  });
});

describe('"Start over" while the file is being read again', () => {
  it('does not ask for confirmation', async () => {
    const user = userEvent.setup();
    const store = blockedStore();

    mount(store, selection, { onRetry: readHost(store).onRetry });
    await tryAgain(user);
    await user.click(screen.getByRole('button', { name: 'Start over' }));

    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
