import React from 'react';
import type { AcquisitionRateSummary, HourlyAcquisitionPoint } from '../types';

interface BarItem {
  label: string;
  count: number;
}

export const HorizontalBarChart: React.FC<{
  title: string;
  subtitle?: string;
  data: BarItem[];
  accentClass?: string;
  emptyText?: string;
  onItemClick?: (item: BarItem) => void;
}> = ({
  title,
  subtitle,
  data,
  accentClass = 'theme-accent-fill',
  emptyText = 'Nessun dato disponibile',
  onItemClick,
}) => {
  const max = Math.max(1, ...data.map((d) => d.count));

  return (
    <div className="surface-card theme-border border rounded-xl p-4 sm:p-5">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
        {subtitle && <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{subtitle}</p>}
      </div>
      {data.length === 0 || data.every((d) => d.count === 0) ? (
        <div className="h-36 flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
          {emptyText}
        </div>
      ) : (
        <div className="space-y-3">
          {data.map((item) => {
            const pct = Math.round((item.count / max) * 100);
            const interactive = Boolean(onItemClick && item.count > 0);
            return (
              <div
                key={item.label}
                onClick={interactive ? () => onItemClick?.(item) : undefined}
                className={`space-y-1 ${interactive ? 'cursor-pointer group' : ''}`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span
                    className={`truncate max-w-[75%] ${
                      interactive
                        ? 'text-slate-700 dark:text-slate-300 theme-hover-accent group-hover:underline'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {item.label}
                  </span>
                  <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                    {item.count}
                  </span>
                </div>
                <div className="w-full h-2 bg-black/5 dark:bg-white/10 rounded-sm overflow-hidden">
                  <div
                    className={`h-full ${accentClass} transition-all duration-300`}
                    style={{ width: `${Math.max(item.count > 0 ? 4 : 0, pct)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface TrendPoint {
  date: string;
  count: number;
  durationSec?: number;
  jobsCount?: number;
  perMinute?: number;
  isHourly?: boolean;
}

function formatShortDateIt(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const year = Number(parts[0]);
  const month = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const dt = new Date(Date.UTC(year, month, day));
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('it-IT', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

function parseUtcHourPrefix(hourUtc: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}$/.test(hourUtc)) return null;
  const dt = new Date(`${hourUtc}:00:00Z`);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function formatHourAxisIt(hourUtc: string): string {
  const dt = parseUtcHourPrefix(hourUtc);
  if (!dt) return hourUtc;
  const datePart = dt.toLocaleDateString('it-IT', { day: '2-digit', month: 'short' });
  const hh = String(dt.getHours()).padStart(2, '0');
  return `${datePart} ${hh}:00`;
}

function formatHourRangeIt(hourUtc: string): string {
  const dt = parseUtcHourPrefix(hourUtc);
  if (!dt) return hourUtc;
  const datePart = dt.toLocaleDateString('it-IT', { day: '2-digit', month: 'short' });
  const hh = String(dt.getHours()).padStart(2, '0');
  return `${datePart} · ${hh}:00–${hh}:59`;
}

function formatDurationIt(sec?: number): string {
  const safe = Math.max(0, Math.round(sec || 0));
  if (safe === 0) return '—';
  if (safe < 60) return `${safe}s`;
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function formatRateIt(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 10) return Math.round(value).toLocaleString('it-IT');
  return value.toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function formatAxisTick(value: number): string {
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return `${m.toFixed(1).replace(/\.0$/, '').replace('.', ',')}M`;
  }
  if (value >= 1_000) {
    const k = value / 1_000;
    return `${k >= 10 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '').replace('.', ',')}k`;
  }
  return `${Math.round(value)}`;
}

function buildCalendarWindow(data: TrendPoint[], days: number): TrendPoint[] {
  if (data.length === 0) return [];
  const byDate = new Map<string, { count: number; durationSec: number }>();
  for (const item of data) {
    const prev = byDate.get(item.date) || { count: 0, durationSec: 0 };
    byDate.set(item.date, {
      count: prev.count + item.count,
      durationSec: prev.durationSec + (item.durationSec || 0),
    });
  }
  const sortedDates = Array.from(byDate.keys()).sort();
  const latestIso = sortedDates[sortedDates.length - 1];
  const [y, m, d] = latestIso.split('-').map(Number);
  const endUtc = new Date(Date.UTC(y, m - 1, d));

  const out: TrendPoint[] = [];
  for (let offset = days - 1; offset >= 0; offset--) {
    const cur = new Date(endUtc.getTime() - offset * 86_400_000);
    const iso = cur.toISOString().slice(0, 10);
    const entry = byDate.get(iso);
    out.push({
      date: iso,
      count: entry?.count || 0,
      durationSec: entry?.durationSec || 0,
    });
  }
  return out;
}

/**
 * Fritsch–Carlson monotone cubic Hermite interpolation so curves stay smooth
 * and never overshoot below the baseline 0 or above local peaks.
 */
function buildMonotoneCubicPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)}`;
  if (pts.length === 2) {
    const dx = (pts[1].x - pts[0].x) * 0.45;
    return `M ${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)} C ${(pts[0].x + dx).toFixed(2)},${pts[0].y.toFixed(2)} ${(pts[1].x - dx).toFixed(2)},${pts[1].y.toFixed(2)} ${pts[1].x.toFixed(2)},${pts[1].y.toFixed(2)}`;
  }

  const n = pts.length;
  const dx: number[] = [];
  const dy: number[] = [];
  const m: number[] = [];

  for (let i = 0; i < n - 1; i++) {
    const dxi = Math.max(0.0001, pts[i + 1].x - pts[i].x);
    const dyi = pts[i + 1].y - pts[i].y;
    dx.push(dxi);
    dy.push(dyi);
    m.push(dyi / dxi);
  }

  const tangents: number[] = new Array(n).fill(0);
  tangents[0] = m[0];
  tangents[n - 1] = m[n - 2];

  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      tangents[i] = (w1 + w2) / (w1 / m[i - 1] + w2 / m[i]);
    }
  }

  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / m[i];
      const b = tangents[i + 1] / m[i];
      const s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        tangents[i] = t * a * m[i];
        tangents[i + 1] = t * b * m[i];
      }
    }
  }

  let dStr = `M ${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    const cp1x = pts[i].x + h;
    const cp1y = pts[i].y + tangents[i] * h;
    const cp2x = pts[i + 1].x - h;
    const cp2y = pts[i + 1].y - tangents[i + 1] * h;
    dStr += ` C ${cp1x.toFixed(2)},${cp1y.toFixed(2)} ${cp2x.toFixed(2)},${cp2y.toFixed(2)} ${pts[i + 1].x.toFixed(2)},${pts[i + 1].y.toFixed(2)}`;
  }
  return dStr;
}

export const TrendSparkChart: React.FC<{
  title: string;
  subtitle?: string;
  data: TrendPoint[];
  hourlyDetails?: HourlyAcquisitionPoint[];
  rates?: AcquisitionRateSummary;
}> = ({ title, subtitle, data, hourlyDetails = [], rates }) => {
  const [rangeMode, setRangeMode] = React.useState<'hourly' | '7d' | '14d' | 'active'>('7d');
  const [hoverIdx, setHoverIdx] = React.useState<number | null>(null);
  const [showAllHours, setShowAllHours] = React.useState(false);
  const gradientId = React.useId().replace(/:/g, '');

  const hasHourly = hourlyDetails.length > 0;

  const series = React.useMemo<TrendPoint[]>(() => {
    if (rangeMode === 'hourly' && hourlyDetails.length > 0) {
      return [...hourlyDetails]
        .sort((a, b) => a.hour.localeCompare(b.hour))
        .map((h) => ({
          date: h.hour,
          count: h.count,
          durationSec: h.durationSec,
          jobsCount: h.jobsCount,
          perMinute: h.perMinute,
          isHourly: true,
        }));
    }
    if (data.length === 0) return [];
    const sorted = [...data].sort((a, b) => a.date.localeCompare(b.date));
    if (rangeMode === 'active') return sorted;
    return buildCalendarWindow(sorted, rangeMode === '7d' ? 7 : 14);
  }, [data, hourlyDetails, rangeMode]);

  const hourlyNewestFirst = React.useMemo(
    () => [...hourlyDetails].sort((a, b) => b.hour.localeCompare(a.hour)),
    [hourlyDetails]
  );

  const effectiveRates = React.useMemo<AcquisitionRateSummary>(() => {
    if (rates) return rates;
    const total = data.reduce((acc, d) => acc + d.count, 0);
    const activeDays = Math.max(1, data.filter((d) => d.count > 0).length);
    const totalSec = data.reduce((acc, d) => acc + (d.durationSec || 0), 0);
    const activeMinutes = Math.max(1, Math.round(totalSec / 60));
    const activeHours = Math.max(1, hourlyDetails.length);
    return {
      perMinute: totalSec > 0 ? Math.round((total / activeMinutes) * 10) / 10 : Math.round((total / (activeHours * 60)) * 10) / 10,
      perHour: Math.round((total / activeHours) * 10) / 10,
      perDay: Math.round(total / activeDays),
      activeMinutes,
      activeHours,
      activeDays,
    };
  }, [rates, data, hourlyDetails]);

  if (data.length === 0 && hourlyDetails.length === 0) {
    return (
      <div className="surface-card theme-border border rounded-xl p-4 sm:p-5 flex flex-col justify-between">
        <div className="mb-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
          {subtitle && <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{subtitle}</p>}
        </div>
        <div className="h-52 flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
          Avvia una ricerca per visualizzare l&apos;andamento delle acquisizioni
        </div>
      </div>
    );
  }

  const width = 540;
  const height = 210;
  const padLeft = 42;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const rawMax = Math.max(1, ...series.map((d) => d.count));
  const niceMax = rawMax <= 10 ? Math.max(4, Math.ceil(rawMax * 1.15)) : Math.ceil((rawMax * 1.12) / 100) * 100;

  const points = series.map((d, idx) => {
    const x =
      series.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (series.length - 1)) * plotW;
    const y = padTop + plotH - (d.count / niceMax) * plotH;
    return { x, y, ...d };
  });

  const linePath = buildMonotoneCubicPath(points);
  const baselineY = padTop + plotH;
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x.toFixed(2)},${baselineY.toFixed(2)} L ${points[0].x.toFixed(2)},${baselineY.toFixed(2)} Z`
      : '';

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    value: Math.round(niceMax * ratio),
    y: baselineY - ratio * plotH,
  }));

  const totalCount = series.reduce((acc, d) => acc + d.count, 0);
  const peakItem = series.reduce((best, cur) => (cur.count > best.count ? cur : best), series[0]);

  const activeHoverIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < points.length ? hoverIdx : null;
  const hoveredPoint = activeHoverIdx !== null ? points[activeHoverIdx] : null;

  const xLabelStep = points.length <= 7 ? 1 : Math.ceil(points.length / 5);

  const formatPointLabel = (p: TrendPoint) =>
    p.isHourly ? formatHourRangeIt(p.date) : formatShortDateIt(p.date);

  const formatPointAxisLabel = (p: TrendPoint) =>
    p.isHourly ? formatHourAxisIt(p.date) : formatShortDateIt(p.date);

  const rangeButtons: Array<['hourly' | '7d' | '14d' | 'active', string]> = [
    ...(hasHourly ? [['hourly', 'Per ora'] as ['hourly', string]] : []),
    ['7d', '7 giorni'],
    ['14d', '14 giorni'],
    ['active', 'Solo attivi'],
  ];

  const visibleHourlyRows = showAllHours ? hourlyNewestFirst : hourlyNewestFirst.slice(0, 6);

  return (
    <div className="surface-card theme-border border rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4">
      {/* Header + Range Toggle */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
            {subtitle && <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{subtitle}</p>}
          </div>

          <div className="inline-flex items-center p-0.5 surface-subtle theme-border border rounded-md text-[11px]">
            {rangeButtons.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setRangeMode(key);
                  setHoverIdx(null);
                }}
                className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap ${
                  rangeMode === key
                    ? 'theme-nav-active shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Summary KPI Strip with Min / Hour / Day averages */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 pb-2 border-y border-slate-100 dark:border-slate-800/80 text-xs">
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {rangeMode === 'hourly' ? 'Totale ore visibili' : 'Totale periodo'}
            </div>
            <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {totalCount.toLocaleString('it-IT')}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Picco ({formatPointLabel(peakItem)})
            </div>
            <div className="font-mono tabular-nums font-semibold theme-accent-text">
              {peakItem.count.toLocaleString('it-IT')}
              {peakItem.durationSec && peakItem.durationSec > 0 ? (
                <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 ml-1">
                  in {formatDurationIt(peakItem.durationSec)}
                </span>
              ) : null}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Media (min / ora / giorno)</div>
            <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 truncate">
              {formatRateIt(effectiveRates.perMinute)}/m
              <span className="text-slate-400 mx-1">·</span>
              {formatRateIt(effectiveRates.perHour)}/h
              <span className="text-slate-400 mx-1">·</span>
              {formatRateIt(effectiveRates.perDay)}/g
            </div>
          </div>
        </div>
      </div>

      {/* Smooth Curved SVG Area Chart */}
      <div className="relative select-none" onMouseLeave={() => setHoverIdx(null)}>
        {hoveredPoint && (
          <div
            className="pointer-events-none absolute top-1 z-10 px-2.5 py-1.5 rounded-md surface-card theme-border border text-slate-900 dark:text-slate-100 text-[11px] shadow-md whitespace-nowrap transition-all duration-75"
            style={{
              left: `${Math.min(74, Math.max(8, (hoveredPoint.x / width) * 100))}%`,
              transform: 'translateX(-30%)',
            }}
          >
            <div className="font-medium opacity-80">{formatPointLabel(hoveredPoint)}</div>
            <div className="font-mono tabular-nums font-semibold">
              {hoveredPoint.count.toLocaleString('it-IT')} aziende
            </div>
            {hoveredPoint.durationSec && hoveredPoint.durationSec > 0 ? (
              <div className="font-mono tabular-nums text-[10px] opacity-85 mt-0.5">
                Tempo: {formatDurationIt(hoveredPoint.durationSec)} ·{' '}
                {formatRateIt(
                  hoveredPoint.perMinute ??
                    hoveredPoint.count / Math.max(1, hoveredPoint.durationSec / 60)
                )}
                /min
              </div>
            ) : null}
          </div>
        )}

        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-52 overflow-visible">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent-primary)" stopOpacity="0.28" />
              <stop offset="70%" stopColor="var(--accent-primary)" stopOpacity="0.08" />
              <stop offset="100%" stopColor="var(--accent-primary)" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Horizontal Gridlines & Y-Axis Ticks */}
          {yTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={tick.y}
                x2={width - padRight}
                y2={tick.y}
                stroke="currentColor"
                strokeDasharray={idx === 0 ? undefined : '3 3'}
                className={idx === 0 ? 'text-slate-200 dark:text-slate-700' : 'text-slate-100 dark:text-slate-800'}
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={tick.y + 3.5}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                {formatAxisTick(tick.value)}
              </text>
            </g>
          ))}

          {/* Smooth Area Gradient */}
          {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}

          {/* Smooth Monotone Cubic Curve */}
          {points.length > 1 && (
            <path
              d={linePath}
              fill="none"
              stroke="var(--accent-primary)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Vertical Hover Crosshair */}
          {hoveredPoint && (
            <line
              x1={hoveredPoint.x}
              y1={padTop}
              x2={hoveredPoint.x}
              y2={baselineY}
              stroke="var(--accent-primary)"
              strokeOpacity="0.65"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          )}

          {/* Data Points & X-Axis Labels */}
          {points.map((p, idx) => {
            const isHovered = activeHoverIdx === idx;
            const isEdge = idx === 0 || idx === points.length - 1;
            const showLabel = idx % xLabelStep === 0 || isEdge;
            const sliceWidth = points.length > 1 ? plotW / (points.length - 1) : plotW;

            return (
              <g key={p.date}>
                {showLabel && (
                  <text
                    x={p.x}
                    y={height - 8}
                    textAnchor={idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'}
                    className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono tabular-nums"
                  >
                    {formatPointAxisLabel(p)}
                  </text>
                )}

                {isHovered && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r="7"
                    fill="var(--accent-primary)"
                    fillOpacity="0.2"
                  />
                )}

                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isHovered ? 4.5 : p.count > 0 ? 3 : 2}
                  strokeWidth={isHovered ? 2 : 1.5}
                  fill={
                    isHovered
                      ? '#ffffff'
                      : p.count > 0
                        ? 'var(--accent-primary)'
                        : undefined
                  }
                  stroke={
                    isHovered
                      ? 'var(--accent-primary)'
                      : undefined
                  }
                  className={`transition-all duration-100 ${
                    isHovered
                      ? ''
                      : p.count > 0
                        ? 'stroke-white dark:stroke-slate-900'
                        : 'fill-slate-300 dark:fill-slate-700 stroke-white dark:stroke-slate-900'
                  }`}
                />

                {/* Invisible wide hover target column */}
                <rect
                  x={Math.max(padLeft, p.x - sliceWidth / 2)}
                  y={padTop}
                  width={sliceWidth}
                  height={plotH}
                  fill="transparent"
                  className="cursor-crosshair"
                  onMouseEnter={() => setHoverIdx(idx)}
                >
                  <title>
                    {`${formatPointLabel(p)}: ${p.count.toLocaleString('it-IT')} aziende${
                      p.durationSec && p.durationSec > 0 ? ` (${formatDurationIt(p.durationSec)})` : ''
                    }`}
                  </title>
                </rect>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Hourly Breakdown: Time Taken & Acquisition Rates */}
      {hourlyNewestFirst.length > 0 && (
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Dettaglio per ora · Tempo impiegato e velocità
            </span>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Su {effectiveRates.activeMinutes.toLocaleString('it-IT')} min · {effectiveRates.activeHours}h ·{' '}
              {effectiveRates.activeDays}g attivi
            </span>
          </div>

          <div className="max-h-48 overflow-y-auto rounded-md border border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/70">
            <div className="grid grid-cols-12 gap-2 px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950/60 text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              <div className="col-span-5">Fascia oraria</div>
              <div className="col-span-2 text-right">Aziende</div>
              <div className="col-span-3 text-right">Tempo</div>
              <div className="col-span-2 text-right">Media</div>
            </div>

            {visibleHourlyRows.map((row) => (
              <div
                key={row.hour}
                className="grid grid-cols-12 gap-2 px-2.5 py-1.5 text-xs items-center hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
              >
                <div className="col-span-5 font-mono tabular-nums text-slate-700 dark:text-slate-300 truncate">
                  {formatHourRangeIt(row.hour)}
                </div>
                <div className="col-span-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  {row.count.toLocaleString('it-IT')}
                </div>
                <div className="col-span-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                  {formatDurationIt(row.durationSec)}
                  {row.jobsCount > 0 ? (
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 ml-1">
                      ({row.jobsCount})
                    </span>
                  ) : null}
                </div>
                <div className="col-span-2 text-right font-mono tabular-nums theme-accent-text font-medium">
                  {formatRateIt(row.perMinute)}/m
                </div>
              </div>
            ))}
          </div>

          {hourlyNewestFirst.length > 6 && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowAllHours((v) => !v)}
                className="text-[11px] font-medium theme-accent-text hover:underline"
              >
                {showAllHours ? 'Mostra meno' : `Mostra tutte (${hourlyNewestFirst.length} ore)`}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
