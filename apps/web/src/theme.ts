import { create } from 'zustand';
import { useDisplay } from '@clausto/viewport';

/** The app's look: light, dark, or whatever the system uses. */
export type ThemeChoice = 'system' | 'light' | 'dark';
export const THEME_LABEL: Record<ThemeChoice, string> = { system: 'System', light: 'Light', dark: 'Dark' };

const KEY = 'clausto.theme.v1';
/** The 3D view's default background in each theme: switching the theme swaps one for the other, a picked colour stays. */
export const VIEW_BACKGROUND = { dark: '#14161b', light: '#f1f5f9' } as const;

function stored(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

const systemLight = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: light)').matches;

/** The theme in effect: the choice, or the system's when the choice is "system". */
export function resolveTheme(choice: ThemeChoice): 'light' | 'dark' {
  return choice === 'system' ? (systemLight() ? 'light' : 'dark') : choice;
}

function apply(choice: ThemeChoice) {
  const root = document.documentElement;
  if (choice === 'system') delete root.dataset.theme;
  else root.dataset.theme = choice;
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', resolveTheme(choice) === 'light' ? '#f7f7f8' : VIEW_BACKGROUND.dark);
}

/** Let the 3D view's background follow the theme, unless a colour of its own was picked. */
function followView(to: 'light' | 'dark') {
  const d = useDisplay.getState();
  const bg = d.background.toLowerCase();
  if (bg !== VIEW_BACKGROUND[to] && (bg === VIEW_BACKGROUND.dark || bg === VIEW_BACKGROUND.light)) d.set({ background: VIEW_BACKGROUND[to] });
}

interface ThemeState {
  choice: ThemeChoice;
  /** What is shown now (follows the system when the choice is "system"). */
  resolved: 'light' | 'dark';
  setChoice: (choice: ThemeChoice) => void;
}

export const useTheme = create<ThemeState>((set) => ({
  choice: stored(),
  resolved: resolveTheme(stored()),
  setChoice: (choice) => {
    const resolved = resolveTheme(choice);
    try {
      if (choice === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, choice);
    } catch {
      /* storage blocked: the choice lasts for this session */
    }
    apply(choice);
    followView(resolved);
    set({ choice, resolved });
  },
}));

/** Put the saved theme on the page before the first paint, and follow the system while the choice is "system". */
export function initTheme() {
  apply(useTheme.getState().choice);
  if (typeof matchMedia === 'undefined') return;
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (useTheme.getState().choice !== 'system') return;
    const now = resolveTheme('system');
    followView(now);
    useTheme.setState({ resolved: now });
  });
}
