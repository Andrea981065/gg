import type { ThemePreference, TimeOfDayPhase } from '../types';

export interface TimePhaseMeta {
  phase: TimeOfDayPhase;
  labelIt: string;
  labelEn: string;
  colorNameIt: string;
  colorNameEn: string;
  eyeNoteIt: string;
  rangeLabel: string;
  shouldUseDark: boolean;
  canvasSwatchHex: string;
  cardSwatchHex: string;
  accentHex: string;
  accentSecondaryHex: string;
}

export const THEME_PREFERENCE_STORAGE_KEY = 'leadatlas_theme_preference_v1';

export const TIME_PHASE_ORDER: TimeOfDayPhase[] = [
  'morning',
  'afternoon',
  'evening',
  'night',
];

export const TIME_PHASE_META: Record<TimeOfDayPhase, TimePhaseMeta> = {
  morning: {
    phase: 'morning',
    labelIt: 'Mattina',
    labelEn: 'Morning',
    colorNameIt: 'Giallo Oro',
    colorNameEn: 'Warm Gold',
    eyeNoteIt: 'Sfumatura calda solare anti-abbagliamento',
    rangeLabel: '06:00–11:59',
    shouldUseDark: false,
    canvasSwatchHex: '#FEF9C3',
    cardSwatchHex: '#F6B93B',
    accentHex: '#B45309',
    accentSecondaryHex: '#047857',
  },
  afternoon: {
    phase: 'afternoon',
    labelIt: 'Pomeriggio',
    labelEn: 'Afternoon',
    colorNameIt: 'Verde Smeraldo',
    colorNameEn: 'Emerald Green',
    eyeNoteIt: 'Sfumatura verde riposante (555 nm)',
    rangeLabel: '12:00–17:59',
    shouldUseDark: false,
    canvasSwatchHex: '#ECFDF5',
    cardSwatchHex: '#34D399',
    accentHex: '#047857',
    accentSecondaryHex: '#0F766E',
  },
  evening: {
    phase: 'evening',
    labelIt: 'Sera',
    labelEn: 'Evening',
    colorNameIt: 'Ambra Tramonto',
    colorNameEn: 'Warm Amber',
    eyeNoteIt: 'Sfumatura calda senza luce blu',
    rangeLabel: '18:00–21:29',
    shouldUseDark: true,
    canvasSwatchHex: '#1A0E06',
    cardSwatchHex: '#D97706',
    accentHex: '#F59E0B',
    accentSecondaryHex: '#FB923C',
  },
  night: {
    phase: 'night',
    labelIt: 'Notte',
    labelEn: 'Night',
    colorNameIt: 'Blu Notte',
    colorNameEn: 'Midnight Blue',
    eyeNoteIt: 'Sfumatura blu cobalto anti-riverbero',
    rangeLabel: '21:30–05:59',
    shouldUseDark: true,
    canvasSwatchHex: '#030816',
    cardSwatchHex: '#1D4ED8',
    accentHex: '#38BDF8',
    accentSecondaryHex: '#10B981',
  },
};

export function getTimeOfDayPhase(date: Date = new Date()): TimeOfDayPhase {
  const mins = date.getHours() * 60 + date.getMinutes();
  if (mins >= 6 * 60 && mins < 12 * 60) return 'morning';
  if (mins >= 12 * 60 && mins < 18 * 60) return 'afternoon';
  if (mins >= 18 * 60 && mins < 21 * 60 + 30) return 'evening';
  return 'night';
}

export function resolveThemePhase(
  preference: ThemePreference,
  autoPhase: TimeOfDayPhase
): TimeOfDayPhase {
  return preference === 'auto' ? autoPhase : preference;
}

export function readStoredThemePreference(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(THEME_PREFERENCE_STORAGE_KEY);
    if (
      raw === 'auto' ||
      raw === 'morning' ||
      raw === 'afternoon' ||
      raw === 'evening' ||
      raw === 'night'
    ) {
      return raw;
    }
  } catch {
    // ignore storage restriction
  }
  return 'auto';
}

export function saveStoredThemePreference(pref: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_PREFERENCE_STORAGE_KEY, pref);
  } catch {
    // ignore storage restriction
  }
}

export function formatEur(value: number, compactZeroDecimals = true): string {
  const safe = Number.isFinite(value) ? value : 0;
  const hasDecimals = Math.abs(safe - Math.round(safe)) >= 0.005;
  return `${safe.toLocaleString('it-IT', {
    minimumFractionDigits: hasDecimals || !compactZeroDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  })} €`;
}
