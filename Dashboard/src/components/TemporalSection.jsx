import React, { useState, useEffect, useMemo, useCallback, useId } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Clock,
  Calendar,
  TrendingUp,
  TrendingDown,
  Tag,
  RefreshCw,
  AlertCircle,
  Crosshair,
  Activity,
  Grid,
  Compass,
} from 'lucide-react';
import {
  ComposedChart,
  Area,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Cell,
  PieChart,
  Pie,
  ReferenceLine,
  Brush,
} from 'recharts';
import axios from 'axios';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

// ============================================================================
// CONFIG & UTILITIES
// ============================================================================
const API_BASE = 'http://localhost:8001/api/analytics';

const api = axios.create({
  baseURL: API_BASE,
  timeout: 12000,
});

function cn(...inputs) {
  return twMerge(clsx(inputs));
}

const formatNumber = (num) =>
  new Intl.NumberFormat('en-US').format(Math.round(num || 0));

const formatCompact = (num) =>
  new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(num || 0);

const formatPercent = (part, total) => {
  if (!total) return '0.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
};

const formatHour = (h) => `${String(h).padStart(2, '0')}:00`;

// Obsidian signal palette: crimson peak, ice-blue structure, monochrome neutral steps
const MODUS_COLORS = [
  '#f43f5e', // Crimson (Dominant)
  '#60a5fa', // Ice Blue
  '#38bdf8', // Electric Cyan
  '#a78bfa', // Soft Violet
  '#e4e4e7', // Stark White-Zinc
  '#fb923c', // Amber Signal
  '#34d399', // Emerald
  '#71717a', // Muted Slate (Other)
];

