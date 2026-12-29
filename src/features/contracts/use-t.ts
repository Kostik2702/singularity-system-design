import type { Translate } from '@/common/types/features/contracts/translate';
import { useTranslation, CONTRACTS_NS } from '@/i18n';

/** Some keys are built from data (sections, roles), so the key type is open.
 *  `keys-used.test.ts` checks that no key is missing. */
export function useT(): Translate {
  const { t } = useTranslation(CONTRACTS_NS, { useSuspense: false });

  return t as unknown as Translate;
}
