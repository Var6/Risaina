/**
 * The classic (placeholder) template's six accent palettes. Light, like a printed card, whatever the
 * device's dark-mode setting. Every text colour passes WCAG AA (4.5:1) on every background it can sit
 * on, and the button borders reach 3:1; tests/templates.test.ts checks each pair.
 */
export interface ClassicPalette {
  /** Page background. */
  bg: string;
  /** Event cards. */
  surface: string;
  /** Soft panels (the guest note, "with you in spirit", button hover). */
  soft: string;
  /** The glow behind the names (the strongest tint of the hero gradient). */
  glow: string;
  /** Body text. */
  text: string;
  /** Secondary text. */
  muted: string;
  /** Small labels, dates, the ampersand. */
  accent: string;
  /** The names, links and filled buttons. */
  primary: string;
  /** Text on a filled button. */
  onPrimary: string;
  /** Hairlines (decorative). */
  border: string;
  /** Button and pill outlines. */
  borderStrong: string;
}

export const CLASSIC_PALETTES = {
  rose: {
    bg: '#fff8f6',
    surface: '#ffffff',
    soft: '#fcecec',
    glow: '#f8d9dd',
    text: '#3b1a24',
    muted: '#6c5158',
    accent: '#a3324f',
    primary: '#8a2945',
    onPrimary: '#ffffff',
    border: '#f0dcdf',
    borderStrong: '#b06f82',
  },
  marigold: {
    bg: '#fffaf1',
    surface: '#ffffff',
    soft: '#fdf0d8',
    glow: '#fbe2b0',
    text: '#36240a',
    muted: '#6a5638',
    accent: '#9a4f00',
    primary: '#7c3f00',
    onPrimary: '#ffffff',
    border: '#f1e2c4',
    borderStrong: '#a8773a',
  },
  emerald: {
    bg: '#f6fbf8',
    surface: '#ffffff',
    soft: '#e4f3ea',
    glow: '#c9e9d7',
    text: '#11291f',
    muted: '#4b6358',
    accent: '#0f6b4c',
    primary: '#0b553d',
    onPrimary: '#ffffff',
    border: '#d5e9de',
    borderStrong: '#5a9479',
  },
  royal: {
    bg: '#f7f8ff',
    surface: '#ffffff',
    soft: '#e8ecfb',
    glow: '#d3dbf7',
    text: '#151c3a',
    muted: '#4f5675',
    accent: '#2f4db3',
    primary: '#233b8f',
    onPrimary: '#ffffff',
    border: '#dde2f5',
    borderStrong: '#6f81c6',
  },
  plum: {
    bg: '#fcf7fb',
    surface: '#ffffff',
    soft: '#f3e6f1',
    glow: '#e9d1e5',
    text: '#2c1529',
    muted: '#634f60',
    accent: '#87397f',
    primary: '#682b62',
    onPrimary: '#ffffff',
    border: '#ecdbe9',
    borderStrong: '#a06f98',
  },
  slate: {
    bg: '#f7f8fa',
    surface: '#ffffff',
    soft: '#e9edf2',
    glow: '#d7dee8',
    text: '#1d2531',
    muted: '#4f5a69',
    accent: '#475569',
    primary: '#2f3b4d',
    onPrimary: '#ffffff',
    border: '#dde2e9',
    borderStrong: '#78849a',
  },
} as const satisfies Record<string, ClassicPalette>;

export type ClassicAccent = keyof typeof CLASSIC_PALETTES;

/** The palette as CSS custom properties on the template's root (the shared share bar and buttons follow them). */
export function paletteStyle(palette: ClassicPalette): Record<string, string> {
  return {
    '--bg': palette.bg,
    '--surface': palette.surface,
    '--surface-2': palette.soft,
    '--surface-3': palette.soft,
    '--text': palette.text,
    '--text-muted': palette.muted,
    '--primary': palette.primary,
    '--primary-hover': palette.text,
    '--on-primary': palette.onPrimary,
    '--accent': palette.accent,
    '--border': palette.border,
    '--border-strong': palette.borderStrong,
    '--focus': palette.primary,
    '--glow': palette.glow,
  };
}
