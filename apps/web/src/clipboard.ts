import { useEditor } from '@clausto/viewport';

/** Copy text; falls back to a hidden textarea where the clipboard API is blocked (some iframes). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** Copy and say so in the status bar ("Copied <what>"). */
export const copy = (text: string, what: string) => void copyText(text).then((ok) => useEditor.getState().say(ok ? `Copied ${what}` : 'Could not copy here'));
