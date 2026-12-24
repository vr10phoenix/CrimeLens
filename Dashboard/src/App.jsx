import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Send,
  User,
  Activity,
  AlertTriangle,
  BrainCircuit,
  Network,
  BarChart3,
  Crosshair,
  Zap,
  Fingerprint,
  ChevronRight,
  Radio,
  X,
  Copy,
  Check,
  Trash2,
  RefreshCw,
  Terminal,
  Command,
  Maximize2,
  Minimize2,
  Search,
  Sparkles,
  SlidersHorizontal,
  ArrowUpRight,
  CornerDownLeft,
  Orbit,
  Grid,
  Cpu,
  TrendingUp,
  FileSearch,
  RotateCw,
} from 'lucide-react';
import axios from 'axios';
import AnalyticsPage from './pages/AnalyticsPage';
import NetworkSection from './components/NetworkSection';
import ErrorBoundary from './components/ErrorBoundary';

const CHAT_API = 'http://localhost:8000/api/chat';
const INTEL_ROOT = 'http://localhost:8001';
const INTEL_API = `${INTEL_ROOT}/api`;

const LIQUID_EASE = [0.16, 1, 0.3, 1];

const WORKBENCHES = [
  { id: 'analytics', num: '01', label: 'Analytics', code: 'ANALYTICS_CORE', icon: BarChart3 },
  { id: 'ml', num: '02', label: 'Predictive AI', code: 'ML_INFERENCE', icon: BrainCircuit },
  { id: 'network', num: '03', label: 'Topology', code: 'NEO4J_GRAPH', icon: Network },
];

const QUICK_PROMPTS = [
  { code: 'qry.syndicate', text: 'Pull arrest records for Syndicate Alpha' },
  { code: 'qry.cyber', text: 'Analyze cybercrime trends for Q3 in Bengaluru' },
  { code: 'qry.maritime', text: 'Cross-reference Mangaluru port manifests' },
  { code: 'qry.warrants', text: 'List pending warrants in Hubballi' },
];

const TIER_STYLES = {
  CRITICAL: { text: 'text-rose-400', border: 'border-rose-500/40', bg: 'bg-rose-500/10', hex: '#f43f5e' },
  HIGH: { text: 'text-amber-400', border: 'border-amber-500/40', bg: 'bg-amber-500/10', hex: '#f59e0b' },
  ELEVATED: { text: 'text-blue-400', border: 'border-blue-400/35', bg: 'bg-blue-500/10', hex: '#60a5fa' },
  BASELINE: { text: 'text-emerald-400', border: 'border-emerald-500/35', bg: 'bg-emerald-500/10', hex: '#34d399' },
};

const getRiskTier = (score, explicitTier) => {
  if (explicitTier && TIER_STYLES[explicitTier]) return explicitTier;
  const s = Number(score) || 0;
  if (s >= 80) return 'CRITICAL';
  if (s >= 60) return 'HIGH';
  if (s >= 40) return 'ELEVATED';
  return 'BASELINE';
};

const formatLocalTimestamp = (dateObj) => {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  const time = dateObj.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return `${y}-${m}-${d} ${time}`;
};

// ============================================================================
// 0. HYPERGRAPH MARK, CONSTELLATION CANVAS & PROPHET FORECAST CHART
// ============================================================================
const HypergraphMark = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" className="shrink-0">
    <circle cx="12" cy="12" r="3" stroke="#60a5fa" strokeWidth="1.5" />
    <circle cx="12" cy="12" r="1" fill="#ffffff" />
    <path
      d="M12 3V9M12 15V21M4.2 7.5L9.4 10.5M14.6 13.5L19.8 16.5M19.8 7.5L14.6 10.5M9.4 13.5L4.2 16.5"
      stroke="rgba(255,255,255,0.45)"
      strokeWidth="1.2"
    />
    <circle cx="12" cy="3" r="1.4" fill="#93c5fd" />
    <circle cx="19.8" cy="7.5" r="1.4" fill="#ffffff" />
    <circle cx="19.8" cy="16.5" r="1.4" fill="#60a5fa" />
    <circle cx="12" cy="21" r="1.4" fill="#ffffff" />
    <circle cx="4.2" cy="16.5" r="1.4" fill="#93c5fd" />
    <circle cx="4.2" cy="7.5" r="1.4" fill="#ffffff" />
  </svg>
);

