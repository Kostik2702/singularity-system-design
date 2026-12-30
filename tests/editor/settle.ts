import { act } from '@testing-library/react';
import { calm } from './reopen/support';

export function settleScreen() {
  return act(() => calm());
}
