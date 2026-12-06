import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Gallery from '../ui/gallery';
import { App } from './App';
import { selectView } from './select-view';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

createRoot(root).render(
  <StrictMode>
    {selectView(window.location.search) === 'gallery' ? <Gallery /> : <App />}
  </StrictMode>,
);