const VectorConstellationCanvas = ({ districts, threshold, onSelectDistrict }) => {
  const [hoveredId, setHoveredId] = useState(null);

  const hasMlRisk = useMemo(
    () => districts.some((d) => (Number(d.avg_risk_score) || 0) > 0),
    [districts]
  );
  const maxCases = useMemo(
    () => Math.max(...districts.map((d) => Number(d.case_count) || 0), 1),
    [districts]
  );

  const { bgStars, nodes } = useMemo(() => {
    const stars = Array.from({ length: 140 }, (_, i) => {
      const angle = i * 2.39996;
      const radius = 14 + Math.sqrt(i / 140) * 165;
      return {
        id: `s-${i}`,
        cx: 220 + Math.cos(angle) * radius * 1.15,
        cy: 170 + Math.sin(angle) * radius * 0.88,
        r: i % 4 === 0 ? 1.3 : 0.75,
        opacity: 0.14 + (i % 5) * 0.08,
      };
    });

    const slice = districts.slice(0, 32);
    const mapped = slice.map((d, i) => {
      const cases = Number(d.case_count) || 0;
      const mlAvg = Number(d.avg_risk_score) || 0;
      const relativeRisk = Math.min(100, Math.round((cases / maxCases) * 100));
      const risk = hasMlRisk ? mlAvg : relativeRisk;
      const tier = getRiskTier(risk, hasMlRisk ? d.risk_tier : undefined);
      const angle = (i / Math.max(slice.length, 1)) * Math.PI * 2 - Math.PI / 2;
      const distFromCore = 30 + ((100 - Math.min(100, risk)) / 100) * 116;

      return {
        id: d.districtid != null ? `d-${d.districtid}` : `d-${d.districtname || i}`,
        district: d.districtname || 'Unknown',
        cases,
        heinousCases: Number(d.heinous_cases) || 0,
        highRiskCount: Number(d.high_risk_count) || 0,
        scoredAccused: Number(d.scored_accused) || 0,
        risk: Number(risk.toFixed(1)),
        tier,
        cx: 220 + Math.cos(angle) * distFromCore * 1.15,
        cy: 170 + Math.sin(angle) * distFromCore * 0.85,
      };
    });

    return { bgStars: stars, nodes: mapped };
  }, [districts, maxCases, hasMlRisk]);

  const hoveredNode = nodes.find((n) => n.id === hoveredId);

  return (
    <div className="relative w-full h-[360px] flex items-center justify-center overflow-hidden bg-[#030406]">
      <div
        className="pointer-events-none absolute w-72 h-72 rounded-full blur-3xl opacity-35"
        style={{
          background:
            'radial-gradient(circle, rgba(96,165,250,0.45) 0%, rgba(244,63,94,0.18) 45%, rgba(3,4,6,0) 75%)',
        }}
      />

      <svg viewBox="0 0 440 340" className="w-full h-full max-w-[560px] select-none">
        <defs>
          <radialGradient id="coreGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="30%" stopColor="#60a5fa" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#60a5fa" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="220" cy="170" r="48" fill="none" stroke="rgba(255,255,255,0.06)" strokeDasharray="2 4" />
        <circle cx="220" cy="170" r="102" fill="none" stroke="rgba(255,255,255,0.04)" strokeDasharray="2 6" />
        <circle cx="220" cy="170" r="154" fill="none" stroke="rgba(255,255,255,0.025)" />

        {bgStars.map((s) => (
          <circle key={s.id} cx={s.cx} cy={s.cy} r={s.r} fill="#ffffff" opacity={s.opacity} />
        ))}

        <circle cx="220" cy="170" r="24" fill="url(#coreGlow)" />
        <circle cx="220" cy="170" r="2.5" fill="#ffffff" />

        {nodes.map((n) => {
          const active = n.risk >= threshold;
          const isHovered = hoveredId === n.id;
          const color = TIER_STYLES[n.tier]?.hex || '#60a5fa';
          return (
            <line
              key={`line-${n.id}`}
              x1="220"
              y1="170"
              x2={n.cx}
              y2={n.cy}
              stroke={color}
              strokeWidth={isHovered ? 1.5 : 0.7}
              strokeOpacity={!active ? 0.04 : isHovered ? 0.92 : n.tier === 'CRITICAL' ? 0.45 : 0.2}
              style={{ transition: 'all 220ms ease' }}
            />
          );
        })}

        {nodes.map((n) => {
          const active = n.risk >= threshold;
          const isHovered = hoveredId === n.id;
          const fill = TIER_STYLES[n.tier]?.hex || '#94a3b8';

          return (
            <g
              key={n.id}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredId(n.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={() => onSelectDistrict(n)}
            >
              {isHovered && (
                <circle
                  cx={n.cx}
                  cy={n.cy}
                  r="11"
                  fill="none"
                  stroke={fill}
                  strokeWidth="1"
                  strokeOpacity="0.7"
                />
              )}
              <circle
                cx={n.cx}
                cy={n.cy}
                r={isHovered ? 5 : n.tier === 'CRITICAL' ? 3.8 : 2.7}
                fill={fill}
                opacity={active ? 1 : 0.14}
                style={{ transition: 'all 180ms ease' }}
              />
            </g>
          );
        })}
      </svg>

      <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between gap-2 text-[11px] font-mono pointer-events-none">
        {hoveredNode ? (
          <>
            <span className="text-white bg-[#07090d]/90 border border-white/[0.12] px-2.5 py-1 backdrop-blur-md truncate">
              sector://{hoveredNode.district}
            </span>
            <span
              className={`px-2.5 py-1 bg-[#07090d]/90 border border-white/[0.12] backdrop-blur-md tabular-nums shrink-0 ${
                TIER_STYLES[hoveredNode.tier]?.text || 'text-blue-400'
              }`}
            >
              {hoveredNode.risk}% {hasMlRisk ? 'AVG_RISK' : 'VOL_IDX'} · {hoveredNode.cases.toLocaleString()} FIRs
              {hoveredNode.highRiskCount > 0 ? ` · ${hoveredNode.highRiskCount} HR` : ''}
            </span>
          </>
        ) : (
          <>
            <span className="text-zinc-500">
              {hasMlRisk
                ? 'ml_heatmap // avg_risk_score proximity'
                : 'fallback_density // relative FIR volume'}
            </span>
            <span className="text-zinc-500">click node to dispatch AIP</span>
          </>
        )}
      </div>
    </div>
  );
};

// Zero-dependency SVG Prophet Time-Series + Confidence Band Chart
const ProphetForecastChart = ({ forecast, horizon, onChangeHorizon, loading }) => {
  const [hoverIdx, setHoverIdx] = useState(null);

  const visibleSeries = useMemo(() => {
    const all = Array.isArray(forecast?.series) ? forecast.series : [];
    if (all.length <= 30) return all;
    const historyPts = all.filter((p) => !p.is_forecast).slice(-18);
    const futurePts = all.filter((p) => p.is_forecast);
    return [...historyPts, ...futurePts];
  }, [forecast]);

  if (loading) {
    return (
      <div className="h-[360px] flex items-center justify-center font-mono text-xs text-zinc-500 animate-pulse">
        computing_prophet_horizon...
      </div>
    );
  }

  if (!visibleSeries.length) {
    return (
      <div className="h-[360px] flex flex-col items-center justify-center p-6 text-center font-mono">
        <TrendingUp size={20} className="text-zinc-600 mb-2" />
        <p className="text-xs text-zinc-400">Prophet forecast model is unavailable or unloaded.</p>
        <p className="text-[10px] text-zinc-600 mt-1">
          Verify Models/forecast_model.pkl via GET /ready
        </p>
      </div>
    );
  }

  const width = 620;
  const height = 250;
  const pad = { top: 18, right: 20, bottom: 32, left: 48 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const maxUpper = Math.max(...visibleSeries.map((p) => Number(p.upper_bound) || 0), 1);
  const yMax = Math.ceil(maxUpper * 1.12);
  const xStep = innerW / Math.max(visibleSeries.length - 1, 1);

  const xAt = (i) => pad.left + i * xStep;
  const yAt = (val) => pad.top + innerH - (Math.max(0, Number(val) || 0) / yMax) * innerH;

  const firstForecastIdx = visibleSeries.findIndex((p) => p.is_forecast);

  const histPoints =
    firstForecastIdx > 0
      ? visibleSeries.slice(0, firstForecastIdx + 1)
      : visibleSeries.filter((p) => !p.is_forecast);
  const futurePoints =
    firstForecastIdx >= 0 ? visibleSeries.slice(firstForecastIdx) : [];

  const toPath = (pts, startIdx = 0) =>
    pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(startIdx + i).toFixed(1)},${yAt(p.predicted_cases).toFixed(1)}`)
      .join(' ');

  const bandPath =
    futurePoints.length > 1
      ? [
          ...futurePoints.map(
            (p, i) =>
              `${i === 0 ? 'M' : 'L'}${xAt(firstForecastIdx + i).toFixed(1)},${yAt(p.upper_bound).toFixed(1)}`
          ),
          ...[...futurePoints]
            .reverse()
            .map(
              (p, i) =>
                `L${xAt(firstForecastIdx + futurePoints.length - 1 - i).toFixed(1)},${yAt(p.lower_bound).toFixed(1)}`
            ),
          'Z',
        ].join(' ')
      : '';

  const hovered = hoverIdx != null ? visibleSeries[hoverIdx] : null;
  const summary = forecast?.summary || {};
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(yMax * t));

  return (
    <div className="h-[360px] flex flex-col justify-between p-5 bg-[#030406]">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-[11px] font-mono">
          <TrendingUp size={13} className="text-blue-400" />
          <span className="text-white uppercase tracking-[0.14em]">Prophet Forecast</span>
          {forecast?.model_version && (
            <span className="text-zinc-500">v:{forecast.model_version}</span>
          )}
        </div>

        <div className="flex items-center gap-1 border border-white/[0.09] bg-[#07090d] p-0.5 text-[10px] font-mono">
          {[3, 6, 12].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onChangeHorizon(m)}
              className={`px-2 py-1 cursor-pointer transition-colors ${
                horizon === m
                  ? 'bg-white/[0.12] text-white'
                  : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              +{m}M
            </button>
          ))}
        </div>
      </div>

      {/* SVG Plot */}
      <div className="relative flex-1 min-h-0 flex items-center">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-full select-none">
          {/* Horizontal grid + Y labels */}
          {yTicks.map((tick) => {
            const y = yAt(tick);
            return (
              <g key={tick}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={width - pad.right}
                  y2={y}
                  stroke="rgba(255,255,255,0.06)"
                  strokeDasharray="2 4"
                />
                <text
                  x={pad.left - 8}
                  y={y + 3}
                  textAnchor="end"
                  fill="#71717a"
                  fontSize="9"
                  fontFamily="ui-monospace, monospace"
                >
                  {tick.toLocaleString()}
                </text>
              </g>
            );
          })}

          {/* Forecast horizon split line */}
          {firstForecastIdx > 0 && (
            <line
              x1={xAt(firstForecastIdx)}
              y1={pad.top}
              x2={xAt(firstForecastIdx)}
              y2={height - pad.bottom}
              stroke="rgba(96,165,250,0.45)"
              strokeDasharray="3 4"
            />
          )}

          {/* Confidence interval band */}
          {bandPath && <path d={bandPath} fill="rgba(96,165,250,0.16)" stroke="none" />}

          {/* Historical curve */}
          {histPoints.length > 1 && (
            <path
              d={toPath(histPoints, 0)}
              fill="none"
              stroke="rgba(228,228,231,0.75)"
              strokeWidth="1.6"
            />
          )}

          {/* Forecast curve */}
          {futurePoints.length > 1 && (
            <path
              d={toPath(futurePoints, firstForecastIdx)}
              fill="none"
              stroke="#60a5fa"
              strokeWidth="2"
            />
          )}

          {/* Interactive hit points */}
          {visibleSeries.map((pt, i) => (
            <g
              key={pt.date || i}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-crosshair"
            >
              <rect
                x={xAt(i) - xStep / 2}
                y={pad.top}
                width={Math.max(xStep, 8)}
                height={innerH}
                fill="transparent"
              />
              {hoverIdx === i && (
                <>
                  <line
                    x1={xAt(i)}
                    y1={pad.top}
                    x2={xAt(i)}
                    y2={height - pad.bottom}
                    stroke="rgba(255,255,255,0.22)"
                  />
                  <circle
                    cx={xAt(i)}
                    cy={yAt(pt.predicted_cases)}
                    r="4"
                    fill={pt.is_forecast ? '#60a5fa' : '#ffffff'}
                  />
                </>
              )}
              {(i === 0 || i === visibleSeries.length - 1 || i === firstForecastIdx) && (
                <text
                  x={xAt(i)}
                  y={height - 10}
                  textAnchor={
                    i === 0 ? 'start' : i === visibleSeries.length - 1 ? 'end' : 'middle'
                  }
                  fill="#71717a"
                  fontSize="9"
                  fontFamily="ui-monospace, monospace"
                >
                  {pt.month}
                </text>
              )}
            </g>
          ))}
        </svg>
      </div>

      {/* Bottom Summary / Hover Readout */}
      <div className="pt-2.5 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        {hovered ? (
          <>
            <span className="text-white">
              {hovered.month}{' '}
              <span className={hovered.is_forecast ? 'text-blue-400' : 'text-zinc-500'}>
                [{hovered.is_forecast ? 'FORECAST' : 'HISTORY'}]
              </span>
            </span>
            <span className="text-zinc-300 tabular-nums">
              {Math.round(hovered.predicted_cases).toLocaleString()} cases (
              {Math.round(hovered.lower_bound).toLocaleString()}–
              {Math.round(hovered.upper_bound).toLocaleString()})
            </span>
          </>
        ) : (
          <>
            <span className="text-zinc-500">
              +{horizon}M total:{' '}
              <span className="text-white tabular-nums">
                {Math.round(Number(summary.projected_total_cases) || 0).toLocaleString()}
              </span>
            </span>
            <span className="text-blue-400 tabular-nums">
              peak: {summary.peak_period || '—'} (
              {Math.round(Number(summary.peak_predicted_cases) || 0).toLocaleString()})
            </span>
          </>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// 1. PERSISTENT PALANTIR AIP CO-PILOT DRAWER
// ============================================================================
const AIPCopilotDrawer = ({
  open,
  onClose,
  pendingQuery,
  onConsumePendingQuery,
  activeWorkbench,
}) => {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState(null);

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 140);
    }
  }, [open]);

  const transmitQuery = useCallback(
    async (rawText) => {
      const query = String(rawText || '').trim();
      if (!query || loading) return;

      const ts = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      setInput('');
      setMessages((prev) => [...prev, { role: 'user', content: query, ts }]);
      setLoading(true);

      try {
        const res = await axios.post(CHAT_API, { query });
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: res.data?.reply || 'No intelligence payload returned.',
            ts: new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
          },
        ]);
      } catch {
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            isError: true,
            content:
              'UPLINK_ERR: CrimeLens AIP server (localhost:8000) is offline. Verify service status and retry.',
            ts: new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
          },
        ]);
      } finally {
        setLoading(false);
      }
    },
    [loading]
  );

  useEffect(() => {
    if (open && pendingQuery) {
      const q = pendingQuery;
      onConsumePendingQuery();
      transmitQuery(q);
    }
  }, [open, pendingQuery, transmitQuery, onConsumePendingQuery]);

  const handleSubmit = (e) => {
    e.preventDefault();
    transmitQuery(input);
  };

  const handleCopy = async (text, idx) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1600);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[4px]"
          />

          <motion.aside
            initial={{ x: '100%', opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '100%', opacity: 0.6 }}
            transition={{ duration: 0.36, ease: LIQUID_EASE }}
            className={`fixed top-0 right-0 bottom-0 z-50 bg-[#05070a]/95 backdrop-blur-2xl border-l border-white/[0.1] flex flex-col shadow-[0_0_80px_rgba(0,0,0,0.92)] transition-[width] duration-300 ${
              expanded ? 'w-full' : 'w-full sm:w-[500px] lg:w-[560px]'
            }`}
          >
            <div className="h-14 px-5 flex items-center justify-between border-b border-white/[0.07] bg-[#030406]/80 shrink-0">
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 rounded-full bg-blue-400 shadow-[0_0_10px_#60a5fa] animate-pulse" />
                <span className="text-xs font-mono font-semibold text-white tracking-[0.16em] uppercase">
                  CrimeLens AIP
                </span>
                <span className="text-[10px] font-mono text-zinc-500 border-l border-white/[0.1] pl-2.5 hidden sm:inline">
                  ctx://{activeWorkbench}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMessages([])}
                    title="Clear session"
                    className="p-1.5 text-zinc-500 hover:text-rose-400 transition-colors cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  title={expanded ? 'Dock drawer' : 'Expand full terminal'}
                  className="p-1.5 text-zinc-500 hover:text-white transition-colors cursor-pointer"
                >
                  {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  title="Close (Esc)"
                  className="p-1.5 text-zinc-500 hover:text-white transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div
              className="flex-1 overflow-y-auto px-6 py-7"
              style={{
                backgroundImage:
                  'radial-gradient(rgba(255,255,255,0.035) 1px, transparent 1px)',
                backgroundSize: '24px 24px',
              }}
            >
              {messages.length === 0 ? (
                <div className="h-full flex flex-col justify-center max-w-2xl mx-auto">
                  <p className="text-[11px] font-mono text-blue-400 tracking-[0.18em] mb-2">
                    query // live_ontology_ready
                  </p>
                  <h3 className="text-3xl font-semibold text-white tracking-tight">
                    Intelligence Co-Pilot
                  </h3>
                  <p className="text-sm text-zinc-400 mt-2.5 leading-relaxed max-w-md">
                    Traverse FIR records, syndicate connections, and ML risk vectors in natural
                    language without leaving your active workbench.
                  </p>

                  <div className="mt-8 space-y-2">
                    <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-500 mb-3">
                      suggested_directives
                    </p>
                    {QUICK_PROMPTS.map((q) => (
                      <button
                        key={q.code}
                        type="button"
                        onClick={() => transmitQuery(q.text)}
                        className="group w-full text-left px-4 py-3.5 border border-white/[0.07] bg-white/[0.015] hover:border-blue-400/50 hover:bg-blue-500/[0.05] transition-all cursor-pointer flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <span className="block text-[10px] font-mono text-zinc-500 mb-0.5">
                            {q.code}
                          </span>
                          <span className="text-xs sm:text-sm text-zinc-200 group-hover:text-white">
                            {q.text}
                          </span>
                        </div>
                        <ChevronRight
                          size={14}
                          className="text-zinc-600 group-hover:text-blue-400 shrink-0 transition-transform group-hover:translate-x-0.5"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="max-w-3xl mx-auto space-y-6">
                  {messages.map((msg, idx) => {
                    const isUser = msg.role === 'user';
                    return (
                      <motion.div
                        key={idx}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.24, ease: LIQUID_EASE }}
                        className={`flex gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
                      >
                        <div
                          className={`w-7 h-7 shrink-0 border flex items-center justify-center ${
                            isUser
                              ? 'bg-white text-black border-white'
                              : msg.isError
                              ? 'bg-rose-500/10 border-rose-500/40 text-rose-400'
                              : 'bg-[#080b10] border-white/[0.12] text-blue-400'
                          }`}
                        >
                          {isUser ? <User size={13} /> : <Zap size={13} />}
                        </div>

                        <div
                          className={`max-w-[85%] ${
                            isUser
                              ? 'bg-white/[0.06] border border-white/[0.12] px-4 py-3 text-white'
                              : `border-l-2 pl-4 py-0.5 ${
                                  msg.isError
                                    ? 'border-rose-500 text-rose-300'
                                    : 'border-blue-400/70 text-zinc-200'
                                }`
                          }`}
                        >
                          <div className="flex items-center justify-between gap-4 mb-1.5 text-[10px] font-mono text-zinc-500">
                            <span>{isUser ? 'OP.VARDHAN' : 'AIP.ENGINE'}</span>
                            <div className="flex items-center gap-2">
                              <span>{msg.ts}</span>
                              {!isUser && (
                                <button
                                  type="button"
                                  onClick={() => handleCopy(msg.content, idx)}
                                  className="text-zinc-500 hover:text-white cursor-pointer"
                                  title="Copy output"
                                >
                                  {copiedIdx === idx ? (
                                    <Check size={11} className="text-emerald-400" />
                                  ) : (
                                    <Copy size={11} />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap">
                            {msg.content}
                          </p>
                        </div>
                      </motion.div>
                    );
                  })}

                  {loading && (
                    <div className="flex gap-3">
                      <div className="w-7 h-7 shrink-0 border border-white/[0.12] bg-[#080b10] text-blue-400 flex items-center justify-center">
                        <Activity size={13} className="animate-pulse" />
                      </div>
                      <div className="border-l-2 border-blue-400/40 pl-4 py-1.5 text-xs font-mono text-zinc-400">
                        traversing_knowledge_graph<span className="animate-pulse">...</span>
                      </div>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>
              )}
            </div>

            <div className="p-4 border-t border-white/[0.07] bg-[#030406]/90 shrink-0">
              <form onSubmit={handleSubmit} className="relative flex items-center">
                <Radio
                  size={14}
                  className={`absolute left-3.5 text-blue-400 ${
                    loading ? 'animate-pulse' : ''
                  }`}
                />
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={loading}
                  placeholder="Query entities, FIRs, or syndicates..."
                  className="w-full bg-[#080b10] border border-white/[0.1] focus:border-blue-400/70 text-white pl-10 pr-24 py-3 font-mono text-xs sm:text-sm placeholder:text-zinc-600 outline-none transition-colors"
                />
                <button
                  type="submit"
                  disabled={loading || !input.trim()}
                  className="absolute right-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-black hover:bg-zinc-200 disabled:bg-zinc-800 disabled:text-zinc-600 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <span>Send</span>
                  <Send size={11} />
                </button>
              </form>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
};

// ============================================================================
// 2. GLOBAL OMNIBAR WITH LIVE FIR FULL-TEXT SEARCH (⌘K / Ctrl+K)
// ============================================================================
const GlobalOmnibar = ({ open, onClose, onSelectWorkbench, onOpenAIP }) => {
  const [query, setQuery] = useState('');
  const [firHits, setFirHits] = useState([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setFirHits([]);
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  // Debounced live search against PostgreSQL FTS endpoint
  useEffect(() => {
    const trimmed = query.trim();
    if (!open || trimmed.length < 2) {
      setFirHits([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await axios.get(`${INTEL_API}/analytics/fir_fulltext_search`, {
          params: { q: trimmed, limit: 5 },
          signal: controller.signal,
        });
        setFirHits(Array.isArray(res.data) ? res.data : []);
      } catch (err) {
        if (!axios.isCancel(err)) setFirHits([]);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 240);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const commands = useMemo(
    () => [
      ...WORKBENCHES.map((w) => ({
        id: `wb-${w.id}`,
        label: `Switch to ${w.num} · ${w.label}`,
        hint: w.code,
        icon: w.icon,
        run: () => onSelectWorkbench(w.id),
      })),
      {
        id: 'open-aip',
        label: 'Open CrimeLens AIP Co-Pilot',
        hint: '⌘J',
        icon: Sparkles,
        run: () => onOpenAIP(null),
      },
    ],
    [onSelectWorkbench, onOpenAIP]
  );

  const filtered = commands.filter(
    (c) =>
      !query.trim() ||
      c.label.toLowerCase().includes(query.toLowerCase()) ||
      c.hint.toLowerCase().includes(query.toLowerCase())
  );

  const handleEnter = () => {
    if (filtered.length > 0) {
      filtered[0].run();
      onClose();
    } else if (firHits.length > 0) {
      const top = firHits[0];
      onOpenAIP(
        `Summarize FIR ${top.crimeno || top.caseno} (Case ID ${top.casemasterid}, ${top.district_name || 'Unknown District'}, ${top.crime_head || 'Unclassified'}) and identify linked entities.`
      );
      onClose();
    } else if (query.trim()) {
      onOpenAIP(query.trim());
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-start justify-center pt-[12vh] px-4"
        >
          <motion.div
            initial={{ opacity: 0, y: -14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.22, ease: LIQUID_EASE }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-[#07090d]/95 border border-white/[0.14] shadow-[0_30px_90px_rgba(0,0,0,0.9)] overflow-hidden"
          >
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
              <Search size={15} className="text-blue-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') onClose();
                  if (e.key === 'Enter') handleEnter();
                }}
                placeholder="Jump workbench, search FIR numbers/facts, or ask AIP..."
                className="flex-1 bg-transparent text-sm font-mono text-white placeholder:text-zinc-600 outline-none"
              />
              {searching && (
                <Activity size={13} className="text-blue-400 animate-pulse shrink-0" />
              )}
              <button
                type="button"
                onClick={onClose}
                className="text-zinc-500 hover:text-white cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="max-h-[400px] overflow-y-auto divide-y divide-white/[0.05]">
              {filtered.map((cmd) => {
                const Icon = cmd.icon;
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    onClick={() => {
                      cmd.run();
                      onClose();
                    }}
                    className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.05] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Icon size={14} className="text-zinc-500 group-hover:text-blue-400" />
                      <span className="text-xs sm:text-sm text-zinc-200 group-hover:text-white truncate">
                        {cmd.label}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-zinc-500">{cmd.hint}</span>
                  </button>
                );
              })}

              {firHits.length > 0 && (
                <div className="bg-[#05070a]">
                  <div className="px-4 py-1.5 text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 border-b border-white/[0.05]">
                    live_fir_matches ({firHits.length})
                  </div>
                  {firHits.map((hit) => (
                    <button
                      key={hit.casemasterid}
                      type="button"
                      onClick={() => {
                        onOpenAIP(
                          `Summarize FIR ${hit.crimeno || hit.caseno} (Case ID ${hit.casemasterid}, ${hit.district_name || 'Unknown District'}, ${hit.crime_head || 'Unclassified'}) and identify linked accused, sections, and syndicate patterns.`
                        );
                        onClose();
                      }}
                      className="w-full flex items-start justify-between gap-3 px-4 py-2.5 text-left hover:bg-white/[0.05] transition-colors cursor-pointer border-b border-white/[0.04] last:border-b-0"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <FileSearch size={14} className="text-blue-400 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-mono text-white truncate">
                            {hit.crimeno || hit.caseno || `CASE #${hit.casemasterid}`}
                            {hit.crime_head ? (
                              <span className="text-zinc-500"> · {hit.crime_head}</span>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                            {hit.district_name || 'Unknown'} · {hit.station_name || 'Station'} ·{' '}
                            {hit.crimeregistereddate || '—'}
                          </div>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-zinc-500 shrink-0 tabular-nums">
                        #{hit.casemasterid}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {query.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenAIP(query.trim());
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left bg-blue-500/[0.08] hover:bg-blue-500/[0.15] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Sparkles size={14} className="text-blue-400 shrink-0" />
                    <span className="text-xs sm:text-sm text-white truncate">
                      Ask CrimeLens AIP: <strong className="text-blue-300">"{query}"</strong>
                    </span>
                  </div>
                  <CornerDownLeft size={12} className="text-blue-400 shrink-0" />
                </button>
              )}
            </div>

            <div className="px-4 py-2 border-t border-white/[0.08] bg-[#030406] flex items-center justify-between text-[10px] font-mono text-zinc-500">
              <span>ENTER execute · ESC close</span>
              <span>FTS live search · ⌘J AIP Co-Pilot</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

// ============================================================================
// 3. PREDICTIVE AI WORKBENCH (WIRED TO HEATMAP, ENRICHED RISK, PROPHET & RELOAD)
// ============================================================================
const RiskRadialGauge = ({ score = 0, tier }) => {
  const clamped = Math.max(0, Math.min(100, Number(score) || 0));
  const resolvedTier = getRiskTier(clamped, tier);
  const stroke = TIER_STYLES[resolvedTier]?.hex || '#60a5fa';
  const r = 46;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;

  return (
    <div className="relative w-32 h-32 mx-auto flex items-center justify-center">
      <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
        <circle cx="60" cy="60" r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="6" />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth="6"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          strokeLinecap="butt"
          style={{
            transition: 'stroke-dashoffset 500ms cubic-bezier(0.16,1,0.3,1), stroke 250ms ease',
            filter: `drop-shadow(0 0 8px ${stroke}66)`,
          }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center font-mono">
        <span className="text-2xl font-semibold text-white tabular-nums">
          {clamped.toFixed(1)}
        </span>
        <span className="text-[9px] uppercase tracking-[0.2em] text-zinc-500">risk_idx</span>
      </div>
    </div>
  );
};

const MLPredictiveWorkbench = ({ onInvestigateInAIP }) => {
  const [districtData, setDistrictData] = useState([]);
  const [riskyPersons, setRiskyPersons] = useState([]);
  const [modelStatus, setModelStatus] = useState(null);
  const [forecast, setForecast] = useState(null);
  const [horizon, setHorizon] = useState(6);
  const [forecastLoading, setForecastLoading] = useState(false);

  const [threshold, setThreshold] = useState(0);
  const [vizMode, setVizMode] = useState('constellation'); // 'constellation' | 'matrix' | 'forecast'
  const [selectedPerson, setSelectedPerson] = useState(null);
  const [hoveredCell, setHoveredCell] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reloadingModels, setReloadingModels] = useState(false);
  const [error, setError] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Fetch district risk heatmap, enriched risk scores, and model registry status
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.allSettled([
      axios.get(`${INTEL_API}/ml/district-risk-heatmap`, {
        params: { threshold: 75 },
        signal: controller.signal,
      }),
      axios.get(`${INTEL_API}/analytics/district_crimes`, {
        signal: controller.signal,
      }),
      axios.get(`${INTEL_API}/ml/risk-scores`, {
        params: { limit: 24, enrich: true },
        signal: controller.signal,
      }),
      axios.get(`${INTEL_API}/ml/models/status`, {
        signal: controller.signal,
      }),
    ])
      .then(([heatmapRes, districtRes, riskRes, statusRes]) => {
        if (controller.signal.aborted) return;

        const heatmapList =
          heatmapRes.status === 'fulfilled' && Array.isArray(heatmapRes.value.data)
            ? heatmapRes.value.data
            : [];
        const fallbackDistricts =
          districtRes.status === 'fulfilled' && Array.isArray(districtRes.value.data)
            ? districtRes.value.data
            : [];

        const dList = heatmapList.length > 0 ? heatmapList : fallbackDistricts;
        const rList =
          riskRes.status === 'fulfilled' && Array.isArray(riskRes.value.data)
            ? riskRes.value.data
            : [];

        setDistrictData(dList);
        setRiskyPersons(rList);
        if (statusRes.status === 'fulfilled') setModelStatus(statusRes.value.data);

        setSelectedPerson((prev) => {
          if (prev && rList.some((p) => p.accusedmasterid === prev.accusedmasterid)) {
            return rList.find((p) => p.accusedmasterid === prev.accusedmasterid);
          }
          return rList[0] || null;
        });

        if (heatmapRes.status === 'rejected' && districtRes.status === 'rejected' && riskRes.status === 'rejected') {
          setError('Unable to reach ML inference backend (localhost:8001).');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [refreshTick]);

  // Fetch Prophet forecast independently when horizon changes
  useEffect(() => {
    const controller = new AbortController();
    setForecastLoading(true);
    axios
      .get(`${INTEL_API}/ml/forecast`, {
        params: { periods: horizon, freq: 'MS', include_history: true },
        signal: controller.signal,
      })
      .then((res) => setForecast(res.data))
      .catch((err) => {
        if (!axios.isCancel(err)) setForecast(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setForecastLoading(false);
      });

    return () => controller.abort();
  }, [horizon, refreshTick]);

  const handleHotReload = async () => {
    setReloadingModels(true);
    try {
      await axios.post(`${INTEL_API}/ml/models/reload`);
    } catch {
      // Refresh proceeds regardless so UI shows latest status
    } finally {
      setReloadingModels(false);
      setRefreshTick((t) => t + 1);
    }
  };

  const filteredPersons = useMemo(
    () => riskyPersons.filter((p) => (Number(p.risk_score) || 0) >= threshold),
    [riskyPersons, threshold]
  );

  const avgRisk = useMemo(() => {
    if (!filteredPersons.length) return 0;
    const sum = filteredPersons.reduce((acc, p) => acc + (Number(p.risk_score) || 0), 0);
    return sum / filteredPersons.length;
  }, [filteredPersons]);

  const hasMlRisk = useMemo(
    () => districtData.some((d) => (Number(d.avg_risk_score) || 0) > 0),
    [districtData]
  );
  const maxCases = Math.max(...districtData.map((d) => Number(d.case_count) || 0), 1);

  const cells = useMemo(
    () =>
      Array.from({ length: 64 }, (_, i) => {
        if (!districtData.length) {
          return { idx: i, district: 'Unassigned', cases: 0, risk: 0, tier: 'BASELINE' };
        }
        const d = districtData[i % districtData.length];
        const cases = Number(d.case_count) || 0;
        const mlAvg = Number(d.avg_risk_score) || 0;
        const risk = hasMlRisk
          ? Math.round(mlAvg)
          : Math.min(100, Math.round((cases / maxCases) * 100));
        return {
          idx: i,
          district: d.districtname || 'Unknown',
          cases,
          risk,
          tier: getRiskTier(risk, hasMlRisk ? d.risk_tier : undefined),
        };
      }),
    [districtData, maxCases, hasMlRisk]
  );

  const activeModelVersion =
    modelStatus?.artifacts?.risk_scores_df?.version ||
    selectedPerson?.model_version ||
    'unloaded';
  const totalScored =
    modelStatus?.risk_scores_distribution?.total_subjects ?? riskyPersons.length;

  return (
    <div className="h-full overflow-y-auto bg-[#030406]">
      <div className="max-w-[1600px] mx-auto px-5 sm:px-8 lg:px-12 py-8 space-y-8">
        {/* Hero Stage */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center border-b border-white/[0.07] pb-8">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-mono text-zinc-500">
              query{' '}
              <span className="text-zinc-300">
                score_active_threats(floor &gt;= {threshold}%, subjects={totalScored})
              </span>
            </p>

            <div>
              <p className="text-[11px] font-mono text-blue-400 tracking-[0.14em] mb-1.5">
                ML_INFERENCE · v:{activeModelVersion}
              </p>
              <h1 className="text-3xl sm:text-4xl font-semibold text-white tracking-tight">
                Predictive Risk Field
              </h1>
              <p className="text-sm text-zinc-400 mt-2.5 leading-relaxed">
                District risk scores, live PostgreSQL dossiers, and Prophet crime projections fused
                into one inference deck.
              </p>
            </div>

            <div className="border-l border-white/[0.14] pl-4 py-1 flex items-baseline gap-4">
              <span className="text-4xl sm:text-5xl font-mono font-light text-white tabular-nums tracking-tight">
                {avgRisk.toFixed(1)}%
              </span>
              <span className="text-xs text-zinc-500 leading-snug max-w-[220px]">
                mean risk across {filteredPersons.length} active watch subjects
                {modelStatus?.risk_scores_distribution?.critical_count != null
                  ? ` (${modelStatus.risk_scores_distribution.critical_count} critical total)`
                  : ''}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <div className="flex items-center gap-3 px-3.5 py-2 border border-white/[0.09] bg-[#07090d] text-[11px] font-mono">
                <SlidersHorizontal size={12} className="text-blue-400" />
                <span className="text-zinc-400">FLOOR</span>
                <input
                  type="range"
                  min={0}
                  max={95}
                  step={5}
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                  className="w-24 accent-blue-400 cursor-pointer"
                />
                <span className="text-white tabular-nums w-8 text-right">{threshold}%</span>
              </div>

              <div className="flex items-center border border-white/[0.09] bg-[#07090d] p-0.5">
                {[
                  { id: 'constellation', label: 'Constellation', icon: Orbit },
                  { id: 'matrix', label: 'Matrix', icon: Grid },
                  { id: 'forecast', label: 'Forecast', icon: TrendingUp },
                ].map((mode) => {
                  const Icon = mode.icon;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setVizMode(mode.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono cursor-pointer transition-colors ${
                        vizMode === mode.id
                          ? 'bg-white/[0.1] text-white'
                          : 'text-zinc-500 hover:text-zinc-200'
                      }`}
                    >
                      <Icon size={12} />
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={handleHotReload}
                disabled={reloadingModels}
                title="Hot-reload .pkl and .csv artifacts without restarting server"
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-white/[0.1] bg-[#07090d] hover:border-white/[0.25] text-[11px] font-mono text-zinc-300 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
              >
                <RotateCw size={12} className={reloadingModels ? 'animate-spin' : ''} />
                <span>Reload</span>
              </button>

              <button
                type="button"
                onClick={() => setRefreshTick((t) => t + 1)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
              >
                <RefreshCw size={12} />
                Recompute
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 border border-white/[0.07] bg-[#030406] relative overflow-hidden">
            {loading && vizMode !== 'forecast' ? (
              <div className="h-[360px] flex items-center justify-center font-mono text-xs text-zinc-500 animate-pulse">
                projecting_risk_vectors...
              </div>
            ) : error && vizMode !== 'forecast' ? (
              <div className="h-[360px] flex flex-col items-center justify-center p-8 text-center">
                <AlertTriangle size={22} className="text-rose-400 mb-2" />
                <p className="text-xs font-mono text-zinc-300 mb-4">{error}</p>
                <button
                  type="button"
                  onClick={() => setRefreshTick((t) => t + 1)}
                  className="px-4 py-1.5 rounded-full bg-white text-black text-xs font-semibold cursor-pointer"
                >
                  Retry Connection
                </button>
              </div>
            ) : vizMode === 'constellation' ? (
              <VectorConstellationCanvas
                districts={districtData}
                threshold={threshold}
                onSelectDistrict={(node) =>
                  onInvestigateInAIP(
                    `Provide a risk assessment and recent crime breakdown for ${node.district} district (${node.cases} FIRs logged, ${node.heinousCases} heinous, ${node.highRiskCount} high-risk accused, score ${node.risk}%).`
                  )
                }
              />
            ) : vizMode === 'forecast' ? (
              <ProphetForecastChart
                forecast={forecast}
                horizon={horizon}
                onChangeHorizon={setHorizon}
                loading={forecastLoading}
              />
            ) : (
              <div className="p-6 h-[360px] flex flex-col justify-between">
                <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 mb-3">
                  <span className="flex items-center gap-2 text-zinc-300">
                    <Crosshair size={13} className="text-blue-400" />
                    8x8 SPATIAL RISK MATRIX
                  </span>
                  <span>CLICK SECTOR TO QUERY AIP</span>
                </div>

                <div className="grid grid-cols-8 gap-1.5 max-w-[300px] mx-auto w-full">
                  {cells.map((cell) => {
                    const passes = cell.risk >= threshold;
                    const color = TIER_STYLES[cell.tier]?.hex || '#11151d';
                    return (
                      <button
                        type="button"
                        key={cell.idx}
                        onMouseEnter={() => setHoveredCell(cell)}
                        onMouseLeave={() => setHoveredCell(null)}
                        onClick={() =>
                          onInvestigateInAIP(
                            `Provide a risk assessment and recent crime breakdown for ${cell.district} district (${cell.cases} FIRs logged, risk ${cell.risk}%).`
                          )
                        }
                        className="aspect-square transition-all duration-150 hover:scale-110 cursor-pointer border border-white/[0.06] hover:border-white"
                        style={{
                          backgroundColor: color,
                          opacity: passes ? Math.max(0.28, cell.risk / 100) : 0.08,
                        }}
                        aria-label={`${cell.district}: ${cell.risk}% risk`}
                      />
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between text-[11px] font-mono">
                  {hoveredCell ? (
                    <>
                      <span className="text-white truncate">{hoveredCell.district}</span>
                      <span
                        className={`tabular-nums ${
                          TIER_STYLES[hoveredCell.tier]?.text || 'text-blue-400'
                        }`}
                      >
                        {hoveredCell.risk}% · {hoveredCell.cases.toLocaleString()} FIRs
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-zinc-500">hover sector for telemetry</span>
                      <span className="text-rose-400">LOW → CRIT</span>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Lower Deck: Threat Queue + Enriched Target Dossier */}
        {!loading && !error && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-8 bg-[#06080c] border border-white/[0.07] flex flex-col">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.07]">
                <div className="flex items-center gap-2.5">
                  <AlertTriangle size={14} className="text-rose-400" />
                  <h3 className="text-xs font-mono font-semibold text-white uppercase tracking-[0.16em]">
                    Threat Forecast Queue
                  </h3>
                </div>
                <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                  {filteredPersons.length} / {riskyPersons.length} SUBJECTS
                </span>
              </div>

              <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[460px] overflow-y-auto">
                {filteredPersons.map((person, i) => {
                  const score = Number(person.risk_score) || 0;
                  const tier = getRiskTier(score, person.risk_tier);
                  const style = TIER_STYLES[tier];
                  const isSelected = selectedPerson?.accusedmasterid === person.accusedmasterid;

                  return (
                    <button
                      type="button"
                      key={person.accusedmasterid || i}
                      onClick={() => setSelectedPerson(person)}
                      className={`w-full text-left p-3.5 border transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-white/[0.06] border-white/[0.24]'
                          : 'bg-[#030406]/80 border-white/[0.06] hover:border-white/[0.15]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-2.5">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={`p-1.5 border shrink-0 ${style.border} ${style.bg} ${style.text}`}>
                            <Fingerprint size={14} />
                          </div>
                          <div className="min-w-0">
                            <h4 className="text-xs sm:text-sm font-semibold text-white truncate">
                              {person.accusedname}
                            </h4>
                            <p className="text-[10px] font-mono text-zinc-500 truncate">
                              ID: {person.accusedmasterid}
                              {person.case_count != null ? ` · ${person.case_count} FIR` : ''}
                              {person.heinous_cases > 0 ? ` · ${person.heinous_cases} HEINOUS` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="text-right shrink-0 font-mono">
                          <div className="text-base font-semibold text-white tabular-nums leading-none">
                            {score.toFixed(1)}
                          </div>
                          <span className={`text-[9px] uppercase tracking-widest ${style.text}`}>
                            {tier}
                          </span>
                        </div>
                      </div>

                      <div className="h-[2px] w-full bg-white/[0.06]">
                        <div
                          className="h-full transition-all duration-300"
                          style={{
                            width: `${Math.min(100, Math.max(4, score))}%`,
                            backgroundColor: style.hex,
                          }}
                        />
                      </div>
                    </button>
                  );
                })}

                {filteredPersons.length === 0 && (
                  <div className="md:col-span-2 py-16 text-center text-xs font-mono text-zinc-600">
                    {riskyPersons.length === 0
                      ? 'risk_scores dataset unavailable or empty'
                      : `no subjects exceed ${threshold}% threshold`}
                  </div>
                )}
              </div>
            </section>

            {/* Enriched Target Dossier */}
            <section className="lg:col-span-4 bg-[#06080c] border border-white/[0.07] flex flex-col">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.07]">
                <span className="text-xs font-mono font-semibold text-white uppercase tracking-[0.16em]">
                  Target Dossier
                </span>
                <span className="text-[10px] font-mono text-blue-400">PG + ML FUSED</span>
              </div>

              {selectedPerson ? (
                <div className="p-6 flex-1 flex flex-col justify-between gap-6">
                  <div className="space-y-5">
                    <RiskRadialGauge
                      score={selectedPerson.risk_score}
                      tier={selectedPerson.risk_tier}
                    />

                    <div className="text-center">
                      <h4 className="text-lg font-semibold text-white tracking-tight">
                        {selectedPerson.accusedname}
                      </h4>
                      <p className="text-[11px] font-mono text-zinc-500 mt-0.5">
                        MASTER_ID // {selectedPerson.accusedmasterid}
                        {selectedPerson.personid ? ` · POOL:${selectedPerson.personid}` : ''}
                      </p>
                    </div>

                    <div className="divide-y divide-white/[0.06] border border-white/[0.07] bg-[#030406] text-xs font-mono">
                      <div className="flex justify-between gap-3 px-3.5 py-2">
                        <span className="text-zinc-500">tier</span>
                        <span
                          className={`font-semibold ${
                            TIER_STYLES[getRiskTier(selectedPerson.risk_score, selectedPerson.risk_tier)].text
                          }`}
                        >
                          {getRiskTier(selectedPerson.risk_score, selectedPerson.risk_tier)}_WATCH
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 px-3.5 py-2">
                        <span className="text-zinc-500">demographics</span>
                        <span className="text-zinc-300">
                          {selectedPerson.ageyear != null ? `${selectedPerson.ageyear}y` : '—'} ·{' '}
                          {selectedPerson.gender || '—'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 px-3.5 py-2">
                        <span className="text-zinc-500">linked_firs</span>
                        <span className="text-white tabular-nums">
                          {selectedPerson.case_count ?? 0} ({selectedPerson.heinous_cases ?? 0} heinous)
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 px-3.5 py-2">
                        <span className="text-zinc-500">latest_fir</span>
                        <span className="text-zinc-300 tabular-nums">
                          {selectedPerson.latest_crime_date || '—'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 px-3.5 py-2">
                        <span className="text-zinc-500">model_version</span>
                        <span className="text-zinc-300">
                          {selectedPerson.model_version || activeModelVersion}
                        </span>
                      </div>
                    </div>

                    {Array.isArray(selectedPerson.districts) &&
                      selectedPerson.districts.length > 0 && (
                        <div>
                          <span className="block text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500 mb-1.5">
                            active_districts
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {selectedPerson.districts.map((dist) => (
                              <span
                                key={dist}
                                className="px-2 py-0.5 text-[10px] font-mono border border-white/[0.1] bg-white/[0.03] text-zinc-300"
                              >
                                {dist}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                    {Array.isArray(selectedPerson.gang_affiliations) &&
                      selectedPerson.gang_affiliations.length > 0 && (
                        <div>
                          <span className="block text-[10px] font-mono uppercase tracking-[0.16em] text-rose-400/90 mb-1.5">
                            syndicate_links
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {selectedPerson.gang_affiliations.map((gang) => (
                              <span
                                key={gang}
                                className="px-2 py-0.5 text-[10px] font-mono border border-rose-500/35 bg-rose-500/10 text-rose-300"
                              >
                                {gang}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onInvestigateInAIP(
                        `Pull full intelligence dossier, linked FIRs, and known syndicate associates for accused ${selectedPerson.accusedname} (ID: ${selectedPerson.accusedmasterid}, ML Risk Score: ${Number(
                          selectedPerson.risk_score
                        ).toFixed(1)}, Tier: ${getRiskTier(
                          selectedPerson.risk_score,
                          selectedPerson.risk_tier
                        )}, Gangs: ${(selectedPerson.gang_affiliations || []).join(', ') || 'None'}).`
                      )
                    }
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Sparkles size={13} />
                    <span>Investigate in AIP</span>
                    <ArrowUpRight size={13} />
                  </button>
                </div>
              ) : (
                <div className="flex-1 flex items-center justify-center p-6 text-center text-xs font-mono text-zinc-600">
                  select a subject from the queue
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// 4. MAIN HYPERGRAPH / PALANTIR-GRADE APPLICATION SHELL
// ============================================================================
export default function App() {
  const [activeWorkbench, setActiveWorkbench] = useState('analytics');
  const [aipOpen, setAipOpen] = useState(false);
  const [pendingAipQuery, setPendingAipQuery] = useState(null);
  const [omnibarOpen, setOmnibarOpen] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  const [health, setHealth] = useState({
    status: 'checking',
    ms: null,
    postgres: null,
    neo4j: null,
    mlReady: null,
  });

  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Lightweight /ready probe (replaces heavy stats/enhanced polling)
  useEffect(() => {
    let active = true;
    const ping = async () => {
      const start = performance.now();
      try {
        const res = await axios.get(`${INTEL_ROOT}/ready`, { timeout: 4000 });
        if (!active) return;
        const headerMs = parseFloat(res.headers?.['x-process-time-ms']);
        const deps = res.data?.dependencies || {};
        setHealth({
          status: res.data?.status === 'ok' ? 'online' : 'degraded',
          ms: Number.isFinite(headerMs)
            ? Math.round(headerMs)
            : Math.round(performance.now() - start),
          postgres: deps.postgres || 'unknown',
          neo4j: deps.neo4j || 'unknown',
          mlReady: Boolean(deps.ml_registry?.ready),
        });
      } catch (err) {
        if (!active) return;
        const deps = err?.response?.data?.dependencies || {};
        setHealth({
          status: 'offline',
          ms: null,
          postgres: deps.postgres || 'down',
          neo4j: deps.neo4j || 'down',
          mlReady: Boolean(deps.ml_registry?.ready),
        });
      }
    };
    ping();
    const interval = setInterval(ping, 30000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOmnibarOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setAipOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setOmnibarOpen(false);
        setAipOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleOpenAIP = useCallback((initialQuery = null) => {
    if (initialQuery) setPendingAipQuery(initialQuery);
    setAipOpen(true);
  }, []);

  const handleConsumePendingQuery = useCallback(() => {
    setPendingAipQuery(null);
  }, []);

  const dotColor = (ok) =>
    ok === true
      ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]'
      : ok === false
      ? 'bg-rose-400'
      : 'bg-zinc-600';

  return (
    <div className="flex flex-col h-screen w-screen bg-[#030406] text-zinc-200 font-sans overflow-hidden selection:bg-blue-500/30 selection:text-white">
      <header className="h-14 px-5 sm:px-8 border-b border-white/[0.07] bg-[#030406]/90 backdrop-blur-xl flex items-center justify-between gap-6 shrink-0 z-40">
        <div className="flex items-center gap-8 min-w-0">
          <button
            type="button"
            onClick={() => setActiveWorkbench('analytics')}
            className="flex items-center gap-2.5 cursor-pointer group shrink-0"
          >
            <HypergraphMark />
            <span className="text-sm font-semibold text-white tracking-tight">CrimeLens</span>
          </button>

          <nav className="flex items-center gap-1 sm:gap-2">
            {WORKBENCHES.map((wb) => {
              const Icon = wb.icon;
              const isActive = activeWorkbench === wb.id;
              return (
                <button
                  key={wb.id}
                  type="button"
                  onClick={() => setActiveWorkbench(wb.id)}
                  className={`relative px-3 py-1.5 text-xs transition-colors cursor-pointer flex items-center gap-2 ${
                    isActive ? 'text-white font-medium' : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  <Icon size={13} className={isActive ? 'text-blue-400' : 'text-zinc-600'} />
                  <span className="hidden sm:inline">{wb.label}</span>
                  <span className="sm:hidden font-mono">{wb.num}</span>

                  {isActive && (
                    <motion.span
                      layoutId="hypergraph-nav-indicator"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="absolute left-3 right-3 -bottom-[17px] h-[2px] bg-blue-400 shadow-[0_0_12px_#60a5fa]"
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden xl:flex items-center gap-2 text-[11px] font-mono text-zinc-500">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                health.status === 'online'
                  ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                  : health.status === 'degraded'
                  ? 'bg-amber-400'
                  : health.status === 'offline'
                  ? 'bg-rose-400'
                  : 'bg-zinc-500 animate-pulse'
              }`}
            />
            <span>
              {health.status === 'online'
                ? `${health.ms}ms`
                : health.status === 'degraded'
                ? `DEGRADED ${health.ms ?? ''}ms`.trim()
                : health.status === 'offline'
                ? 'OFFLINE'
                : 'SYNC'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setOmnibarOpen(true)}
            className="hidden md:inline-flex items-center gap-2 px-3 py-1.5 border border-white/[0.09] bg-white/[0.02] hover:border-white/[0.2] text-[11px] font-mono text-zinc-400 hover:text-white transition-colors cursor-pointer"
          >
            <Command size={11} />
            <span>Omnibar</span>
            <kbd className="text-[10px] text-zinc-500 border border-white/[0.1] px-1">⌘K</kbd>
          </button>

          <button
            type="button"
            onClick={() => handleOpenAIP(null)}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Terminal size={12} />
            <span>Launch AIP</span>
          </button>
        </div>
      </header>

      <main className="flex-1 min-h-0 overflow-hidden relative bg-[#030406]">
        <AnimatePresence mode="wait">
          {activeWorkbench === 'analytics' && (
            <motion.div
              key="wb-analytics"
              initial={{ opacity: 0, y: 6, scale: 0.995 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.995 }}
              transition={{ duration: 0.24, ease: LIQUID_EASE }}
              className="h-full w-full"
            >
              <AnalyticsPage onInvestigateInAIP={handleOpenAIP} />
            </motion.div>
          )}

          {activeWorkbench === 'ml' && (
            <motion.div
              key="wb-ml"
              initial={{ opacity: 0, y: 6, scale: 0.995 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.995 }}
              transition={{ duration: 0.24, ease: LIQUID_EASE }}
              className="h-full w-full"
            >
              <ErrorBoundary moduleCode="ml.inference" moduleName="Predictive AI">
                <MLPredictiveWorkbench onInvestigateInAIP={handleOpenAIP} />
              </ErrorBoundary>
            </motion.div>
          )}

          {activeWorkbench === 'network' && (
            <motion.div
              key="wb-network"
              initial={{ opacity: 0, y: 6, scale: 0.995 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.995 }}
              transition={{ duration: 0.24, ease: LIQUID_EASE }}
              className="h-full w-full overflow-y-auto p-5 sm:p-8"
            >
              <div className="max-w-[1600px] mx-auto">
                <ErrorBoundary
                  moduleCode="net.topology"
                  moduleName="Criminal Network Topology"
                >
                  <NetworkSection onInvestigateInAIP={handleOpenAIP} />
                </ErrorBoundary>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <footer className="h-7 px-5 sm:px-8 border-t border-white/[0.06] bg-[#030406] flex items-center justify-between text-[10px] font-mono text-zinc-500 shrink-0 z-40">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-zinc-300">
            <Cpu size={10} className="text-blue-400" />
            OP.VARDHAN · L5
          </span>
          <span className="text-zinc-800">|</span>
          <span className="hidden lg:inline-flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className={`w-1.5 h-1.5 rounded-full ${dotColor(health.postgres === null ? null : health.postgres === 'ok')}`} />
              PG
            </span>
            <span className="inline-flex items-center gap-1">
              <span className={`w-1.5 h-1.5 rounded-full ${dotColor(health.neo4j === null ? null : health.neo4j === 'ok')}`} />
              NEO4J
            </span>
            <span className="inline-flex items-center gap-1">
              <span className={`w-1.5 h-1.5 rounded-full ${dotColor(health.mlReady)}`} />
              ML
            </span>
          </span>
          <span className="hidden sm:inline lg:hidden">KARNATAKA STATE INTEL</span>
        </div>

        <div className="flex items-center gap-4">
          <span className="hidden md:inline">⌘K OMNIBAR · ⌘J AIP CO-PILOT</span>
          <span className="text-zinc-300 tabular-nums">{formatLocalTimestamp(clock)}</span>
        </div>
      </footer>

      <AIPCopilotDrawer
        open={aipOpen}
        onClose={() => setAipOpen(false)}
        pendingQuery={pendingAipQuery}
        onConsumePendingQuery={handleConsumePendingQuery}
        activeWorkbench={activeWorkbench}
      />

      <GlobalOmnibar
        open={omnibarOpen}
        onClose={() => setOmnibarOpen(false)}
        onSelectWorkbench={setActiveWorkbench}
        onOpenAIP={handleOpenAIP}
      />
    </div>
  );
}
