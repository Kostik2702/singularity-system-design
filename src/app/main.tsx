import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { selectView } from './select-view';
import './styles.css';

// Галерея дизайн-системы — страница разработки (`?gallery`): свой чанк, обычный запуск его не грузит.
const Gallery = lazy(() => import('../ui/gallery'));

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

createRoot(root).render(
  <StrictMode>
    {selectView(window.location.search) === 'gallery' ? (
      <Suspense fallback={null}>
        <Gallery />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
