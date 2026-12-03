import { useState } from 'react';
import { LaptopIcon, MonitorIcon, MoonIcon, PaletteIcon, SettingsIcon, SmartphoneIcon, SparklesIcon, SunIcon } from 'lucide-react';
import { useDisplay } from '@clausto/viewport';
import { Button } from './components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from './components/ui/popover';
import { ToggleGroup, ToggleGroupItem } from './components/ui/toggle-group';
import { Swatches } from './DisplayPanel';
import { THEME_LABEL, type ThemeChoice, useTheme } from './theme';
import { LAYOUT_LABEL, type LayoutChoice, useDevice } from './device';

const ICONS: Record<ThemeChoice, typeof SunIcon> = { light: SunIcon, dark: MoonIcon, system: MonitorIcon };
const LAYOUT_ICONS: Record<LayoutChoice, typeof SunIcon> = { auto: SparklesIcon, phone: SmartphoneIcon, computer: LaptopIcon };

/** The gear in the top bar: light or dark theme, phone or computer layout, and the 3D view's background. */
export function SettingsButton() {
  const [open, setOpen] = useState(false);
  const choice = useTheme((t) => t.choice);
  const setChoice = useTheme((t) => t.setChoice);
  const background = useDisplay((d) => d.background);
  const setDisplay = useDisplay((d) => d.set);
  const layout = useDevice((s) => s.choice);
  const setLayout = useDevice((s) => s.setChoice);
  const phone = useDevice((s) => s.phone);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Settings" id="settings-button" title="Settings: theme, layout (phone or computer), view background">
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
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Layout</span>
          <ToggleGroup type="single" value={layout} onValueChange={(v) => v && setLayout(v as LayoutChoice)} className="grid w-full grid-cols-3" aria-label="Layout" id="layout-choice">
            {(['auto', 'phone', 'computer'] as LayoutChoice[]).map((c) => {
              const Icon = LAYOUT_ICONS[c];
              return (
                <ToggleGroupItem key={c} value={c} className="min-w-0 gap-1.5 px-1 text-xs" aria-label={`${LAYOUT_LABEL[c]} layout`}>
                  <Icon className="size-3.5" /> {LAYOUT_LABEL[c]}
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
          <span className="text-[11px] text-muted-foreground" id="layout-note">
            {layout === 'auto' ? `Automatic spots a phone by its screen${phone ? ': this is one.' : '.'} Narrow windows always get the phone layout.` : `${LAYOUT_LABEL[layout]} layout, chosen by you.`}
          </span>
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
