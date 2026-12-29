import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { APP_VIEW } from '../common/constants/app/app-view';
import { detectLanguage, setLanguage, STARTUP_LIMIT_MS } from '../i18n';
import { App } from './App';
import { installForeignDropGuard } from './foreign-drop';
import { isTauri } from './platform';
import { selectView } from './select-view';
import { installSystemMenuGuard } from './system-menu';
import './styles.css';

// Галерея дизайн-системы — страница разработки (`?gallery`): свой чанк, обычный запуск его не грузит.
const Gallery = lazy(() => import('../ui/gallery'));

const root = document.getElementById('root');

if (!root) {
  throw new Error('Root element #root not found');
}

// Everywhere, the browser included, and before anything is drawn: a dropped file must not replace the app.
installForeignDropGuard();

// The built app only, and before anything is drawn. A developer and a browser keep the whole menu.
if (isTauri() && !import.meta.env.DEV) {
  installSystemMenuGuard();
}

function rootView() {
  if (selectView(window.location.search) === APP_VIEW.gallery) {
    return (
      <Suspense fallback={null}>
        <Gallery />
      </Suspense>
    );
  }

  return <App />;
}

// The page stays blank until the strings of the system language are here, so that English never flashes
// first. `then`, not a top-level await: a chunk that imports from this one would wait for it forever.
void setLanguage(detectLanguage(), STARTUP_LIMIT_MS).then(() => {
  createRoot(root).render(<StrictMode>{rootView()}</StrictMode>);
});
