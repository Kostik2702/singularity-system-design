import { act, screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import type { ContractsBlock, EditorStore } from '../../../common/types/editor/store';
import { CONTRACTS_LOAD_RESULT } from '../../../common/constants/editor/contracts-load-result';
import { CONTRACTS_READ_FAILURE } from '../../../common/constants/editor/contracts-read-failure';
import { emptyContractsFile } from '../../../model';
import { http, newStore, webApi } from '../test-support';

/** A new object each time: the screen tells a new refusal from the one it has seen by identity. */
export function corruptBlock(): ContractsBlock {
  return { code: CONTRACTS_READ_FAILURE.corrupt, path: 'schemas/a.contracts.json' };
}

export function blockedStore(): EditorStore {
  const [nodes, edges] = webApi();

  return newStore([...nodes], [...edges], corruptBlock());
}

/** The host of "Try again": it starts a read and leaves it running until the test settles it. */
export function readHost(store: EditorStore) {
  let token = 0;

  function onRetry(): void {
    token = store.getState().beginContractsLoad();
  }

  function refuse(): void {
    store
      .getState()
      .settleContractsLoad(token, { kind: CONTRACTS_LOAD_RESULT.blocked, block: corruptBlock() });
  }

  function succeed(): void {
    const doc = { ...emptyContractsFile('sch_1'), edges: { e1: [http('c1')] } };

    store.getState().settleContractsLoad(token, { kind: CONTRACTS_LOAD_RESULT.doc, doc });
  }

  return { onRetry, refuse: () => act(refuse), succeed: () => act(succeed) };
}

export async function tryAgain(user: UserEvent): Promise<void> {
  await user.click(await screen.findByRole('button', { name: 'Try again' }));
}

export async function confirmStartOver(user: UserEvent): Promise<void> {
  await user.click(await screen.findByRole('button', { name: 'Start over' }));
  const dialog = await screen.findByRole('dialog');

  await user.click(within(dialog).getByRole('button', { name: 'Start over' }));
}

/** A focus target outside the view: it survives whatever the view redraws. */
export function focusOutside(): HTMLButtonElement {
  const outside = document.body.appendChild(document.createElement('button'));

  outside.focus();

  return outside;
}
