import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Users,
  UserX,
  Swords,
  Activity,
  ShieldAlert,
  RefreshCw,
  AlertCircle,
  Search,
  Crosshair,
  X,
  ChevronDown,
  Scale,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Cell,
  RadialBarChart,
  RadialBar,
  PolarAngleAxis,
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

const WEAPON_PALETTE = [
  '#f43f5e', // Crimson (Primary threat)
  '#60a5fa', // Ice Blue
  '#38bdf8', // Electric Cyan
  '#a78bfa', // Soft Violet
  '#e4e4e7', // Stark White-Zinc
  '#fb923c', // Amber Signal
  '#34d399', // Emerald
];

// Reusable endpoint hook with AbortController & retry
const useProfilingEndpoint = (endpoint, transform, refreshKey) => {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retryTick, setRetryTick] = useState(0);

  const retry = useCallback(() => setRetryTick((c) => c + 1), []);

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
  }, [endpoint, transform, refreshKey, retryTick]);

  return { data, loading, error, retry };
};

// ============================================================================
// SHARED OBSIDIAN TELEMETRY PRIMITIVES
// ============================================================================
const PanelSkeleton = ({ variant = 'list' }) => {
  if (variant === 'pyramid') {
    return (
      <div className="p-6 space-y-3.5 animate-pulse">
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="grid grid-cols-11 items-center gap-2">
            <div className="col-span-4 h-4 bg-white/[0.05] ml-auto w-3/4" />
            <div className="col-span-3 h-4 bg-white/[0.04]" />
            <div className="col-span-4 h-4 bg-white/[0.05] w-2/3" />
          </div>
        ))}
      </div>
    );
  }
  if (variant === 'radial') {
    return (
      <div className="p-6 flex flex-col lg:flex-row items-center gap-8 h-[360px] animate-pulse">
        <div className="w-56 h-56 rounded-full border-[16px] border-white/[0.05] shrink-0 mx-auto" />
        <div className="flex-1 w-full space-y-2.5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-9 bg-white/[0.04]" />
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="p-5 space-y-2.5 animate-pulse">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-14 bg-white/[0.04]" />
      ))}
    </div>
  );
};

const PanelError = ({ message, onRetry }) => (
  <div className="h-[280px] flex flex-col items-center justify-center text-center px-6">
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
  skeletonVariant = 'list',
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

const ObsidianBarTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  const entry = payload[0];
  return (
    <div className="bg-[#090b0f]/95 backdrop-blur-md border border-white/[0.15] px-3.5 py-2.5 shadow-2xl min-w-[160px]">
      <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-400 border-b border-white/[0.08] pb-1 mb-1.5">
        {label}
      </p>
      <div className="flex items-center justify-between gap-4 text-xs font-mono">
        <span className="text-zinc-300">Incidents</span>
        <span className="text-white font-semibold tabular-nums">
          {formatNumber(entry.value)}
        </span>
      </div>
    </div>
  );
};