// Reusable hook with AbortController, error handling, and per-card retry
const useTemporalEndpoint = (endpoint, transform, refreshKey) => {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retryCount, setRetryCount] = useState(0);

  const retry = useCallback(() => setRetryCount((c) => c + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    api
      .get(endpoint, { signal: controller.signal })
      .then((res) => {
        const raw = Array.isArray(res.data) ? res.data : [];
        setData(transform ? transform(raw) : raw);
      })
      .catch((err) => {
        if (axios.isCancel(err) || err.name === 'CanceledError') return;
        setError(err.response?.data?.detail || 'Telemetry endpoint unreachable.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [endpoint, transform, refreshKey, retryCount]);

  return { data, loading, error, retry };
};

// ============================================================================
// SHARED OBSIDIAN TELEMETRY PRIMITIVES
// ============================================================================
const PanelSkeleton = ({ variant = 'chart' }) => {
  if (variant === 'heatmap') {
    return (
      <div className="p-6 space-y-4 animate-pulse">
        <div className="grid grid-cols-12 gap-1.5">
          {Array.from({ length: 24 }).map((_, i) => (
            <div key={i} className="aspect-square bg-white/[0.04]" />
          ))}
        </div>
        <div className="h-3 w-full bg-white/[0.04]" />
      </div>
    );
  }
  if (variant === 'donut') {
    return (
      <div className="p-6 flex flex-col sm:flex-row items-center gap-6 h-[320px] animate-pulse">
        <div className="w-40 h-40 rounded-full border-[14px] border-white/[0.06] shrink-0 mx-auto" />
        <div className="flex-1 w-full space-y-2.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-8 bg-white/[0.04]" />
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="p-6 h-[270px] flex items-end gap-2 animate-pulse">
      {[38, 62, 54, 88, 66, 74, 48, 80, 58, 70].map((h, i) => (
        <div
          key={i}
          className="flex-1 bg-white/[0.05]"
          style={{ height: `${h}%` }}
        />
      ))}
    </div>
  );
};

const PanelError = ({ message, onRetry }) => (
  <div className="h-[260px] flex flex-col items-center justify-center text-center px-6">
    <AlertCircle size={20} className="text-rose-400 mb-2" />
    <p className="text-xs font-mono text-zinc-300 mb-1">FEED INTERRUPTED</p>
    <p className="text-[11px] text-zinc-500 mb-4 max-w-xs">{message}</p>
    <button
      type="button"
      onClick={onRetry}
      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
    >
      <RefreshCw size={12} />
      Reconnect
    </button>
  </div>
);

const TelemetryPanel = ({
  code,
  title,
  subtitle,
  icon: Icon,
  headerRight,
  children,
  className = '',
  loading = false,
  error = null,
  onRetry,
  skeletonVariant = 'chart',
}) => (
  <section
    className={cn(
      'bg-[#07080a] border border-white/[0.08] flex flex-col',
      className
    )}
  >
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08] bg-[#090b0f]">
      <div className="flex items-center gap-3 min-w-0">
        <Icon size={15} className="text-blue-400 shrink-0" />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {code && (
              <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                {code}
              </span>
            )}
            <h3 className="text-xs sm:text-sm font-semibold text-white tracking-tight truncate">
              {title}
            </h3>
          </div>
          {subtitle && (
            <p className="text-[11px] text-zinc-500 truncate mt-0.5">{subtitle}</p>
          )}
        </div>
      </div>
      {headerRight && (
        <div className="flex items-center gap-2 shrink-0">{headerRight}</div>
      )}
    </div>

    <div className="relative flex-grow flex flex-col">
      {loading ? (
        <PanelSkeleton variant={skeletonVariant} />
      ) : error ? (
        <PanelError message={error} onRetry={onRetry} />
      ) : (
        children
      )}
    </div>
  </section>
);

const ObsidianTooltip = ({ active, payload, label, average }) => {
  if (!active || !payload?.length) return null;

  const primary = Number(payload[0]?.value) || 0;
  const deltaPct =
    average && average > 0 ? ((primary - average) / average) * 100 : null;

  return (
    <div className="bg-[#090b0f]/95 backdrop-blur-md border border-white/[0.14] px-3.5 py-2.5 shadow-2xl min-w-[175px]">
      {label && (
        <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-400 border-b border-white/[0.08] pb-1.5 mb-2">
          {label}
        </p>
      )}
      <div className="space-y-1.5">
        {payload.map((entry, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2">
              <span
                className="w-2 h-2 shrink-0"
                style={{
                  backgroundColor:
                    entry.color || entry.fill || entry.payload?.fill || '#60a5fa',
                }}
              />
              <span className="text-zinc-300 font-mono text-[11px]">
                {entry.name === 'cases'
                  ? 'FIRs'
                  : entry.name === 'ma3'
                  ? 'MA-3'
                  : entry.name}
              </span>
            </div>
            <span className="font-mono font-semibold text-white tabular-nums">
              {formatNumber(entry.value)}
            </span>
          </div>
        ))}
      </div>

      {deltaPct !== null && (
        <div className="mt-2 pt-1.5 border-t border-white/[0.08] flex items-center justify-between text-[11px] font-mono">
          <span className="text-zinc-500">vs. mean</span>
          <span className={deltaPct >= 0 ? 'text-rose-400' : 'text-emerald-400'}>
            {deltaPct >= 0 ? '+' : ''}
            {deltaPct.toFixed(1)}%
          </span>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// 1. CIRCADIAN PULSE (24H TACTICAL MATRIX + CUSTOM SVG POLAR RADAR CLOCK)
// ============================================================================
const HourlyHeatmap = ({ refreshKey }) => {
  const { data, loading, error, retry } = useTemporalEndpoint(
    '/hourly_heatmap',
    null,
    refreshKey
  );
  const [viewMode, setViewMode] = useState('matrix'); // 'matrix' | 'radar'
  const [hoveredHour, setHoveredHour] = useState(null);
  const [pinnedHour, setPinnedHour] = useState(null);

  const stats = useMemo(() => {
    const hours = Array.from({ length: 24 }, (_, i) => {
      const entry = data.find((d) => Number(d.hour) === i);
      return { hour: i, cases: entry ? Number(entry.cases) : 0 };
    });

    const vals = hours.map((h) => h.cases);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const total = vals.reduce((s, v) => s + v, 0);
    const mean = total / 24;
    const amTotal = hours.slice(0, 12).reduce((s, h) => s + h.cases, 0);
    const pmTotal = total - amTotal;
    const peak = hours.reduce(
      (best, cur) => (cur.cases > best.cases ? cur : best),
      hours[0]
    );
    const peakDelta = mean > 0 ? ((peak.cases - mean) / mean) * 100 : 0;

    return { hours, min, max, total, mean, amTotal, pmTotal, peak, peakDelta };
  }, [data]);

  const activeHour = hoveredHour ?? pinnedHour;
  const activeEntry =
    activeHour !== null ? stats.hours[activeHour] : stats.peak;

  const getHeatCell = (val) => {
    if (val === 0 && stats.max === 0) {
      return { bg: '#0b0d12', border: 'rgba(255,255,255,0.06)', text: '#52525b', tier: 'IDLE' };
    }
    const ratio = (val - stats.min) / (stats.max - stats.min || 1);
    if (ratio <= 0.2)
      return { bg: '#0b0f17', border: 'rgba(255,255,255,0.08)', text: '#71717a', tier: 'LOW' };
    if (ratio <= 0.45)
      return { bg: '#132340', border: 'rgba(96,165,250,0.28)', text: '#93c5fd', tier: 'MOD' };
    if (ratio <= 0.7)
      return { bg: '#1d4ed8', border: 'rgba(96,165,250,0.65)', text: '#ffffff', tier: 'HIGH' };
    if (ratio <= 0.88)
      return { bg: '#3b82f6', border: '#93c5fd', text: '#ffffff', tier: 'ELEV' };
    return { bg: '#e11d48', border: '#fb7185', text: '#ffffff', tier: 'PEAK' };
  };

  // Custom 24-Hour Polar Radar SVG Renderer
  const renderPolarRadar = () => {
    const cx = 130;
    const cy = 130;
    const innerR = 46;
    const maxBarR = 64;

    return (
      <div className="flex flex-col sm:flex-row items-center justify-between gap-6 py-2">
        <div className="w-[240px] h-[240px] shrink-0 mx-auto">
          <svg viewBox="0 0 260 260" className="w-full h-full">
            {/* Concentric reference rings */}
            {[innerR, innerR + 32, innerR + maxBarR].map((r, i) => (
              <circle
                key={i}
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke="rgba(255,255,255,0.08)"
                strokeDasharray={i === 1 ? '2 3' : undefined}
              />
            ))}

            {/* Cardinal hour labels */}
            {[
              { label: '00', x: cx, y: 12 },
              { label: '06', x: 248, y: cy + 3 },
              { label: '12', x: cx, y: 254 },
              { label: '18', x: 12, y: cy + 3 },
            ].map((c) => (
              <text
                key={c.label}
                x={c.x}
                y={c.y}
                textAnchor="middle"
                fill="#71717a"
                fontSize="9"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {c.label}
              </text>
            ))}

            {/* 24 radial spokes */}
            {stats.hours.map((h) => {
              const angleDeg = (h.hour / 24) * 360 - 90;
              const angleRad = (angleDeg * Math.PI) / 180;
              const norm = stats.max > 0 ? h.cases / stats.max : 0;
              const barLen = 6 + norm * maxBarR;

              const x1 = cx + Math.cos(angleRad) * innerR;
              const y1 = cy + Math.sin(angleRad) * innerR;
              const x2 = cx + Math.cos(angleRad) * (innerR + barLen);
              const y2 = cy + Math.sin(angleRad) * (innerR + barLen);

              const isActive = activeEntry?.hour === h.hour;
              const isPeak = stats.max > 0 && h.hour === stats.peak.hour;
              const stroke = isActive
                ? '#ffffff'
                : isPeak || norm > 0.85
                ? '#f43f5e'
                : norm > 0.45
                ? '#60a5fa'
                : '#3f3f46';

              return (
                <g
                  key={h.hour}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredHour(h.hour)}
                  onMouseLeave={() => setHoveredHour(null)}
                  onClick={() =>
                    setPinnedHour((prev) => (prev === h.hour ? null : h.hour))
                  }
                >
                  {/* Invisible wider hit target */}
                  <line
                    x1={x1}
                    y1={y1}
                    x2={cx + Math.cos(angleRad) * (innerR + maxBarR + 8)}
                    y2={cy + Math.sin(angleRad) * (innerR + maxBarR + 8)}
                    stroke="transparent"
                    strokeWidth="10"
                  />
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={stroke}
                    strokeWidth={isActive ? 5 : 3.5}
                    strokeLinecap="round"
                    style={{ transition: 'all 160ms ease' }}
                  />
                </g>
              );
            })}

            {/* Center readout */}
            <text
              x={cx}
              y={cy - 6}
              textAnchor="middle"
              fill="#71717a"
              fontSize="9"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            >
              {formatHour(activeEntry.hour)}
            </text>
            <text
              x={cx}
              y={cy + 14}
              textAnchor="middle"
              fill="#ffffff"
              fontSize="16"
              fontWeight="600"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            >
              {formatCompact(activeEntry.cases)}
            </text>
          </svg>
        </div>

        {/* Radar Right Telemetry Summary */}
        <div className="flex-1 w-full space-y-4 border-t sm:border-t-0 sm:border-l border-white/[0.08] pt-4 sm:pt-0 sm:pl-6">
          <div>
            <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
              {activeHour !== null ? 'inspected_window' : 'peak_window'}
            </p>
            <div className="flex items-baseline gap-3 mt-1">
              <span className="text-3xl font-mono font-medium text-white tabular-nums">
                {formatHour(activeEntry.hour)}
              </span>
              <span className="text-xs font-mono text-rose-400">
                {formatPercent(activeEntry.cases, stats.total)} of day
              </span>
            </div>
            <p className="text-xs font-mono text-zinc-400 mt-1">
              {formatNumber(activeEntry.cases)} FIRs logged between{' '}
              {formatHour(activeEntry.hour)}–{formatHour((activeEntry.hour + 1) % 24)}
            </p>
          </div>

          <div className="space-y-1.5 pt-3 border-t border-white/[0.06]">
            <div className="flex justify-between text-[11px] font-mono">
              <span className="text-zinc-400">AM (00–11)</span>
              <span className="text-white tabular-nums">
                {formatPercent(stats.amTotal, stats.total)}
              </span>
            </div>
            <div className="h-1.5 w-full bg-white/[0.06] flex overflow-hidden">
              <div
                className="h-full bg-blue-400"
                style={{ width: formatPercent(stats.amTotal, stats.total) }}
              />
              <div
                className="h-full bg-rose-500"
                style={{ width: formatPercent(stats.pmTotal, stats.total) }}
              />
            </div>
            <div className="flex justify-between text-[11px] font-mono">
              <span className="text-zinc-400">PM (12–23)</span>
              <span className="text-rose-400 tabular-nums">
                {formatPercent(stats.pmTotal, stats.total)}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderMatrixRow = (rowHours, label) => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500">
        <span>{label}</span>
        <span className="tabular-nums text-zinc-400">
          {formatNumber(rowHours.reduce((s, h) => s + h.cases, 0))} FIRs
        </span>
      </div>
      <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5">
        {rowHours.map((h, colIdx) => {
          const style = getHeatCell(h.cases);
          const isHovered = hoveredHour === h.hour;
          const isPinned = pinnedHour === h.hour;
          const isPeak = stats.max > 0 && h.hour === stats.peak.hour;

          const tooltipAlign =
            colIdx <= 1
              ? 'left-0 translate-x-0'
              : colIdx >= 10
              ? 'right-0 translate-x-0'
              : 'left-1/2 -translate-x-1/2';

          return (
            <button
              type="button"
              key={h.hour}
              onMouseEnter={() => setHoveredHour(h.hour)}
              onMouseLeave={() => setHoveredHour(null)}
              onClick={() =>
                setPinnedHour((prev) => (prev === h.hour ? null : h.hour))
              }
              aria-label={`Hour ${formatHour(h.hour)}: ${formatNumber(h.cases)} FIRs`}
              className="relative aspect-square flex items-center justify-center text-[11px] font-mono font-semibold transition-transform duration-150 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-white"
              style={{
                backgroundColor: style.bg,
                border: `1px solid ${isHovered || isPinned ? '#ffffff' : style.border}`,
                color: style.text,
                transform: isHovered ? 'scale(1.12)' : 'scale(1)',
                zIndex: isHovered ? 30 : isPinned ? 20 : 10,
              }}
            >
              {String(h.hour).padStart(2, '0')}
              {isPeak && (
                <span className="absolute top-1 right-1 w-1 h-1 rounded-full bg-white" />
              )}

              <AnimatePresence>
                {isHovered && (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.12 }}
                    className={`absolute bottom-full mb-2 ${tooltipAlign} bg-[#090b0f]/95 backdrop-blur-md border border-white/[0.16] px-3 py-2 shadow-2xl whitespace-nowrap min-w-[155px] pointer-events-none text-left z-50`}
                  >
                    <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] pb-1 mb-1.5 text-[10px] font-mono">
                      <span className="text-zinc-400">
                        {formatHour(h.hour)}–{formatHour((h.hour + 1) % 24)}
                      </span>
                      <span className="text-blue-400">{style.tier}</span>
                    </div>
                    <div className="flex items-baseline justify-between gap-3 font-mono">
                      <span className="text-base font-semibold text-white tabular-nums">
                        {formatNumber(h.cases)}
                      </span>
                      <span className="text-[11px] text-zinc-400">
                        {formatPercent(h.cases, stats.total)}
                      </span>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <TelemetryPanel
      code="temp.circadian"
      title="Circadian Incident Pulse"
      subtitle="24-hour density matrix & polar radar • click any hour to pin"
      icon={Clock}
      loading={loading}
      error={error}
      onRetry={retry}
      skeletonVariant="heatmap"
      headerRight={
        <div className="flex items-center gap-2">
          {stats.max > 0 && (
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 border border-rose-500/30 bg-rose-500/10 text-[10px] font-mono text-rose-300">
              PEAK {formatHour(stats.peak.hour)} (+{stats.peakDelta.toFixed(0)}%)
            </span>
          )}
          <div className="inline-flex border border-white/[0.1] bg-[#07080a] text-[10px] font-mono">
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={cn(
                'inline-flex items-center gap-1 px-2.5 py-1 transition-colors cursor-pointer',
                viewMode === 'matrix'
                  ? 'bg-white text-black font-bold'
                  : 'text-zinc-400 hover:text-white'
              )}
            >
              <Grid size={11} /> Matrix
            </button>
            <button
              type="button"
              onClick={() => setViewMode('radar')}
              className={cn(
                'inline-flex items-center gap-1 px-2.5 py-1 transition-colors cursor-pointer',
                viewMode === 'radar'
                  ? 'bg-white text-black font-bold'
                  : 'text-zinc-400 hover:text-white'
              )}
            >
              <Compass size={11} /> Radar
            </button>
          </div>
        </div>
      }
    >
      <div className="p-5 flex-1 flex flex-col justify-between">
        {viewMode === 'matrix' ? (
          <div className="space-y-4 my-auto">
            {renderMatrixRow(stats.hours.slice(0, 12), 'AM Window (00:00 – 11:59)')}
            {renderMatrixRow(stats.hours.slice(12, 24), 'PM Window (12:00 – 23:59)')}
          </div>
        ) : (
          renderPolarRadar()
        )}

        {/* Footer Telemetry Readout + Scale */}
        <div className="flex flex-wrap items-center justify-between gap-3 mt-5 pt-3.5 border-t border-white/[0.08] text-[11px] font-mono">
          <div className="text-zinc-400">
            {activeHour !== null ? (
              <span>
                slot <strong className="text-white">{formatHour(activeEntry.hour)}</strong>:{' '}
                <strong className="text-blue-400">{formatNumber(activeEntry.cases)}</strong> FIRs (
                {formatPercent(activeEntry.cases, stats.total)})
              </span>
            ) : (
              <span>
                hourly mean:{' '}
                <strong className="text-white tabular-nums">{formatNumber(stats.mean)}</strong> FIRs
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 text-[10px] text-zinc-500">
            <span className="mr-1">LOW</span>
            {['#0b0f17', '#132340', '#1d4ed8', '#3b82f6', '#e11d48'].map((hex) => (
              <span
                key={hex}
                className="w-3.5 h-2 border border-white/[0.08]"
                style={{ backgroundColor: hex }}
              />
            ))}
            <span className="ml-1 text-rose-400">PEAK</span>
          </div>
        </div>
      </div>
    </TelemetryPanel>
  );
};

// ============================================================================
// 2. WEEKLY CADENCE (WEEKDAY VS WEEKEND ASYMMETRY + MEAN LINE)
// ============================================================================
const DayOfWeekBar = ({ refreshKey }) => {
  const transformDays = useCallback(
    (raw) =>
      raw.map((d) => ({
        day: (d.day_name || '').trim().substring(0, 3).toUpperCase(),
        dowNum: Number(d.dow_num),
        cases: Number(d.cases) || 0,
        isToday: new Date().getDay() === Number(d.dow_num),
        isWeekend: Number(d.dow_num) === 0 || Number(d.dow_num) === 6,
      })),
    []
  );

  const { data, loading, error, retry } = useTemporalEndpoint(
    '/day_of_week',
    transformDays,
    refreshKey
  );
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const metrics = useMemo(() => {
    if (!data.length) {
      return { max: 1, avg: 0, peak: null, weekendDelta: null };
    }
    const total = data.reduce((s, d) => s + d.cases, 0);
    const avg = total / data.length;
    const max = Math.max(...data.map((d) => d.cases), 1);
    const peak = data.reduce((best, cur) => (cur.cases > best.cases ? cur : best), data[0]);

    const weekends = data.filter((d) => d.isWeekend);
    const weekdays = data.filter((d) => !d.isWeekend);
    const wkndAvg = weekends.length
      ? weekends.reduce((s, d) => s + d.cases, 0) / weekends.length
      : 0;
    const wkdyAvg = weekdays.length
      ? weekdays.reduce((s, d) => s + d.cases, 0) / weekdays.length
      : 0;
    const weekendDelta = wkdyAvg > 0 ? ((wkndAvg - wkdyAvg) / wkdyAvg) * 100 : null;

    return { max, avg, peak, weekendDelta };
  }, [data]);

  return (
    <TelemetryPanel
      code="temp.weekly"
      title="Weekly Frequency Cadence"
      subtitle="Daily FIR volume vs. 7-day baseline mean"
      icon={Calendar}
      loading={loading}
      error={error}
      onRetry={retry}
      headerRight={
        metrics.peak && (
          <span className="px-2.5 py-1 border border-white/[0.12] bg-white/[0.04] text-[10px] font-mono text-zinc-200">
            PEAK: {metrics.peak.day} ({formatCompact(metrics.peak.cases)})
          </span>
        )
      }
    >
      <div className="p-5 flex-1 flex flex-col justify-between">
        <div className="h-[235px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              margin={{ top: 14, right: 12, left: -14, bottom: 0 }}
              barSize={26}
              onMouseLeave={() => setHoveredIdx(null)}
            >
              <CartesianGrid
                strokeDasharray="2 4"
                horizontal
                vertical={false}
                stroke="rgba(255,255,255,0.06)"
              />
              <XAxis
                dataKey="day"
                tick={{ fill: '#a1a1aa', fontSize: 10, fontFamily: 'monospace' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatCompact}
                tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'monospace' }}
                axisLine={false}
                tickLine={false}
              />
              <RechartsTooltip
                cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                content={<ObsidianTooltip average={metrics.avg} />}
              />
              {metrics.avg > 0 && (
                <ReferenceLine
                  y={metrics.avg}
                  stroke="#52525b"
                  strokeDasharray="3 3"
                  label={{
                    value: `MEAN ${formatCompact(metrics.avg)}`,
                    position: 'insideTopRight',
                    fill: '#a1a1aa',
                    fontSize: 9,
                    fontFamily: 'monospace',
                  }}
                />
              )}
              <Bar
                dataKey="cases"
                radius={[2, 2, 0, 0]}
                animationDuration={800}
                onMouseEnter={(_, idx) => setHoveredIdx(idx)}
              >
                {data.map((entry, idx) => {
                  const ratio = entry.cases / metrics.max;
                  const fill =
                    ratio >= 0.92 ? '#f43f5e' : ratio >= 0.65 ? '#60a5fa' : '#3f3f46';
                  const isDimmed = hoveredIdx !== null && hoveredIdx !== idx;
                  return (
                    <Cell
                      key={entry.day || idx}
                      fill={fill}
                      fillOpacity={isDimmed ? 0.25 : 0.95}
                      stroke={entry.isToday ? '#ffffff' : 'none'}
                      strokeWidth={entry.isToday ? 1.5 : 0}
                      style={{ transition: 'fill-opacity 160ms ease' }}
                    />
                  );
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Footer Asymmetry Telemetry */}
        <div className="flex flex-wrap items-center justify-between gap-2 mt-4 pt-3.5 border-t border-white/[0.08] text-[11px] font-mono text-zinc-400">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 border border-white bg-blue-500/40 inline-block" />
            <span>White outline marks today</span>
          </div>

          {metrics.weekendDelta !== null && (
            <span>
              weekend vs weekday:{' '}
              <strong
                className={
                  metrics.weekendDelta >= 0 ? 'text-rose-400' : 'text-emerald-400'
                }
              >
                {metrics.weekendDelta >= 0 ? '+' : ''}
                {metrics.weekendDelta.toFixed(1)}%
              </strong>
            </span>
          )}
        </div>
      </div>
    </TelemetryPanel>
  );
};

// ============================================================================
// 3. LONGITUDINAL MACRO TRAJECTORY (MA-3 OVERLAY + TIMEFRAME + BRUSH SCRUBBER)
// ============================================================================
const TIMEFRAMES = [
  { id: '1Y', months: 12 },
  { id: '3Y', months: 36 },
  { id: '5Y', months: 60 },
  { id: 'ALL', months: Infinity },
];

const MonthlyTrendArea = ({ refreshKey }) => {
  const uid = useId().replace(/:/g, '');
  const [timeframe, setTimeframe] = useState('5Y');
  const [showMA, setShowMA] = useState(true);

  const transformTrend = useCallback(
    (raw) => raw.map((d) => ({ month: d.month, cases: Number(d.cases) || 0 })),
    []
  );

  const { data, loading, error, retry } = useTemporalEndpoint(
    '/monthly_trend_extended',
    transformTrend,
    refreshKey
  );

  const { series, avgCases, trendPct, peakMonth } = useMemo(() => {
    const tf = TIMEFRAMES.find((t) => t.id === timeframe);
    const sliced = !tf || tf.months === Infinity ? data : data.slice(-tf.months);

    // Attach 3-month rolling moving average (MA-3)
    const enriched = sliced.map((d, i) => {
      const windowStart = Math.max(0, i - 2);
      const slice = sliced.slice(windowStart, i + 1);
      const ma3 = slice.reduce((s, x) => s + x.cases, 0) / slice.length;
      return { ...d, ma3: Math.round(ma3) };
    });

    const total = enriched.reduce((s, d) => s + d.cases, 0);
    const avg = enriched.length ? total / enriched.length : 0;
    const peak = enriched.length
      ? enriched.reduce((b, c) => (c.cases > b.cases ? c : b), enriched[0])
      : null;

    let pct = null;
    if (enriched.length >= 6) {
      const recent = enriched.slice(-3).reduce((s, d) => s + d.cases, 0) / 3;
      const prior = enriched.slice(-6, -3).reduce((s, d) => s + d.cases, 0) / 3;
      if (prior > 0) pct = ((recent - prior) / prior) * 100;
    }

    return { series: enriched, avgCases: avg, trendPct: pct, peakMonth: peak };
  }, [data, timeframe]);

  return (
    <TelemetryPanel
      code="temp.macro"
      title="Longitudinal Macro Trajectory"
      subtitle="Monthly FIR intake with 3-month rolling moving average & timeline scrubber"
      icon={TrendingUp}
      className="lg:col-span-2"
      loading={loading}
      error={error}
      onRetry={retry}
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          {trendPct !== null && (
            <span
              title="Last 3 months average vs. prior 3 months"
              className={cn(
                'hidden sm:inline-flex items-center gap-1 px-2 py-1 border text-[10px] font-mono font-semibold',
                trendPct > 0
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              )}
            >
              {trendPct > 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
              {trendPct > 0 ? '+' : ''}
              {trendPct.toFixed(1)}%
            </span>
          )}

          <button
            type="button"
            onClick={() => setShowMA((v) => !v)}
            className={cn(
              'px-2.5 py-1 border text-[10px] font-mono transition-colors cursor-pointer',
              showMA
                ? 'border-blue-400/50 bg-blue-500/10 text-blue-300'
                : 'border-white/[0.08] bg-[#07080a] text-zinc-500 hover:text-zinc-300'
            )}
          >
            MA-3
          </button>

          <div className="inline-flex border border-white/[0.1] bg-[#07080a] text-[10px] font-mono">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => setTimeframe(tf.id)}
                className={cn(
                  'px-2.5 py-1 transition-colors cursor-pointer',
                  timeframe === tf.id
                    ? 'bg-white text-black font-bold'
                    : 'text-zinc-400 hover:text-white'
                )}
              >
                {tf.id}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="p-5 flex-1 flex flex-col justify-between">
        <div className="h-[310px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={series}
              margin={{ top: 12, right: 14, left: -12, bottom: 4 }}
            >
              <defs>
                <linearGradient id={`macro-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#60a5fa" stopOpacity={0.32} />
                  <stop offset="100%" stopColor="#60a5fa" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="2 4"
                horizontal
                vertical={false}
                stroke="rgba(255,255,255,0.06)"
              />
              <XAxis
                dataKey="month"
                tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'monospace' }}
                axisLine={false}
                tickLine={false}
                minTickGap={28}
              />
              <YAxis
                tickFormatter={formatCompact}
                tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'monospace' }}
                axisLine={false}
                tickLine={false}
              />
              <RechartsTooltip content={<ObsidianTooltip average={avgCases} />} />
              {avgCases > 0 && (
                <ReferenceLine
                  y={avgCases}
                  stroke="#52525b"
                  strokeDasharray="3 3"
                  label={{
                    value: `AVG ${formatCompact(avgCases)}`,
                    position: 'insideTopRight',
                    fill: '#a1a1aa',
                    fontSize: 9,
                    fontFamily: 'monospace',
                  }}
                />
              )}
              <Area
                type="monotone"
                dataKey="cases"
                stroke="#60a5fa"
                strokeWidth={1.75}
                fill={`url(#macro-${uid})`}
                animationDuration={900}
                activeDot={{ r: 4, fill: '#ffffff', stroke: '#60a5fa', strokeWidth: 2 }}
              />
              {showMA && (
                <Line
                  type="monotone"
                  dataKey="ma3"
                  stroke="#f43f5e"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  dot={false}
                  animationDuration={700}
                />
              )}
              {series.length > 12 && (
                <Brush
                  dataKey="month"
                  height={22}
                  stroke="#3f3f46"
                  fill="#050608"
                  travellerWidth={8}
                  tickFormatter={() => ''}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        {/* Bottom Peak & Period Metadata Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 mt-3 pt-3 border-t border-white/[0.08] text-[11px] font-mono text-zinc-500">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-blue-400 inline-block" />
              Monthly FIRs
            </span>
            {showMA && (
              <span className="inline-flex items-center gap-1.5 text-rose-400">
                <span className="w-3 h-0.5 bg-rose-500 inline-block" />
                3-Mo Rolling Avg
              </span>
            )}
          </div>
          {peakMonth && (
            <span className="text-zinc-400">
              peak_month: <strong className="text-white">{peakMonth.month}</strong> (
              {formatNumber(peakMonth.cases)})
            </span>
          )}
        </div>
      </div>
    </TelemetryPanel>
  );
};

// ============================================================================
// 4. MODUS OPERANDI BREAKDOWN (SYNCHRONIZED RING + RANKED TELEMETRY HUD)
// ============================================================================
const CrimeTypesDonut = ({ refreshKey }) => {
  const [depth, setDepth] = useState(5); // 5 | 8
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const [pinnedIdx, setPinnedIdx] = useState(null);

  const { data: rawData, loading, error, retry } = useTemporalEndpoint(
    '/crime_types',
    null,
    refreshKey
  );

  const { items, totalCount } = useMemo(() => {
    const sorted = [...rawData].sort(
      (a, b) => (Number(b.count) || 0) - (Number(a.count) || 0)
    );
    const top = sorted.slice(0, depth);
    const otherCount = sorted
      .slice(depth)
      .reduce((sum, d) => sum + (Number(d.count) || 0), 0);

    const mapped = top.map((d, idx) => ({
      name: d.crimeheadname || 'Unknown',
      value: Number(d.count) || 0,
      color: MODUS_COLORS[idx % (MODUS_COLORS.length - 1)],
    }));

    if (otherCount > 0) {
      mapped.push({
        name: 'Other Categories',
        value: otherCount,
        color: MODUS_COLORS[MODUS_COLORS.length - 1],
      });
    }

    const total = mapped.reduce((s, x) => s + x.value, 0);
    return { items: mapped, totalCount: total };
  }, [rawData, depth]);

  const activeIdx = hoveredIdx ?? pinnedIdx;
  const activeItem = activeIdx !== null ? items[activeIdx] : null;

  return (
    <TelemetryPanel
      code="temp.modus"
      title="Modus Operandi Share"
      subtitle="Click any crime head to lock HUD telemetry"
      icon={Tag}
      loading={loading}
      error={error}
      onRetry={retry}
      skeletonVariant="donut"
      headerRight={
        <div className="inline-flex border border-white/[0.1] bg-[#07080a] text-[10px] font-mono">
          {[5, 8].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => {
                setDepth(n);
                setPinnedIdx(null);
              }}
              className={cn(
                'px-2 py-1 transition-colors cursor-pointer',
                depth === n ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
              )}
            >
              Top {n}
            </button>
          ))}
        </div>
      }
    >
      <div className="p-5 flex flex-col justify-between h-full gap-5">
        {/* Top: Precision Ring + Center Metric */}
        <div className="relative w-full h-[185px] shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={items}
                cx="50%"
                cy="50%"
                innerRadius={56}
                outerRadius={80}
                paddingAngle={2.5}
                dataKey="value"
                stroke="#07080a"
                strokeWidth={2}
                animationDuration={850}
                onMouseEnter={(_, idx) => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onClick={(_, idx) =>
                  setPinnedIdx((prev) => (prev === idx ? null : idx))
                }
              >
                {items.map((entry, idx) => {
                  const isDimmed = activeIdx !== null && activeIdx !== idx;
                  return (
                    <Cell
                      key={entry.name}
                      fill={entry.color}
                      fillOpacity={isDimmed ? 0.22 : 1}
                      style={{
                        cursor: 'pointer',
                        transition: 'fill-opacity 160ms ease',
                      }}
                    />
                  );
                })}
              </Pie>
            </PieChart>
          </ResponsiveContainer>

          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-6">
            <span className="text-[9px] font-mono uppercase tracking-[0.18em] text-zinc-500 truncate max-w-[105px]">
              {activeItem ? activeItem.name : 'total_firs'}
            </span>
            <span className="text-xl font-mono font-semibold text-white tabular-nums mt-0.5">
              {formatCompact(activeItem ? activeItem.value : totalCount)}
            </span>
            {activeItem && (
              <span
                className="text-[11px] font-mono font-semibold mt-0.5"
                style={{ color: activeItem.color }}
              >
                {formatPercent(activeItem.value, totalCount)}
              </span>
            )}
          </div>
        </div>

        {/* Bottom: Synchronized Hairline Breakdown List */}
        <div className="space-y-1.5 max-h-[165px] overflow-y-auto pr-1">
          {items.map((item, idx) => {
            const pct = totalCount ? (item.value / totalCount) * 100 : 0;
            const isActive = activeIdx === idx;
            const isPinned = pinnedIdx === idx;

            return (
              <button
                type="button"
                key={item.name}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onClick={() =>
                  setPinnedIdx((prev) => (prev === idx ? null : idx))
                }
                className={cn(
                  'w-full text-left px-2.5 py-2 border transition-colors cursor-pointer',
                  isActive
                    ? 'bg-white/[0.06] border-white/[0.18]'
                    : 'bg-[#090b0f]/60 border-white/[0.05] hover:bg-white/[0.03]'
                )}
              >
                <div className="flex items-center justify-between gap-2 text-xs mb-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="text-zinc-200 font-medium truncate" title={item.name}>
                      {item.name}
                    </span>
                    {isPinned && (
                      <Crosshair size={10} className="text-rose-400 shrink-0" />
                    )}
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0 font-mono tabular-nums text-[11px]">
                    <span className="text-white font-semibold">
                      {formatNumber(item.value)}
                    </span>
                    <span className="text-zinc-500 w-10 text-right">
                      {pct.toFixed(1)}%
                    </span>
                  </div>
                </div>
                <div className="h-0.5 w-full bg-white/[0.06]">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${Math.max(pct, 2)}%`,
                      backgroundColor: item.color,
                      opacity: activeIdx === null || isActive ? 1 : 0.3,
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </TelemetryPanel>
  );
};

// ============================================================================
// MAIN SECTION EXPORT
// ============================================================================
const TemporalSection = () => {
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastUpdated, setLastUpdated] = useState(() => new Date());

  const handleRefresh = () => {
    setRefreshKey((k) => k + 1);
    setLastUpdated(new Date());
  };

  return (
    <div className="space-y-6 w-full">
      {/* Section Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-white/[0.08]">
        <div>
          <p className="text-[11px] font-mono text-blue-400 uppercase tracking-[0.18em] mb-1">
            module.04 · temporal_intel
          </p>
          <h2 className="text-2xl font-semibold text-white tracking-tight">
            Temporal & Categorical Intelligence
          </h2>
          <p className="text-xs text-zinc-500 mt-1">
            Circadian incident density, weekday cadence, rolling macro trends, and modus operandi share
          </p>
        </div>

        <div className="flex items-center gap-4">
          <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono">
            <Activity size={12} className="text-zinc-500" />
            <span className="text-zinc-500">as_of</span>
            <span className="text-zinc-300 tabular-nums">
              {lastUpdated.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            <RefreshCw size={12} />
            Sync Temporal
          </button>
        </div>
      </div>

      {/* Top Row: Circadian Pulse + Weekly Cadence */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <HourlyHeatmap refreshKey={refreshKey} />
        <DayOfWeekBar refreshKey={refreshKey} />
      </div>

      {/* Bottom Row: Longitudinal Trajectory + Modus Operandi */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <MonthlyTrendArea refreshKey={refreshKey} />
        <CrimeTypesDonut refreshKey={refreshKey} />
      </div>
    </div>
  );
};

export default TemporalSection;