import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Expose the editor store for scripting from the browser console and for end-to-end tests.
import { useEditor, setChemResourcesUrl } from '@clausto/viewport';
import oclResourcesUrl from 'ocl-resources.json?url';
setChemResourcesUrl(oclResourcesUrl);
(window as unknown as { clausto: typeof useEditor }).clausto = useEditor;
