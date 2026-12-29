import { memo, type FunctionComponent, type KeyboardEvent, type ReactNode } from 'react';
import type {
  FieldViewProps,
  WarningNoticesProps,
} from '../../common/types/features/contracts/edit-fields';
import type { ContractWarning } from '../../common/types/model/contracts/contract-form';
import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import { KEYBOARD_KEY } from '../../common/constants/shared/keyboard-key';
import { Notice } from '../../ui/components/notice';
import { warningText } from './detail-model';
import { useEditCommands, useEditSelect } from './edit-context';
import { pathKey } from './edit-support';
import { sameValue } from './same-value';

/**
 * `memo` с равенством по значению: пути, предупреждения и строки блока строятся заново на каждую отрисовку
 * родителя (разбор модели даёт новые объекты), а содержимое у них прежнее. Функции и команды - по ссылке.
 */
export function memoByValue<P extends object>(Component: FunctionComponent<P>) {
  return memo(Component, sameValue);
}

export const NO_WARNINGS: readonly ContractWarning[] = [];

export const warningsAt = (warnings: readonly ContractWarning[], path: ContractPath) => {
  if (warnings.length === 0) {
    return NO_WARNINGS;
  }

  const key = pathKey(path);

  return warnings.filter((warning) => pathKey(warning.path as ContractPath) === key);
};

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

/** Проверки модели под своим полем: предупреждения, ничего не блокируют (FR-34, ОВ-16). */
export function FieldWarnings({ path }: Pick<FieldViewProps, 'path'>): ReactNode {
  const warnings = useEditSelect((data) => warningsAt(data.warnings, path));
  const { t } = useEditCommands();

  return <WarningNotices warnings={warnings} t={t} />;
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

export const rawOptions = (values: readonly string[]) =>
  values.map((value) => ({ value, label: value }));
