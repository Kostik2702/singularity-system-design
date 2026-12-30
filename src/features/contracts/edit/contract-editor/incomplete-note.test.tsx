import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractEditorProps } from '@/common/types/features/contracts/edit/contract-editor';
import { ContractEditor } from './contract-editor';

// Only the note about the missing parts is under test, so the form and its context are stubbed
vi.mock('@/features/contracts/edit/edit-context', () => ({
  useEditCommands: () => ({
    t: (key: string, values?: { what: string }) =>
      values === undefined ? key : `${key}: ${values.what}`,
  }),
}));
vi.mock('./form-editors', () => ({ FORM_EDITORS: { grpc: () => null, http: () => null } }));

afterEach(cleanup);

/** Draws the editor with the first props, then with the next ones, and returns the note. */
function noteAfter(first: ContractEditorProps, next: ContractEditorProps): string | null {
  const { rerender } = render(<ContractEditor {...first} />);

  rerender(<ContractEditor {...next} />);

  return screen.getByTestId('contract-editor').textContent;
}

describe('the note about the missing parts', () => {
  it('drops a part that is filled in', () => {
    const note = noteAfter(
      { form: 'grpc', missing: ['service', 'method'] },
      { form: 'grpc', missing: ['service'] },
    );

    expect(note).toBe('incompleteNote: form.service');
  });

  it('names the other part when as many are missing as before', () => {
    const note = noteAfter(
      { form: 'grpc', missing: ['service'] },
      { form: 'grpc', missing: ['method'] },
    );

    expect(note).toBe('incompleteNote: form.rpcmethod');
  });
});
