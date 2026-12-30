import { expect } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { ContractAddress } from '@/common/types/editor/contract-commands';

export function send(store: EditorStore, command: EditorCommand) {
  return store.getState().dispatch(command);
}

export function run(store: EditorStore, command: EditorCommand) {
  expect(send(store, command)).toEqual({ ok: true });
}

export function setValue(
  { edgeId, contractId }: ContractAddress,
  path: ContractPath,
  value: unknown,
): EditorCommand {
  return { type: 'setContractValue', edgeId, contractId, path, value };
}
