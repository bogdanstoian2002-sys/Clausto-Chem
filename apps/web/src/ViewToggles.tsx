import { labelMode, showsNumbers, showsSymbols, useDisplay, useEditor } from '@clausto/viewport';
import { EyeIcon } from 'lucide-react';
import { DropdownMenuCheckboxItem, DropdownMenuItem, DropdownMenuShortcut } from './components/ui/dropdown-menu';

/** GaussView's View menu switches: what is drawn. Used in the View menu and the right-click menu; the menu stays open while ticking. */
export function ViewToggles() {
  const d = useDisplay();
  const anyHidden = useEditor((s) => s.mol.atoms.some((a) => a.hidden));
  const keep = (e: Event) => e.preventDefault();
  const sym = showsSymbols(d.labels);
  const num = showsNumbers(d.labels);
  return (
    <>
      <DropdownMenuCheckboxItem checked={!d.hidden.includes('H')} onCheckedChange={(on) => d.toggleElement('H', on)} onSelect={keep}>
        Hydrogens
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem
        checked={!d.hidden.includes('X')}
        onCheckedChange={(on) => {
          d.toggleElement('X', on);
          d.toggleElement('Bq', on);
        }}
        onSelect={keep}
      >
        Dummy atoms
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={d.bonds} onCheckedChange={(on) => d.set({ bonds: on })} onSelect={keep}>
        Bonds
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={sym} onCheckedChange={(on) => d.set({ labels: labelMode(on, num) })} onSelect={keep}>
        Symbols <span className="ml-auto pl-3 font-mono text-[11px] text-muted-foreground">C</span>
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={num} onCheckedChange={(on) => d.set({ labels: labelMode(sym, on) })} onSelect={keep}>
        Numbers <span className="ml-auto pl-3 font-mono text-[11px] text-muted-foreground">11</span>
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={d.axes} onCheckedChange={(on) => d.set({ axes: on })} onSelect={keep}>
        Cartesian axes
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem id="toggle-highlight" checked={d.highlight} onCheckedChange={(on) => d.set({ highlight: on })} onSelect={keep}>
        Selection highlight
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={d.measure} onCheckedChange={(on) => d.set({ measure: on })} onSelect={keep}>
        Measurements
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={d.hbonds} onCheckedChange={(on) => d.set({ hbonds: on })} onSelect={keep}>
        Hydrogen bonds <span className="ml-auto pl-3 font-mono text-[11px] text-muted-foreground">H···O</span>
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={d.stereo} onCheckedChange={(on) => d.set({ stereo: on })} onSelect={keep}>
        Stereo labels <span className="ml-auto pl-3 font-mono text-[11px] text-muted-foreground">R/S</span>
      </DropdownMenuCheckboxItem>
      {anyHidden && (
        <DropdownMenuItem onSelect={() => useEditor.getState().revealAll()}>
          <EyeIcon /> Show hidden atoms <DropdownMenuShortcut>Alt H</DropdownMenuShortcut>
        </DropdownMenuItem>
      )}
    </>
  );
}
