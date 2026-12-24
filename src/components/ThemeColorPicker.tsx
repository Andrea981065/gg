import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Palette, Sparkles } from 'lucide-react';
import type { ThemePreference, TimeOfDayPhase } from '../types';
import { TIME_PHASE_META, TIME_PHASE_ORDER } from '../utils/timeTheme';

interface ThemeColorPickerProps {
  preference: ThemePreference;
  activePhase: TimeOfDayPhase;
  autoPhase: TimeOfDayPhase;
  language?: 'it' | 'en';
  variant?: 'header' | 'sheet';
  onChangePreference: (pref: ThemePreference) => void;
}

export const ThemeColorPicker: React.FC<ThemeColorPickerProps> = ({
  preference,
  activePhase,
  autoPhase,
  language = 'it',
  variant = 'header',
  onChangePreference,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const activeMeta = TIME_PHASE_META[activePhase];
  const autoMeta = TIME_PHASE_META[autoPhase];

  if (variant === 'sheet') {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <Palette className="w-3.5 h-3.5 theme-accent-text shrink-0" />
            <span>Colore &amp; Fascia Oraria</span>
          </span>
          <span className="text-[11px] font-medium theme-accent-text">
            {preference === 'auto'
              ? `Auto · ${autoMeta.colorNameIt}`
              : activeMeta.colorNameIt}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onChangePreference('auto')}
          className={`w-full min-h-[42px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 text-xs transition-colors ${
            preference === 'auto'
              ? 'theme-nav-active border-current'
              : 'surface-subtle theme-border text-slate-700 dark:text-slate-200'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="font-medium truncate">
              Automatico ({autoMeta.labelIt}: {autoMeta.colorNameIt})
            </span>
          </span>
          {preference === 'auto' && <Check className="w-3.5 h-3.5 shrink-0" />}
        </button>

        <div className="grid grid-cols-2 gap-2">
          {TIME_PHASE_ORDER.map((phase) => {
            const meta = TIME_PHASE_META[phase];
            const selected = preference === phase;
            return (
              <button
                key={phase}
                type="button"
                onClick={() => onChangePreference(phase)}
                className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-left flex items-center gap-2 text-xs transition-colors ${
                  selected
                    ? 'theme-nav-active border-current'
                    : 'surface-subtle theme-border text-slate-800 dark:text-slate-200'
                }`}
              >
                <span
                  className="w-5 h-5 rounded-md border border-black/15 shrink-0 flex items-center justify-center"
                  style={{
                    background: `linear-gradient(135deg, ${meta.canvasSwatchHex} 0%, ${meta.cardSwatchHex} 100%)`,
                  }}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold truncate">{meta.labelIt}</span>
                  <span className="block text-[10px] opacity-80 truncate">{meta.colorNameIt}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Scegli colore o fascia oraria automatica"
        title={
          preference === 'auto'
            ? `Colore automatico (${activeMeta.labelIt}: ${activeMeta.colorNameIt} · ${activeMeta.rangeLabel}). Clicca per scegliere il colore.`
            : `Colore fisso: ${activeMeta.colorNameIt}. Clicca per cambiare o tornare ad Automatico.`
        }
        className="inline-flex items-center gap-2 min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs surface-card theme-border border rounded-lg text-slate-800 dark:text-slate-100 hover:brightness-95 dark:hover:brightness-110 transition-all whitespace-nowrap shrink-0"
      >
        <span
          className="w-4 h-4 rounded-full border border-black/20 dark:border-white/25 shrink-0"
          style={{
            background: `linear-gradient(135deg, ${activeMeta.canvasSwatchHex} 0%, ${activeMeta.cardSwatchHex} 100%)`,
          }}
        />
        <span className="hidden sm:inline font-semibold">
          {language === 'it' ? activeMeta.colorNameIt : activeMeta.colorNameEn}
        </span>
        <span className="hidden lg:inline text-[11px] opacity-75">
          {preference === 'auto' ? '· Auto' : '· Fisso'}
        </span>
        <ChevronDown className="w-3.5 h-3.5 opacity-75 shrink-0" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-72 z-50 surface-card theme-border border rounded-xl p-2 shadow-xl space-y-1 text-xs"
        >
          <div className="px-2.5 py-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 border-b theme-border">
            <span>Colore Interfaccia</span>
            <span className="font-mono font-normal opacity-80">{autoMeta.rangeLabel}</span>
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onChangePreference('auto');
              setOpen(false);
            }}
            className={`w-full min-h-[42px] px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
              preference === 'auto'
                ? 'theme-nav-active'
                : 'text-slate-800 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Sparkles className="w-4 h-4 shrink-0" />
              <div className="min-w-0">
                <div className="font-semibold truncate">Automatico in base all&apos;ora</div>
                <div className="text-[11px] opacity-75 truncate">
                  Ora attiva: {autoMeta.labelIt} ({autoMeta.colorNameIt})
                </div>
              </div>
            </div>
            {preference === 'auto' && <Check className="w-4 h-4 shrink-0" />}
          </button>

          <div className="pt-1 border-t theme-border space-y-1">
            {TIME_PHASE_ORDER.map((phase) => {
              const meta = TIME_PHASE_META[phase];
              const selected = preference === phase;
              return (
                <button
                  key={phase}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onChangePreference(phase);
                    setOpen(false);
                  }}
                  className={`w-full min-h-[44px] px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2.5 transition-colors ${
                    selected
                      ? 'theme-nav-active'
                      : 'text-slate-800 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-6 h-6 rounded-md border border-black/20 dark:border-white/25 shrink-0"
                      style={{
                        background: `linear-gradient(135deg, ${meta.canvasSwatchHex} 0%, ${meta.cardSwatchHex} 100%)`,
                      }}
                    />
                    <div className="min-w-0">
                      <div className="font-semibold truncate">
                        {meta.labelIt} · {meta.colorNameIt}
                      </div>
                      <div className="text-[11px] opacity-75 truncate">
                        {meta.rangeLabel} · {meta.eyeNoteIt}
                      </div>
                    </div>
                  </div>
                  {selected && <Check className="w-4 h-4 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
