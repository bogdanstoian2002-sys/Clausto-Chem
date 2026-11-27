import { useEditor } from '@clausto/viewport';
import { tauri } from './desktop';

/** Edits not yet saved to a structure file (an empty workspace has nothing to lose). */
const hasUnsaved = () => {
  const s = useEditor.getState();
  return s.unsaved && s.mol.atoms.length > 0;
};

/**
 * Keep the window title on the open file (with • while it has unsaved edits) and ask before closing
 * the tab or window then. The desktop app does the asking itself: the page tells it the state.
 */
export function watchUnsaved(): () => void {
  const onUnload = (e: BeforeUnloadEvent) => {
    if (!hasUnsaved()) return;
    e.preventDefault();
    e.returnValue = '';
  };
  let last = '';
  const update = () => {
    const unsaved = hasUnsaved();
    const title = `${unsaved ? '• ' : ''}${useEditor.getState().fileName} – Clausto`;
    if (title === last) return;
    last = title;
    document.title = title;
    tauri()?.core.invoke('set_document', { title, unsaved }).catch(() => {});
  };
  update();
  const stop = useEditor.subscribe(update);
  window.addEventListener('beforeunload', onUnload);
  return () => {
    stop();
    window.removeEventListener('beforeunload', onUnload);
  };
}
