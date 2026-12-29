import type { Translate } from '../../common/types/features/contracts/translate';
import { useTranslation, CONTRACTS_NS } from '../../i18n';

/**
 * Перевод пространства `contracts`. Ключи таблиц (разделы формы, роли) строятся из данных, поэтому тип
 * ключа свободный; полноту проверяет тест `keys-used.test.ts` по исходникам и по файлам языков.
 */
export function useT(): Translate {
  const { t } = useTranslation(CONTRACTS_NS, { useSuspense: false });

  return t as unknown as Translate;
}