// ============================================================================
// 1. REPEAT OFFENDERS SUBJECT DOSSIER (SEARCH + FILTER + EXPANDABLE INTEL)
// ============================================================================
const RepeatOffendersDossier = ({ refreshKey }) => {
  const [topN, setTopN] = useState(8);
  const [searchTerm, setSearchTerm] = useState('');
  const [genderFilter, setGenderFilter] = useState('ALL');
  const [expandedId, setExpandedId] = useState(null);

  const transformOffenders = useCallback(
    (raw) =>
      raw.map((o, idx) => ({
        id: `${o.accusedname || 'subject'}-${idx}`,
        rank: idx + 1,
        name: (o.accusedname || 'Unidentified Subject').trim(),
        gender: (o.gender || 'Unknown').trim(),
        age: o.ageyear ?? 'N/A',
        cases: Number(o.case_count) || 0,
      })),
    []
  );

  const { data, loading, error, retry } = useProfilingEndpoint(
    `/repeat_offenders?top_n=${topN}`,
    transformOffenders,
    refreshKey
  );

  const { filtered, maxCases, totalWatchlistCases } = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = data.filter((o) => {
      const matchesName = !q || o.name.toLowerCase().includes(q);
      const matchesGender =
        genderFilter === 'ALL' || o.gender.toUpperCase().startsWith(genderFilter);
      return matchesName && matchesGender;
    });
    const max = Math.max(...data.map((o) => o.cases), 1);
    const total = data.reduce((s, o) => s + o.cases, 0);
    return { filtered: list, maxCases: max, totalWatchlistCases: total };
  }, [data, searchTerm, genderFilter]);

  const getThreatTier = (cases) => {
    const ratio = cases / maxCases;
    if (ratio >= 0.75) return { label: 'CRITICAL', cls: 'border-rose-500/40 bg-rose-500/10 text-rose-300' };
    if (ratio >= 0.45) return { label: 'HIGH', cls: 'border-blue-400/40 bg-blue-500/10 text-blue-300' };
    return { label: 'ELEVATED', cls: 'border-white/[0.12] bg-white/[0.04] text-zinc-300' };
  };

  return (
    <TelemetryPanel
      code="prof.watchlist"
      title="Repeat Offenders Watchlist"
      subtitle="High-recidivism subject dossier • click row to inspect"
      icon={UserX}
      className="xl:col-span-5"
      loading={loading}
      error={error}
      onRetry={retry}
      skeletonVariant="list"
      headerRight={
        <div className="inline-flex border border-white/[0.1] bg-[#07080a] text-[10px] font-mono">
          {[8, 15, 25].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setTopN(n)}
              className={cn(
                'px-2 py-1 transition-colors cursor-pointer',
                topN === n ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
              )}
            >
              T{n}
            </button>
          ))}
        </div>
      }
    >
      <div className="p-5 flex flex-col flex-1">
        {/* Filter Toolbar */}
        <div className="flex items-center gap-2 mb-3.5">
          <div className="relative flex-1">
            <Search
              size={12}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter subject:name..."
              className="w-full bg-[#0b0d12] border border-white/[0.08] focus:border-blue-400/60 pl-8 pr-7 py-1.5 text-xs font-mono text-zinc-200 placeholder:text-zinc-600 outline-none"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Clear filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="inline-flex border border-white/[0.1] bg-[#07080a] text-[10px] font-mono shrink-0">
            {[
              { id: 'ALL', label: 'ALL' },
              { id: 'M', label: 'M' },
              { id: 'F', label: 'F' },
            ].map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGenderFilter(g.id)}
                className={cn(
                  'px-2 py-1.5 transition-colors cursor-pointer',
                  genderFilter === g.id
                    ? 'bg-white text-black font-bold'
                    : 'text-zinc-400 hover:text-white'
                )}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>

        {/* Monospace Subject Feed */}
        <div className="space-y-1.5 h-[365px] overflow-y-auto pr-1">
          {filtered.map((o) => {
            const intensityPct = (o.cases / maxCases) * 100;
            const isExpanded = expandedId === o.id;
            const tier = getThreatTier(o.cases);

            return (
              <div
                key={o.id}
                className={cn(
                  'border transition-colors',
                  isExpanded
                    ? 'bg-[#0b0e14] border-rose-500/40'
                    : 'bg-[#090b0f]/70 border-white/[0.06] hover:border-white/[0.14]'
                )}
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : o.id)}
                  className="w-full text-left px-3.5 py-2.5 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={cn(
                          'w-6 h-6 flex items-center justify-center text-[11px] font-mono font-bold border shrink-0',
                          o.rank === 1
                            ? 'border-rose-500/60 bg-rose-500/15 text-rose-300'
                            : o.rank <= 3
                            ? 'border-blue-400/50 bg-blue-500/10 text-blue-300'
                            : 'border-white/[0.1] bg-[#07080a] text-zinc-500'
                        )}
                      >
                        {String(o.rank).padStart(2, '0')}
                      </span>

                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-medium text-white truncate">
                          {o.name}
                        </p>
                        <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-500 mt-0.5">
                          <span>{o.gender.toUpperCase()}</span>
                          <span>·</span>
                          <span>AGE {o.age}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <span className="text-base font-mono font-semibold text-white tabular-nums leading-none">
                          {formatNumber(o.cases)}
                        </span>
                        <span className="block text-[9px] font-mono uppercase tracking-[0.16em] text-zinc-500 mt-0.5">
                          FIRs
                        </span>
                      </div>
                      <ChevronDown
                        size={13}
                        className={cn(
                          'text-zinc-500 transition-transform duration-200',
                          isExpanded && 'rotate-180 text-white'
                        )}
                      />
                    </div>
                  </div>

                  {/* Hairline Recidivism Intensity Bar */}
                  <div className="mt-2 h-0.5 w-full bg-white/[0.06]">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${Math.max(intensityPct, 4)}%`,
                        backgroundColor: o.rank <= 2 ? '#f43f5e' : '#60a5fa',
                      }}
                    />
                  </div>
                </button>

                {/* Expandable Subject Dossier Drawer */}
                <AnimatePresence initial={false}>
                  {isExpanded && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18 }}
                      className="overflow-hidden border-t border-white/[0.06] bg-[#07080a]"
                    >
                      <div className="px-3.5 py-2.5 grid grid-cols-3 gap-2 text-[10px] font-mono">
                        <div>
                          <span className="text-zinc-500 block mb-1">THREAT TIER</span>
                          <span className={cn('px-1.5 py-0.5 border font-semibold', tier.cls)}>
                            {tier.label}
                          </span>
                        </div>
                        <div>
                          <span className="text-zinc-500 block mb-1">TOP-{topN} SHARE</span>
                          <span className="text-white font-semibold tabular-nums">
                            {formatPercent(o.cases, totalWatchlistCases)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-zinc-500 block mb-1">INDEX</span>
                          <span className="text-blue-400 font-semibold tabular-nums">
                            {intensityPct.toFixed(0)} / 100
                          </span>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}

          {filtered.length === 0 && (
            <div className="h-full flex flex-col items-center justify-center text-zinc-600 gap-2 py-10">
              <ShieldAlert size={22} className="opacity-50" />
              <p className="text-xs font-mono">
                {data.length === 0
                  ? 'no repeat offender records'
                  : 'no subjects match filter'}
              </p>
            </div>
          )}
        </div>

        {/* Footer Watchlist Summary */}
        <div className="flex items-center justify-between mt-3 pt-3 border-t border-white/[0.08] text-[11px] font-mono text-zinc-500">
          <span>showing {filtered.length} subjects</span>
          <span className="text-zinc-300 tabular-nums">
            {formatNumber(totalWatchlistCases)} combined FIRs
          </span>
        </div>
      </div>
    </TelemetryPanel>
  );
};

// ============================================================================
// 2. MIRRORED OFFENDER VS. VICTIM BUTTERFLY PYRAMID
// ============================================================================
const GENDER_FILTERS = ['ALL', 'Male', 'Female', 'Other'];

const MirroredDemographicsPyramid = ({ refreshKey }) => {
  const [offendersRaw, setOffendersRaw] = useState([]);
  const [victimsRaw, setVictimsRaw] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retryTick, setRetryTick] = useState(0);

  const [genderFilter, setGenderFilter] = useState('ALL');
  const [scaleMode, setScaleMode] = useState('count'); // 'count' | 'percent'
  const [hoveredAge, setHoveredAge] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.all([
      api.get('/offender_demographics', { signal: controller.signal }),
      api.get('/victim_demographics', { signal: controller.signal }),
    ])
      .then(([offRes, vicRes]) => {
        setOffendersRaw(Array.isArray(offRes.data) ? offRes.data : []);
        setVictimsRaw(Array.isArray(vicRes.data) ? vicRes.data : []);
      })
      .catch((err) => {
        if (axios.isCancel(err) || err.name === 'CanceledError') return;
        setError('Unable to load demographic cohort telemetry.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [refreshKey, retryTick]);

  const { rows, totalOffenders, totalVictims, maxSideVal } = useMemo(() => {
    const map = {};

    const normalizeGender = (g) =>
      g === 'Male' || g === 'Female' ? g : 'Other';

    const ensure = (ageGroup) => {
      if (!map[ageGroup]) {
        map[ageGroup] = {
          ageGroup,
          offender: 0,
          victim: 0,
        };
      }
      return map[ageGroup];
    };

    offendersRaw.forEach((d) => {
      const g = normalizeGender(d.gender);
      if (genderFilter !== 'ALL' && g !== genderFilter) return;
      ensure(d.age_group || 'Unknown').offender += Number(d.count) || 0;
    });

    victimsRaw.forEach((d) => {
      const g = normalizeGender(d.gender);
      if (genderFilter !== 'ALL' && g !== genderFilter) return;
      ensure(d.age_group || 'Unknown').victim += Number(d.count) || 0;
    });

    // Sort age brackets naturally by leading number (e.g. 0-17, 18-25, 26-35...)
    const sorted = Object.values(map).sort((a, b) => {
      const numA = parseInt(a.ageGroup, 10);
      const numB = parseInt(b.ageGroup, 10);
      if (!Number.isNaN(numA) && !Number.isNaN(numB)) return numA - numB;
      return a.ageGroup.localeCompare(b.ageGroup);
    });

    const totOff = sorted.reduce((s, r) => s + r.offender, 0);
    const totVic = sorted.reduce((s, r) => s + r.victim, 0);

    const enriched = sorted.map((r) => {
      const offPct = totOff ? (r.offender / totOff) * 100 : 0;
      const vicPct = totVic ? (r.victim / totVic) * 100 : 0;
      return { ...r, offPct, vicPct };
    });

    const maxVal = Math.max(
      ...enriched.map((r) =>
        scaleMode === 'percent'
          ? Math.max(r.offPct, r.vicPct)
          : Math.max(r.offender, r.victim)
      ),
      1
    );

    return {
      rows: enriched,
      totalOffenders: totOff,
      totalVictims: totVic,
      maxSideVal: maxVal,
    };
  }, [offendersRaw, victimsRaw, genderFilter, scaleMode]);

  const activeRow = hoveredAge
    ? rows.find((r) => r.ageGroup === hoveredAge)
    : null;

  const getSkewLabel = (row) => {
    if (!row) return null;
    if (row.offender === 0 && row.victim === 0) return 'balanced';
    if (row.victim === 0) return '100% offender skew';
    if (row.offender === 0) return '100% victim skew';
    if (row.offender >= row.victim) {
      return `${(row.offender / row.victim).toFixed(2)}× offender skew`;
    }
    return `${(row.victim / row.offender).toFixed(2)}× victim skew`;
  };

  return (
    <TelemetryPanel
      code="prof.demographics"
      title="Offender vs. Victim Cohort Pyramid"
      subtitle="Mirrored age-bracket asymmetry matrix • hover any cohort for skew ratio"
      icon={Users}
      className="xl:col-span-7"
      loading={loading}
      error={error}
      onRetry={() => setRetryTick((t) => t + 1)}
      skeletonVariant="pyramid"
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          {/* Gender Cohort Filter */}
          <div className="inline-flex border border-white/[0.1] bg-[#07080a] text-[10px] font-mono">
            {GENDER_FILTERS.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGenderFilter(g)}
                className={cn(
                  'px-2 py-1 transition-colors cursor-pointer',
                  genderFilter === g
                    ? 'bg-white text-black font-bold'
                    : 'text-zinc-400 hover:text-white'
                )}
              >
                {g === 'ALL' ? 'ALL' : g.slice(0, 1).toUpperCase()}
              </button>
            ))}
          </div>

          {/* Count / % Share Toggle */}
          <div className="inline-flex border border-white/[0.1] bg-[#07080a] text-[10px] font-mono">
            {[
              { id: 'count', label: '#' },
              { id: 'percent', label: '%' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setScaleMode(m.id)}
                className={cn(
                  'px-2.5 py-1 transition-colors cursor-pointer',
                  scaleMode === m.id
                    ? 'bg-white text-black font-bold'
                    : 'text-zinc-400 hover:text-white'
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="p-5 flex flex-col justify-between flex-1">
        {/* Top Axis Column Headers */}
        <div className="grid grid-cols-11 items-end pb-3 mb-3 border-b border-white/[0.08] text-[10px] font-mono uppercase tracking-[0.16em]">
          <div className="col-span-4 flex items-center justify-between text-rose-400">
            <span className="tabular-nums text-zinc-400">
              {formatNumber(totalOffenders)}
            </span>
            <span className="font-semibold">← Offenders</span>
          </div>
          <div className="col-span-3 text-center text-zinc-500">Age Cohort</div>
          <div className="col-span-4 flex items-center justify-between text-blue-400">
            <span className="font-semibold">Victims →</span>
            <span className="tabular-nums text-zinc-400">
              {formatNumber(totalVictims)}
            </span>
          </div>
        </div>

        {/* Mirrored Butterfly Rows */}
        <div className="space-y-2.5 my-auto py-1">
          {rows.map((row) => {
            const offMetric = scaleMode === 'percent' ? row.offPct : row.offender;
            const vicMetric = scaleMode === 'percent' ? row.vicPct : row.victim;
            const offWidth = (offMetric / maxSideVal) * 100;
            const vicWidth = (vicMetric / maxSideVal) * 100;
            const isHovered = hoveredAge === row.ageGroup;
            const isDimmed = hoveredAge !== null && !isHovered;

            return (
              <div
                key={row.ageGroup}
                onMouseEnter={() => setHoveredAge(row.ageGroup)}
                onMouseLeave={() => setHoveredAge(null)}
                className={cn(
                  'grid grid-cols-11 items-center gap-2 py-1.5 px-2 border transition-all duration-150 cursor-crosshair',
                  isHovered
                    ? 'bg-white/[0.04] border-white/[0.16]'
                    : 'border-transparent hover:bg-white/[0.02]',
                  isDimmed && 'opacity-40'
                )}
              >
                {/* Left: Offender Bar (grows right-to-left) */}
                <div className="col-span-4 flex items-center justify-end gap-2.5">
                  <span className="text-[11px] font-mono tabular-nums text-zinc-300 shrink-0">
                    {scaleMode === 'percent'
                      ? `${row.offPct.toFixed(1)}%`
                      : formatCompact(row.offender)}
                  </span>
                  <div className="flex-1 h-4 bg-white/[0.04] flex justify-end overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.max(offWidth, offMetric > 0 ? 3 : 0)}%` }}
                      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                      className="h-full bg-gradient-to-l from-rose-500 to-rose-500/55"
                    />
                  </div>
                </div>

                {/* Center: Monospace Age Bracket */}
                <div className="col-span-3 text-center">
                  <span
                    className={cn(
                      'inline-block px-2 py-0.5 text-[11px] font-mono border',
                      isHovered
                        ? 'border-white/30 bg-white/[0.08] text-white font-semibold'
                        : 'border-white/[0.08] bg-[#090b0f] text-zinc-300'
                    )}
                  >
                    {row.ageGroup}
                  </span>
                </div>

                {/* Right: Victim Bar (grows left-to-right) */}
                <div className="col-span-4 flex items-center justify-start gap-2.5">
                  <div className="flex-1 h-4 bg-white/[0.04] flex justify-start overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.max(vicWidth, vicMetric > 0 ? 3 : 0)}%` }}
                      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                      className="h-full bg-gradient-to-r from-blue-400 to-blue-400/55"
                    />
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-zinc-300 shrink-0">
                    {scaleMode === 'percent'
                      ? `${row.vicPct.toFixed(1)}%`
                      : formatCompact(row.victim)}
                  </span>
                </div>
              </div>
            );
          })}

          {rows.length === 0 && (
            <div className="py-16 text-center text-xs font-mono text-zinc-600">
              no demographic cohort records available
            </div>
          )}
        </div>

        {/* Bottom Asymmetry Telemetry HUD */}
        <div className="flex flex-wrap items-center justify-between gap-3 mt-4 pt-3.5 border-t border-white/[0.08] text-[11px] font-mono">
          {activeRow ? (
            <>
              <div className="flex items-center gap-2 text-zinc-300">
                <Scale size={12} className="text-blue-400" />
                <span>
                  cohort <strong className="text-white">{activeRow.ageGroup}</strong>:{' '}
                  <strong className="text-rose-400">
                    {formatNumber(activeRow.offender)}
                  </strong>{' '}
                  offenders vs.{' '}
                  <strong className="text-blue-400">
                    {formatNumber(activeRow.victim)}
                  </strong>{' '}
                  victims
                </span>
              </div>
              <span className="text-white font-semibold">{getSkewLabel(activeRow)}</span>
            </>
          ) : (
            <>
              <span className="text-zinc-500">
                filter: <strong className="text-zinc-300">{genderFilter}</strong> · hover row for skew ratio
              </span>
              <span className="text-zinc-400 tabular-nums">
                ratio:{' '}
                <strong className="text-white">
                  {totalVictims > 0
                    ? `${(totalOffenders / totalVictims).toFixed(2)} : 1`
                    : '—'}
                </strong>{' '}
                (offender:victim)
              </span>
            </>
          )}
        </div>
      </div>
    </TelemetryPanel>
  );
};

