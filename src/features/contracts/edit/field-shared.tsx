import { memo, type FunctionComponent, type KeyboardEvent } from 'react';
import type { WarningNoticesProps } from '@/common/types/features/contracts/edit/edit-fields';
import type { ContractWarning } from '@/common/types/model/contracts/contract-form';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import { KEYBOARD_KEY } from '@/common/constants/shared/keyboard-key';
import { Notice } from '@/ui/components/notice';
import { warningText } from '@/features/contracts/detail/detail-model';
import { isSameValue } from '@/features/contracts/same-value';
import { pathKey } from './edit-support';

/**
 * Compares by value: every parent render builds new paths, warnings and rows with the same
 * content. Functions and commands are still compared by reference.
 */
export function memoByValue<Props extends object>(Component: FunctionComponent<Props>) {
  return memo(Component, isSameValue);
}

export const NO_WARNINGS: readonly ContractWarning[] = [];

export function warningsAt(warnings: readonly ContractWarning[], path: ContractPath) {
  if (warnings.length === 0) {
    return NO_WARNINGS;
  }

  const key = pathKey(path);

  return warnings.filter((warning) => pathKey(warning.path as ContractPath) === key);
}

export function WarningNotices({ warnings, t }: WarningNoticesProps) {
  if (warnings.length === 0) {
    return null;
  }

  return (
    <>
      {warnings.map((warning, i) => (
        <Notice key={`${warning.code}-${i}`} view="inline" tone="warning">
          {warningText(warning, t)}
        </Notice>
      ))}
    </>
  );
}

/**
 * A held Enter clicks on every auto-repeat. A Delete button can outlive its row (the next part
 * with the same id reuses the row key), and focus moves to Add after the last delete.
 * So one press acts only once.
 */
export function noEnterRepeat(event: KeyboardEvent): void {
  if (event.repeat && event.key === KEYBOARD_KEY.enter) {
    event.preventDefault();
  }
}

export function rawOptions(values: readonly string[]) {
  return values.map((value) => ({ value, label: value }));
}

export function focusMarkOf(isFirst: boolean): Partial<Record<'data-focus', string>> {
  return isFirst ? { 'data-focus': 'field' } : {};
}
