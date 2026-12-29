import { useEffect, useState } from 'react';
import { LANGUAGE } from '../../../common/constants/shared/language';
import { CONTRACTS_NS, ensureContractsNamespace, i18n } from '../../../i18n';

/** True once the strings of the view are there, its own or the English ones. */
export function useNamespace(): boolean {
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

      // the English strings stand in for the file that did not come (SSD-900); without them the view stays empty
      if (i18n.hasResourceBundle(LANGUAGE.en, CONTRACTS_NS)) {
        show();
      }
    });

    return () => {
      isAlive = false;
    };
  }, []);

  return isReady;
}
