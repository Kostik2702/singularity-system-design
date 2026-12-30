// The app waits for the ru and uk chunks, tests switch without waiting: both are registered here,
// also without a page, for node-environment tests. A setup file imports them before a test can
// define a `window` that has no `location` (`tests/storage`).
import { configure } from '@testing-library/dom';
import i18next from 'i18next';
import { LANGUAGE } from '@/common/constants/shared/language';
import { I18N_NAMESPACE } from '@/common/constants/i18n/i18n-namespace';
import './i18n';
import ru from './locales/ru.json';
import uk from './locales/uk.json';

// The first import of a lazy part of the screen in a fresh worker outlasts the default second on a busy machine.
// Taken from the DOM package: the React one, loaded here, would come before a test can replace React.
const ASYNC_WAIT_LIMIT_MS = 5000;

configure({ asyncUtilTimeout: ASYNC_WAIT_LIMIT_MS });

i18next.addResourceBundle(LANGUAGE.ru, I18N_NAMESPACE.translation, ru);
i18next.addResourceBundle(LANGUAGE.uk, I18N_NAMESPACE.translation, uk);
