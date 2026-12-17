import type { MediaStatus, ThemeMode } from '../types/anime';

export interface kaizokuPalette {
  mode: 'black' | 'dark' | 'light';
  isDark: boolean;
  background: string;
  foreground: string;
  card: string;
  cardForeground: string;
  popover: string;
  popoverForeground: string;
  panel: string;
  panelSection: string;
  secondary: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  border: string;
  input: string;
  primary: string;
  primaryForeground: string;
  destructive: string;
  chart2: string;
  chart4: string;
  navSelected: string;
  navSelectedText: string;
  glassFill: string;
  glassStroke: string;
  glassEdge: string;
  panelFill: string;
  panelFullGlassFill: string;
  blurTint: 'dark' | 'light';
  statusAiring: string;
  statusFinished: string;
  statusUpcoming: string;
  statusCancelled: string;
}

const LIGHT_PALETTE: kaizokuPalette = {
  mode: 'light',
  isDark: false,
  background: '#f5f5f5',
  foreground: '#222222',
  card: '#ffffff',
  cardForeground: '#222222',
  popover: '#fafafa',
  popoverForeground: '#222222',
  panel: '#f7f7f7',
  panelSection: '#ffffff',
  secondary: '#ebebeb',
  muted: '#e8e8e8',
  mutedForeground: '#595959',
  accent: '#e4e4e4',
  accentForeground: '#222222',
  border: '#d7d7d7',
  input: '#d7d7d7',
  primary: '#202020',
  primaryForeground: '#ffffff',
  destructive: '#ce2c31',
  chart2: '#2a7e3b',
  chart4: '#ab6400',
  navSelected: '#000000',
  navSelectedText: '#ffffff',
  glassFill: 'rgba(250, 250, 250, 0.72)',
  glassStroke: 'rgba(34, 34, 34, 0.13)',
  glassEdge: 'rgba(255, 255, 255, 0.72)',
  panelFill: 'rgba(255, 255, 255, 0.92)',
  panelFullGlassFill: 'rgba(116, 116, 116, 0.16)',
  blurTint: 'light',
  statusAiring: '#2a7e3b',
  statusFinished: '#0d74ce',
  statusUpcoming: '#ab6400',
  statusCancelled: '#ce2c31',
};

const DARK_PALETTE: kaizokuPalette = {
  mode: 'dark',
  isDark: true,
  background: '#1e1e1e',
  foreground: '#eeeeee',
  card: '#232323',
  cardForeground: '#eeeeee',
  popover: '#272727',
  popoverForeground: '#eeeeee',
  panel: '#1e1e1e',
  panelSection: '#232323',
  secondary: '#272727',
  muted: '#252525',
  mutedForeground: '#b4b4b4',
  accent: '#2e2e2e',
  accentForeground: '#eeeeee',
  border: '#3a3a3a',
  input: '#3a3a3a',
  primary: '#f5f5f5',
  primaryForeground: '#1e1e1e',
  destructive: '#ff9592',
  chart2: '#4ade80',
  chart4: '#fbbf24',
  navSelected: '#ffffff',
  navSelectedText: '#000000',
  glassFill: 'rgba(39, 39, 39, 0.68)',
  glassStroke: 'rgba(232, 232, 232, 0.13)',
  glassEdge: 'rgba(232, 232, 232, 0.10)',
  panelFill: 'rgba(35, 35, 35, 0.91)',
  panelFullGlassFill: 'rgba(116, 116, 116, 0.18)',
  blurTint: 'dark',
  statusAiring: '#aaff00',
  statusFinished: '#00aaff',
  statusUpcoming: '#ffa500',
  statusCancelled: '#ff3b30',
};

const BLACK_PALETTE: kaizokuPalette = {
  ...DARK_PALETTE,
  mode: 'black',
  isDark: true,
  background: '#080808',
  foreground: '#e8e8e8',
  card: '#181818',
  cardForeground: '#e8e8e8',
  popover: '#141414',
  popoverForeground: '#e8e8e8',
  panel: '#0e0e0e',
  panelSection: '#141414',
  secondary: '#141414',
  muted: '#161616',
  mutedForeground: '#a8a8a8',
  accent: '#222222',
  accentForeground: '#e8e8e8',
  border: 'rgba(245, 245, 245, 0.12)',
  input: 'rgba(245, 245, 245, 0.14)',
  primary: '#f5f5f5',
  primaryForeground: '#080808',
  glassFill: 'rgba(20, 20, 20, 0.72)',
  glassStroke: 'rgba(232, 232, 232, 0.12)',
  glassEdge: 'rgba(255, 255, 255, 0.08)',
  panelFill: 'rgba(20, 20, 20, 0.91)',
  panelFullGlassFill: 'rgba(116, 116, 116, 0.18)',
  blurTint: 'dark',
};

export const kaizoku_RADII = {
  radius: 12,
  control: 14,
  card: 18,
  panel: 22,
  dialog: 28,
  pill: 999,
} as const;

export function resolvekaizokuPalette(
  theme: ThemeMode,
  systemScheme: 'light' | 'dark' | null | undefined
): kaizokuPalette {
  const effective =
    theme === 'system' ? (systemScheme === 'light' ? 'light' : 'black') : theme;
  if (effective === 'light') return LIGHT_PALETTE;
  if (effective === 'dark') return DARK_PALETTE;
  return BLACK_PALETTE;
}

export function getStatusDotHex(
  status: MediaStatus | null | undefined,
  palette: kaizokuPalette
): string {
  switch (status) {
    case 'RELEASING':
      return palette.statusAiring;
    case 'FINISHED':
      return palette.statusFinished;
    case 'NOT_YET_RELEASED':
      return palette.statusUpcoming;
    case 'CANCELLED':
    case 'HIATUS':
      return palette.statusCancelled;
    default:
      return palette.mutedForeground;
  }
}
