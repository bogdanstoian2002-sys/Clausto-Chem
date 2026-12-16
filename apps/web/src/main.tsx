import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { initTheme } from './theme';
import { initDevice } from './device';

initTheme();
// phone or computer: before the first render, so a phone never flashes the computer layout
initDevice();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Expose the editor store for scripting from the browser console and for end-to-end tests.
import { useEditor, setChemResourcesUrl } from '@clausto/viewport';
import oclResourcesUrl from 'ocl-resources.json?url';
import { useDraw } from './draw/store';
setChemResourcesUrl(oclResourcesUrl);
(window as unknown as { clausto: typeof useEditor }).clausto = useEditor;
(window as unknown as { claustoDraw: typeof useDraw }).claustoDraw = useDraw;

// Installable app: offline support when served over https (or localhost) as a top-level page, not in an iframe or preview.
const topLevel = (() => {
  try {
    return window.top === window;
  } catch {
    return false;
  }
})();
// Not in the desktop app: it already has everything offline, and its origin isn't https.
const desktop = '__TAURI__' in window || '__TAURI_INTERNALS__' in window;
if (import.meta.env.PROD && 'serviceWorker' in navigator && topLevel && !desktop && (location.protocol === 'https:' || location.hostname === 'localhost') && !/[?&]embed\b/.test(location.search)) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
