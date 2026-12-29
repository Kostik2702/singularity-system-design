import { memo, type FunctionComponent, type KeyboardEvent } from 'react';
import type { WarningNoticesProps } from '../../common/types/features/contracts/edit-fields';
import type { ContractWarning } from '../../common/types/model/contracts/contract-form';
import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import { KEYBOARD_KEY } from '../../common/constants/shared/keyboard-key';
import { Notice } from '../../ui/components/notice';
import { warningText } from './detail-model';
import { pathKey } from './edit-support';
import { sameValue } from './same-value';

/**
 * `memo` с равенством по значению: пути, предупреждения и строки блока строятся заново на каждую отрисовку
 * родителя (разбор модели даёт новые объекты), а содержимое у них прежнее. Функции и команды - по ссылке.
 */
export function memoByValue<Props extends object>(Component: FunctionComponent<Props>) {
  return memo(Component, sameValue);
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
 * Зажатый Enter нажимает кнопку на каждом автоповторе. Кнопка «Удалить» может пережить удаление (следующая часть с тем
 * же id занимает ключ строки), поэтому автоповтор на ней ничего не делает: одно нажатие - не больше одной строки. То же
 * у «Добавить»: после удаления последней части фокус переходит на неё (SSD-808).
 */
export function noEnterRepeat(event: KeyboardEvent): void {
  if (event.repeat && event.key === KEYBOARD_KEY.enter) {
    event.preventDefault();
  }
}

export function rawOptions(values: readonly string[]) {
  return values.map((value) => ({ value, label: value }));
}

/** The attribute by which the field that gets the focus is found. */
export function focusMarkOf(isFirst: boolean): Partial<Record<'data-focus', string>> {
  return isFirst ? { 'data-focus': 'field' } : {};
}
