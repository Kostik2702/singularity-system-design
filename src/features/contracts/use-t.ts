import { useTranslation, CONTRACTS_NS } from '../../i18n';

export type T = (key: string, options?: Record<string, unknown>) => string;

/**
 * Перевод пространства `contracts`. Ключи таблиц (разделы формы, роли) строятся из данных, поэтому тип
 * ключа свободный; полноту проверяет тест `keys-used.test.ts` по исходникам и по файлам языков.
 */
export function useT(): T {
  const { t } = useTranslation(CONTRACTS_NS, { useSuspense: false });

  return t as unknown as T;
}
