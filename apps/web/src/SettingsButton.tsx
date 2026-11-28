import { useState } from 'react';
import { MonitorIcon, MoonIcon, PaletteIcon, SettingsIcon, SunIcon } from 'lucide-react';
import { useDisplay } from '@clausto/viewport';
import { Button } from './components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from './components/ui/popover';
import { ToggleGroup, ToggleGroupItem } from './components/ui/toggle-group';
import { Swatches } from './DisplayPanel';
import { THEME_LABEL, type ThemeChoice, useTheme } from './theme';

const ICONS: Record<ThemeChoice, typeof SunIcon> = { light: SunIcon, dark: MoonIcon, system: MonitorIcon };

/** The gear in the top bar: light or dark theme, and the 3D view's background. */
export function SettingsButton() {
  const [open, setOpen] = useState(false);
  const choice = useTheme((t) => t.choice);
  const setChoice = useTheme((t) => t.setChoice);
  const background = useDisplay((d) => d.background);
  const setDisplay = useDisplay((d) => d.set);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Settings" id="settings-button" title="Settings: light or dark theme">
          <SettingsIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-72 gap-4" aria-label="Settings">
        <div className="grid gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Theme</span>
          <ToggleGroup type="single" value={choice} onValueChange={(v) => v && setChoice(v as ThemeChoice)} className="grid w-full grid-cols-3" aria-label="Theme" id="theme-choice">
            {(['light', 'dark', 'system'] as ThemeChoice[]).map((c) => {
              const Icon = ICONS[c];
              return (
                <ToggleGroupItem key={c} value={c} className="min-w-0 gap-1.5 px-1 text-xs" aria-label={`${THEME_LABEL[c]} theme`}>
                  <Icon className="size-3.5" /> {THEME_LABEL[c]}
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
          <span className="text-[11px] text-muted-foreground">System follows your computer's light or dark setting.</span>
        </div>
        <div className="grid gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">3D view background</span>
          <Swatches value={background} onPick={(c) => setDisplay({ background: c })} />
          <span className="text-[11px] text-muted-foreground">Follows the theme, unless you pick a colour of your own.</span>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="justify-start"
          onClick={() => {
            setOpen(false);
            window.dispatchEvent(new Event('clausto:display'));
          }}
        >
          <PaletteIcon /> Lighting, materials, colours…
        </Button>
        <span className="-mt-2 text-[11px] text-muted-foreground">Right-click the 3D view for these too.</span>
      </PopoverContent>
    </Popover>
  );
}
