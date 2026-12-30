import { useEffect, useState } from 'react';
import { LANGUAGE } from '@/common/constants/shared/language';
import { CONTRACTS_NAMESPACE, ensureContractsNamespace, i18n } from '@/i18n';

export function useIsNamespaceReady(): boolean {
  const [isReady, setReady] = useState(false);

  useEffect(() => {
    let isAlive = true;

    function show(): void {
      if (isAlive) {
        setReady(true);
      }
    }

    ensureContractsNamespace().then(show, (reason: unknown) => {
      console.error(`Contracts translation "${i18n.language}" is not loaded`, reason);

      // English stands in for the file that did not come; without it the view stays empty.
      if (i18n.hasResourceBundle(LANGUAGE.en, CONTRACTS_NAMESPACE)) {
        show();
      }
    });

    return () => {
      isAlive = false;
    };
  }, []);

  return isReady;
}
