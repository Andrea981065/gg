import React, { useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { LEGAL_DOCUMENTS, type LegalDocId } from '../data/legalDocs';
import type { ThemePreference, TimeOfDayPhase } from '../types';
import { ThemeColorPicker } from './ThemeColorPicker';

interface LandingHomeProps {
  themePreference: ThemePreference;
  activePhase: TimeOfDayPhase;
  autoPhase: TimeOfDayPhase;
  onChangeThemePreference: (pref: ThemePreference) => void;
  onEnterLogin: () => void;
  onOpenLegalDoc: (docId: LegalDocId) => void;
  onResetCookieConsent: () => void;
}

interface PhaseVisualConfig {
  isDark: boolean;
  bgBase: string;
  bgGradient: string;
  orbA: string;
  orbB: string;
  orbCenter: string;
  ringOuter: string;
  ringInner: string;
  titleGradient: string;
  topBtnClass: string;
  ctaShadowClass: string;
  subtitleClass: string;
  metaClass: string;
  footerClass: string;
  prefLinkClass: string;
}

const PHASE_VISUALS: Record<TimeOfDayPhase, PhaseVisualConfig> = {
  morning: {
    isDark: false,
    bgBase: 'bg-[#fef9e7] text-slate-900',
    bgGradient: 'bg-gradient-to-br from-[#fefce8] via-[#fde68a] to-[#f6c453]',
    orbA: 'bg-amber-300/45',
    orbB: 'bg-orange-400/28',
    orbCenter: 'bg-yellow-200/50',
    ringOuter: 'border-amber-900/12',
    ringInner: 'border-amber-800/15',
    titleGradient: 'linear-gradient(120deg, #451a03 0%, #b45309 45%, #d97706 78%, #92400e 100%)',
    topBtnClass: 'border-amber-800/25 text-amber-950 bg-white/55 hover:bg-white/85',
    ctaShadowClass: 'shadow-amber-700/25',
    subtitleClass: 'text-amber-950/85',
    metaClass: 'text-amber-900/75',
    footerClass: 'border-amber-900/12 text-amber-950/75',
    prefLinkClass: 'text-amber-800',
  },
  afternoon: {
    isDark: false,
    bgBase: 'bg-[#ecfdf5] text-slate-900',
    bgGradient: 'bg-gradient-to-br from-[#f0fdf4] via-[#a7f3d0] to-[#34d399]',
    orbA: 'bg-emerald-300/40',
    orbB: 'bg-teal-400/30',
    orbCenter: 'bg-emerald-200/45',
    ringOuter: 'border-emerald-950/12',
    ringInner: 'border-emerald-900/14',
    titleGradient: 'linear-gradient(120deg, #064e3b 0%, #047857 44%, #0f766e 76%, #059669 100%)',
    topBtnClass: 'border-emerald-800/25 text-emerald-950 bg-white/55 hover:bg-white/85',
    ctaShadowClass: 'shadow-emerald-800/25',
    subtitleClass: 'text-emerald-950/85',
    metaClass: 'text-emerald-900/75',
    footerClass: 'border-emerald-950/12 text-emerald-950/75',
    prefLinkClass: 'text-emerald-800',
  },
  evening: {
    isDark: true,
    bgBase: 'bg-[#1a0e06] text-amber-50',
    bgGradient: 'bg-gradient-to-br from-[#160b04] via-[#3a1d0b] to-[#5c280b]',
    orbA: 'bg-amber-500/24',
    orbB: 'bg-orange-600/26',
    orbCenter: 'bg-amber-400/16',
    ringOuter: 'border-amber-300/14',
    ringInner: 'border-amber-200/18',
    titleGradient: 'linear-gradient(120deg, #fffbeb 0%, #fcd34d 40%, #f59e0b 68%, #fb923c 100%)',
    topBtnClass: 'border-amber-300/35 text-amber-100 bg-amber-500/15 hover:bg-amber-500/25',
    ctaShadowClass: 'shadow-amber-900/45',
    subtitleClass: 'text-amber-100/90',
    metaClass: 'text-amber-200/75',
    footerClass: 'border-amber-300/18 text-amber-100/80',
    prefLinkClass: 'text-amber-300',
  },
  night: {
    isDark: true,
    bgBase: 'bg-[#050f24] text-slate-100',
    bgGradient: 'bg-gradient-to-br from-[#040c1f] via-[#0a214b] to-[#0f3a7a]',
    orbA: 'bg-sky-500/25',
    orbB: 'bg-blue-600/30',
    orbCenter: 'bg-cyan-400/18',
    ringOuter: 'border-sky-300/12',
    ringInner: 'border-sky-200/16',
    titleGradient: 'linear-gradient(120deg, #ffffff 0%, #7dd3fc 38%, #38bdf8 62%, #60a5fa 100%)',
    topBtnClass: 'border-sky-300/35 text-sky-100 bg-sky-500/15 hover:bg-sky-500/25',
    ctaShadowClass: 'shadow-sky-900/45',
    subtitleClass: 'text-slate-200/95',
    metaClass: 'text-sky-200/75',
    footerClass: 'border-sky-300/15 text-slate-300/80',
    prefLinkClass: 'text-sky-300',
  },
};

export const LandingHome: React.FC<LandingHomeProps> = ({
  themePreference,
  activePhase,
  autoPhase,
  onChangeThemePreference,
  onEnterLogin,
  onOpenLegalDoc,
  onResetCookieConsent,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number; active: boolean }>({
    x: 50,
    y: 50,
    active: false,
  });

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
    setPointer({ x, y, active: true });
  };

  const handlePointerLeave = () => {
    setPointer({ x: 50, y: 50, active: false });
  };

  const visual = PHASE_VISUALS[activePhase];
  const tiltX = pointer.active ? (50 - pointer.y) / 10 : 0;
  const tiltY = pointer.active ? (pointer.x - 50) / 10 : 0;
  const shiftX = pointer.active ? (pointer.x - 50) * 0.45 : 0;
  const shiftY = pointer.active ? (pointer.y - 50) * 0.45 : 0;
  const ctaShiftX = pointer.active ? (pointer.x - 50) * 0.14 : 0;
  const ctaShiftY = pointer.active ? (pointer.y - 50) * 0.14 : 0;

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={`min-h-screen flex flex-col relative overflow-hidden select-none transition-colors duration-300 ${visual.bgBase}`}
    >
      {/* Fluid Ambient Theme Layers (compositor-only transforms) */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className={`absolute inset-0 transition-colors duration-300 ${visual.bgGradient}`} />
        <div
          className={`atlas-orb-a absolute -top-28 -left-24 w-[52vw] h-[52vw] max-w-[680px] max-h-[680px] rounded-full blur-3xl transition-colors duration-300 ${visual.orbA}`}
        />
        <div
          className={`atlas-orb-b absolute -bottom-32 -right-20 w-[56vw] h-[56vw] max-w-[720px] max-h-[720px] rounded-full blur-3xl transition-colors duration-300 ${visual.orbB}`}
        />
        <div
          className="absolute inset-0 transition-transform duration-300 ease-out will-change-transform"
          style={{
            transform: `translate3d(${shiftX.toFixed(1)}px, ${shiftY.toFixed(1)}px, 0)`,
          }}
        >
          <div
            className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[540px] h-[540px] rounded-full blur-3xl transition-colors duration-300 ${visual.orbCenter}`}
          />
        </div>
        {/* Subtle geometric orbital rings reacting softly to cursor */}
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 transition-transform duration-500 ease-out will-change-transform"
          style={{
            transform: `translate3d(${(shiftX * 0.35).toFixed(1)}px, ${(shiftY * 0.35).toFixed(1)}px, 0)`,
          }}
        >
          <div
            className={`w-[540px] h-[540px] sm:w-[680px] sm:h-[680px] rounded-full border transition-colors duration-300 ${visual.ringOuter}`}
          />
        </div>
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 transition-transform duration-700 ease-out will-change-transform"
          style={{
            transform: `translate3d(${(-shiftX * 0.28).toFixed(1)}px, ${(-shiftY * 0.28).toFixed(1)}px, 0)`,
          }}
        >
          <div
            className={`w-[360px] h-[360px] sm:w-[460px] sm:h-[460px] rounded-full border transition-colors duration-300 ${visual.ringInner}`}
          />
        </div>
      </div>

      {/* Minimal Top Bar */}
      <header className="relative z-20 w-full">
        <div className="max-w-6xl mx-auto h-16 px-5 sm:px-8 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onEnterLogin}
            className="text-base sm:text-lg font-bold font-display tracking-tight whitespace-nowrap shrink-0 hover:opacity-80 transition-opacity"
          >
            LeadAtlas Zero
          </button>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeColorPicker
              preference={themePreference}
              activePhase={activePhase}
              autoPhase={autoPhase}
              onChangePreference={onChangeThemePreference}
            />
            <button
              type="button"
              onClick={onEnterLogin}
              className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl border transition-all whitespace-nowrap shrink-0 backdrop-blur-sm ${visual.topBtnClass}`}
            >
              Accedi
            </button>
          </div>
        </div>
      </header>

      {/* Single Dynamic Full-Height Hero */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-5 sm:px-8 py-12 text-center">
        <div className="max-w-3xl mx-auto flex flex-col items-center space-y-7">
          <div
            className="will-change-transform transition-transform duration-200 ease-out"
            style={{
              transform: `perspective(1000px) rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg)`,
            }}
          >
            <h1
              className="atlas-title-gradient font-display font-bold tracking-tight leading-[1.02] text-balance bg-clip-text text-transparent cursor-default"
              style={{
                fontSize: 'clamp(3rem, 7.2vw, 6rem)',
                backgroundPosition: `${pointer.x.toFixed(1)}% ${pointer.y.toFixed(1)}%`,
                backgroundImage: visual.titleGradient,
              }}
            >
              LeadAtlas Zero
            </h1>
          </div>

          <p
            className={`text-lg sm:text-2xl font-normal tracking-tight max-w-[38ch] leading-snug text-balance ${visual.subtitleClass}`}
          >
            Trova il tuo lead in pochi click.
          </p>

          <div
            className="pt-2 will-change-transform transition-transform duration-200 ease-out"
            style={{
              transform: `translate3d(${ctaShiftX.toFixed(1)}px, ${ctaShiftY.toFixed(1)}px, 0)`,
            }}
          >
            <button
              type="button"
              onClick={onEnterLogin}
              className={`group inline-flex items-center justify-center gap-2.5 min-h-[54px] px-9 py-3.5 text-base font-semibold rounded-2xl theme-accent-btn active:scale-[0.98] shadow-xl ${visual.ctaShadowClass} transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer`}
            >
              <span>Accedi</span>
              <ArrowRight className="w-4 h-4 shrink-0 transition-transform duration-200 group-hover:translate-x-1" />
            </button>
          </div>

          <p
            className={`atlas-float-subtle text-xs sm:text-sm pt-2 ${visual.metaClass}`}
          >
            Ricerca aziende, email e chiamate in un unico posto
          </p>
        </div>
      </main>

      {/* Bottom-Right Legal Links */}
      <footer className="relative z-10 w-full">
        <div
          className={`w-full px-5 sm:px-8 py-4 border-t flex flex-wrap items-center justify-end gap-x-4 gap-y-2 text-xs transition-colors duration-300 ${visual.footerClass}`}
        >
          {LEGAL_DOCUMENTS.map((doc) => (
            <button
              key={doc.id}
              type="button"
              onClick={() => onOpenLegalDoc(doc.id)}
              className="hover:underline whitespace-nowrap"
            >
              {doc.shortLabel}
            </button>
          ))}
          <button
            type="button"
            onClick={onResetCookieConsent}
            className={`hover:underline font-medium whitespace-nowrap ${visual.prefLinkClass}`}
          >
            Preferenze cookie
          </button>
        </div>
      </footer>
    </div>
  );
};
