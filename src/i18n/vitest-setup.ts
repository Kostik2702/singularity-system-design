// The app loads ru and uk as separate chunks and switches only when they arrive; the tests switch the
// language without waiting, so both are registered in advance. Without a page too: some node-environment
// tests print the export in Russian. A setup file runs before the test file, so the translations are
// imported before a test can define a `window` that has no `location` (`tests/storage`).
import i18next from 'i18next';
import './i18n';
import ru from './locales/ru.json';
import uk from './locales/uk.json';

i18next.addResourceBundle('ru', 'translation', ru);
i18next.addResourceBundle('uk', 'translation', uk);
