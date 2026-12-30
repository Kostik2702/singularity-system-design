import { describe, expect, it, vi } from 'vitest';
import type { DispatchResult } from '@/common/types/editor/store';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { ModelError } from '@/model/ops';
import { sampleSchema } from '@/model/fixtures';
import { createCommandRunner } from './command-runner';
import { createEditorStore } from './store';

const command: EditorCommand = { type: 'renameSchema', name: 'Renamed' };

describe('createCommandRunner', () => {
  it('calls dispatch with the command alone when there are no options', () => {
    const dispatch = vi.fn<(command: EditorCommand) => DispatchResult>(() => ({ ok: true }));

    createCommandRunner(dispatch, vi.fn())(command);
    expect(dispatch).toHaveBeenCalledOnce();
    expect(dispatch.mock.calls[0]).toHaveLength(1);
    expect(dispatch.mock.calls[0]?.[0]).toBe(command);
  });

  it('hands the options over to dispatch as they are', () => {
    const dispatch = vi.fn(() => ({ ok: true }) as DispatchResult);
    const run = createCommandRunner(dispatch, vi.fn());

    run(command, { isFromKeyboard: true });
    run(command, { gesture: 'g1' });
    expect(dispatch.mock.calls).toEqual([
      [command, { isFromKeyboard: true }],
      [command, { gesture: 'g1' }],
    ]);
  });

  it('returns true and tells nobody when the command is accepted', () => {
    const onRejected = vi.fn();
    const run = createCommandRunner(() => ({ ok: true }), onRejected);

    expect(run(command)).toBe(true);
    expect(onRejected).not.toHaveBeenCalled();
  });

  it('returns false and reports the error exactly once when the command is rejected', () => {
    const error = new ModelError('not_found', 'gone');
    const onRejected = vi.fn();
    const run = createCommandRunner(() => ({ ok: false, error }), onRejected);

    expect(run(command)).toBe(false);
    expect(run(command, { isFromKeyboard: true })).toBe(false);
    expect(onRejected).toHaveBeenCalledTimes(2);
    expect(onRejected).toHaveBeenNthCalledWith(1, error);
  });

  it('works on a real store: an accepted command changes it, a refused one reports and leaves it', () => {
    const store = createEditorStore(sampleSchema());
    const onRejected = vi.fn();
    const run = createCommandRunner(store.getState().dispatch, onRejected);

    expect(run(command)).toBe(true);
    expect(store.getState().schema.name).toBe('Renamed');
    expect(run({ type: 'removeNodes', ids: ['no_such_node'] })).toBe(false);
    expect(onRejected).toHaveBeenCalledOnce();
    expect(store.getState().schema.name).toBe('Renamed');
  });
});
