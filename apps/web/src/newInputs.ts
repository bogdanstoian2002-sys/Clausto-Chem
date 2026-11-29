import { useEditor } from '@clausto/viewport';
import type { NewInput } from './modeTools';

/** Open new inputs in their own tabs and show them in Build, ready to check and save. Returns the status line. */
export function openInputs(inputs: NewInput[]): string {
  const st = useEditor.getState();
  st.setMode(null);
  for (const x of inputs) st.load(x.mol, x.fileName, { replace: false });
  const line =
    inputs.length === 1
      ? `New input ${inputs[0].fileName}: ${inputs[0].what}. Check it, then save it (Ctrl+S) and run it.`
      : `New inputs ${inputs.map((x) => x.fileName).join(' and ')}: ${inputs[0].what.replace(/ forward| back/, ' both ways')}. Optimize both to see which minima this joins.`;
  st.say(line);
  window.dispatchEvent(new CustomEvent('clausto:panel', { detail: 'build' }));
  return line;
}