// ============================================================================
// 3. WEAPON CLASSIFICATION TELEMETRY HUD (RADIAL + RANKED BAR + PIN LOCK)
// ============================================================================
const WeaponClassificationHUD = ({ refreshKey }) => {
  const [viewMode, setViewMode] = useState('radial'); // 'radial' | 'bar'
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const [pinnedIdx, setPinnedIdx] = useState(null);

  const transformWeapons = useCallback((raw) => {
    return raw
      .filter((w) => Number(w.count) > 0)
      .sort((a, b) => Number(b.count) - Number(a.count))
      .slice(0, 7)
      .map((w, idx) => ({
        name: w.weapon || w.name || w.weapon_type || `Class ${idx + 1}`,
        count: Number(w.count) || 0,
        fill: WEAPON_PALETTE[idx % WEAPON_PALETTE.length],
      }));
  }, []);

  const { data: weapons, loading, error, retry } = useProfilingEndpoint(
    '/weapon_usage',
    transformWeapons,
    refreshKey
  );

  const { totalCount, maxCount, radialData } = useMemo(() => {
    const total = weapons.reduce((s, w) => s + w.count, 0);
    const max = Math.max(...weapons.map((w) => w.count), 1);
    return {
      totalCount: total,
      maxCount: max,
      radialData: [...weapons].reverse(),
    };
  }, [weapons]);

  const activeIdx = hoveredIdx ?? pinnedIdx;
  const activeWeapon = activeIdx !== null ? weapons[activeIdx] : null;

  return (
    <TelemetryPanel
      code="prof.weapons"
      title="Weapon Classification Telemetry"
      subtitle="Synchronized radial & ranked analysis • click any class to lock center HUD"
      icon={Swords}
      loading={loading}
      error={error}
      onRetry={retry}
      skeletonVariant="radial"
      headerRight={
        <div className="inline-flex border border-white/[0.1] bg-[#07080a] text-[10px] font-mono">
          {[
            { id: 'radial', label: 'RADIAL' },
            { id: 'bar', label: 'RANKED' },
          ].map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setViewMode(v.id)}
              className={cn(
                'px-3 py-1 transition-colors cursor-pointer',
                viewMode === v.id
                  ? 'bg-white text-black font-bold'
                  : 'text-zinc-400 hover:text-white'
              )}
            >
              {v.label}
            </button>
          ))}
        </div>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 items-center">
        {/* Left: Obsidian Dot-Grid Visualization Stage */}
        <div
          className="lg:col-span-7 h-[350px] sm:h-[400px] relative flex items-center justify-center bg-[#050608] p-4"
          style={{
            backgroundImage: 'radial-gradient(rgba(255,255,255,0.05) 1px, transparent 1px)',
            backgroundSize: '22px 22px',
          }}
        >
          {viewMode === 'radial' ? (
            <>
              <ResponsiveContainer width="100%" height="100%">
                <RadialBarChart
                  cx="50%"
                  cy="50%"
                  innerRadius="30%"
                  outerRadius="96%"
                  data={radialData}
                  startAngle={215}
                  endAngle={-145}
                  barSize={16}
                >
                  <PolarAngleAxis
                    type="number"
                    domain={[0, maxCount]}
                    angleAxisId={0}
                    tick={false}
                  />
                  <RadialBar
                    background={{ fill: 'rgba(255,255,255,0.04)' }}
                    dataKey="count"
                    cornerRadius={2}
                    animationDuration={950}
                    onMouseEnter={(entry) => {
                      const origIdx = weapons.findIndex((w) => w.name === entry.name);
                      if (origIdx !== -1) setHoveredIdx(origIdx);
                    }}
                    onMouseLeave={() => setHoveredIdx(null)}
                    onClick={(entry) => {
                      const origIdx = weapons.findIndex((w) => w.name === entry.name);
                      if (origIdx !== -1) {
                        setPinnedIdx((prev) => (prev === origIdx ? null : origIdx));
                      }
                    }}
                  >
                    {radialData.map((entry) => {
                      const origIdx = weapons.findIndex((w) => w.name === entry.name);
                      const isDimmed = activeIdx !== null && activeIdx !== origIdx;
                      return (
                        <Cell
                          key={entry.name}
                          fill={entry.fill}
                          fillOpacity={isDimmed ? 0.2 : 1}
                          style={{
                            cursor: 'pointer',
                            transition: 'fill-opacity 160ms ease',
                          }}
                        />
                      );
                    })}
                  </RadialBar>
                </RadialBarChart>
              </ResponsiveContainer>

              {/* Center Monospace Telemetry Readout */}
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-6">
                <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-500 max-w-[130px] truncate">
                  {activeWeapon ? activeWeapon.name : 'total_logged'}
                </span>
                <span className="text-3xl font-mono font-medium text-white tabular-nums mt-1">
                  {formatCompact(activeWeapon ? activeWeapon.count : totalCount)}
                </span>
                <span
                  className="text-xs font-mono font-semibold mt-1"
                  style={{ color: activeWeapon ? activeWeapon.fill : '#71717a' }}
                >
                  {activeWeapon
                    ? `${formatPercent(activeWeapon.count, totalCount)} share`
                    : `top ${weapons.length} classes`}
                </span>
              </div>
            </>
          ) : (
            <div className="w-full h-full px-2 py-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={weapons}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
                  barSize={18}
                >
                  <CartesianGrid
                    strokeDasharray="2 4"
                    horizontal
                    vertical={false}
                    stroke="rgba(255,255,255,0.06)"
                  />
                  <XAxis
                    type="number"
                    tickFormatter={formatCompact}
                    tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'monospace' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    dataKey="name"
                    type="category"
                    tick={{ fill: '#d4d4d8', fontSize: 10, fontFamily: 'monospace' }}
                    axisLine={false}
                    tickLine={false}
                    width={110}
                  />
                  <RechartsTooltip
                    content={<ObsidianBarTooltip />}
                    cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                  />
                  <Bar
                    dataKey="count"
                    radius={[0, 2, 2, 0]}
                    animationDuration={800}
                    onMouseEnter={(_, idx) => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    onClick={(_, idx) =>
                      setPinnedIdx((prev) => (prev === idx ? null : idx))
                    }
                  >
                    {weapons.map((entry, idx) => (
                      <Cell
                        key={entry.name}
                        fill={entry.fill}
                        fillOpacity={activeIdx !== null && activeIdx !== idx ? 0.25 : 1}
                        style={{
                          cursor: 'pointer',
                          transition: 'fill-opacity 160ms ease',
                        }}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Right: Synchronized Hairline Classification Output */}
        <div className="lg:col-span-5 p-5 sm:p-6 border-t lg:border-t-0 lg:border-l border-white/[0.08] h-full flex flex-col justify-center">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/[0.08]">
            <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-400">
              <Crosshair size={12} className="text-rose-400" />
              <span>classification.output</span>
            </div>
            <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
              {formatNumber(totalCount)} total
            </span>
          </div>

          <div className="space-y-2">
            {weapons.map((entry, idx) => {
              const pct = totalCount ? (entry.count / totalCount) * 100 : 0;
              const relWidth = (entry.count / maxCount) * 100;
              const isActive = activeIdx === idx;
              const isPinned = pinnedIdx === idx;

              return (
                <button
                  type="button"
                  key={entry.name}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onClick={() =>
                    setPinnedIdx((prev) => (prev === idx ? null : idx))
                  }
                  className={cn(
                    'w-full text-left px-3 py-2.5 border transition-colors cursor-pointer',
                    isActive
                      ? 'bg-white/[0.06] border-white/[0.18]'
                      : 'bg-[#090b0f]/60 border-white/[0.06] hover:bg-white/[0.03]'
                  )}
                >
                  <div className="flex items-center justify-between gap-3 mb-1.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2 h-2 shrink-0"
                        style={{ backgroundColor: entry.fill }}
                      />
                      <span className="text-xs sm:text-sm font-medium text-zinc-200 capitalize truncate">
                        {entry.name}
                      </span>
                      {isPinned && (
                        <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 border border-rose-500/40 bg-rose-500/10 text-rose-300">
                          LOCKED
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums text-xs">
                      <span className="text-white font-semibold">
                        {formatNumber(entry.count)}
                      </span>
                      <span className="text-zinc-500 w-10 text-right text-[11px]">
                        {pct.toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  <div className="h-0.5 w-full bg-white/[0.06]">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${Math.max(relWidth, 3)}%`,
                        backgroundColor: entry.fill,
                        opacity: activeIdx === null || isActive ? 1 : 0.3,
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </TelemetryPanel>
  );
};

// ============================================================================
// MAIN SECTION EXPORT
// ============================================================================
const ProfilingSection = ({ children }) => {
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
            module.05 · subject_profiling
          </p>
          <h2 className="text-2xl font-semibold text-white tracking-tight">
            Subject Profiling & Threat Telemetry
          </h2>
          <p className="text-xs text-zinc-500 mt-1">
            Recidivism watchlist dossiers, mirrored offender-victim demographics, and weapon classification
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
            Sync Profiling
          </button>
        </div>
      </div>

      {/* Top Row: Watchlist Dossier (5 cols) + Mirrored Butterfly Pyramid (7 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <RepeatOffendersDossier refreshKey={refreshKey} />
        <MirroredDemographicsPyramid refreshKey={refreshKey} />
      </div>

      {/* Bottom Row: Full-Width Weapon Classification Telemetry HUD */}
      <WeaponClassificationHUD refreshKey={refreshKey} />

      {/* Optional Composition Slot */}
      {children}
    </div>
  );
};

export default ProfilingSection;