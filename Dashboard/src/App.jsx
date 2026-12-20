import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Send,
  User,
  Shield,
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
} from 'lucide-react';
import axios from 'axios';
import AnalyticsPage from './pages/AnalyticsPage';
import NetworkSection from './components/NetworkSection';
import ErrorBoundary from './components/ErrorBoundary';

const CHAT_API = 'http://localhost:8000/api/chat';
const INTEL_API = 'http://localhost:8001/api';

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

// ============================================================================
// 1. PERSISTENT PALANTIR AIP CO-PILOT DRAWER (SLIDE-OVER + FULLSCREEN MODE)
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
      setTimeout(() => inputRef.current?.focus(), 120);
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

  // Auto-fire cross-workbench "Investigate in AIP" queries
  useEffect(() => {
    if (open && pendingQuery) {
      transmitQuery(pendingQuery);
      onConsumePendingQuery();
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
      // Ignore clipboard permissions
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Subtle Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px]"
          />

          {/* Slide-Over / Expandable AIP Terminal */}
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 320 }}
            className={`fixed top-0 right-0 bottom-0 z-50 bg-[#07080a] border-l border-white/[0.12] flex flex-col shadow-[0_0_60px_rgba(0,0,0,0.85)] transition-[width] duration-200 ${
              expanded ? 'w-full' : 'w-full sm:w-[480px] lg:w-[540px]'
            }`}
          >
            {/* AIP Header */}
            <div className="h-14 px-5 flex items-center justify-between border-b border-white/[0.08] bg-[#090b0f] shrink-0">
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 bg-blue-400 animate-pulse" />
                <span className="text-xs font-mono font-semibold text-white tracking-[0.16em] uppercase">
                  CrimeLens AIP
                </span>
                <span className="text-[10px] font-mono text-zinc-500 border-l border-white/[0.1] pl-2.5 hidden sm:inline">
                  ctx:{activeWorkbench}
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

            {/* Stream Body */}
            <div
              className="flex-1 overflow-y-auto px-5 py-6"
              style={{
                backgroundImage:
                  'radial-gradient(rgba(255,255,255,0.045) 1px, transparent 1px)',
                backgroundSize: '22px 22px',
              }}
            >
              {messages.length === 0 ? (
                <div className="h-full flex flex-col justify-center max-w-2xl mx-auto">
                  <div className="border-l-2 border-blue-400 pl-4 mb-7">
                    <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-blue-400 mb-1.5">
                      aip.ready
                    </p>
                    <h3 className="text-2xl font-semibold text-white tracking-tight">
                      Live Intelligence Co-Pilot.
                    </h3>
                    <p className="text-xs sm:text-sm text-zinc-400 mt-1.5 leading-relaxed">
                      Query FIR records, syndicate connections, and predictive risk scores
                      without leaving your active workbench.
                    </p>
                  </div>

                  <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 mb-2.5">
                    suggested_directives
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    {QUICK_PROMPTS.map((q) => (
                      <button
                        key={q.code}
                        type="button"
                        onClick={() => transmitQuery(q.text)}
                        className="group text-left px-4 py-3 border border-white/[0.08] bg-[#090b0f]/90 hover:border-blue-400/50 hover:bg-white/[0.04] transition-all cursor-pointer flex items-center justify-between gap-3"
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
                <div className="max-w-3xl mx-auto space-y-5">
                  {messages.map((msg, idx) => {
                    const isUser = msg.role === 'user';
                    return (
                      <div
                        key={idx}
                        className={`flex gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
                      >
                        <div
                          className={`w-7 h-7 shrink-0 border flex items-center justify-center ${
                            isUser
                              ? 'bg-white text-black border-white'
                              : msg.isError
                              ? 'bg-rose-500/10 border-rose-500/40 text-rose-400'
                              : 'bg-[#090b0f] border-white/[0.14] text-blue-400'
                          }`}
                        >
                          {isUser ? <User size={13} /> : <Zap size={13} />}
                        </div>

                        <div
                          className={`max-w-[85%] ${
                            isUser
                              ? 'bg-white/[0.07] border border-white/[0.14] px-3.5 py-2.5 text-white'
                              : `border-l-2 pl-3.5 py-0.5 ${
                                  msg.isError
                                    ? 'border-rose-500 text-rose-300'
                                    : 'border-blue-400/70 text-zinc-200'
                                }`
                          }`}
                        >
                          <div className="flex items-center justify-between gap-4 mb-1 text-[10px] font-mono text-zinc-500">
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
                      </div>
                    );
                  })}

                  {loading && (
                    <div className="flex gap-3">
                      <div className="w-7 h-7 shrink-0 border border-white/[0.14] bg-[#090b0f] text-blue-400 flex items-center justify-center">
                        <Activity size={13} className="animate-pulse" />
                      </div>
                      <div className="border-l-2 border-blue-400/40 pl-3.5 py-1.5 text-xs font-mono text-zinc-400">
                        traversing_knowledge_graph<span className="animate-pulse">...</span>
                      </div>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>
              )}
            </div>

            {/* Command Input */}
            <div className="p-4 border-t border-white/[0.08] bg-[#090b0f] shrink-0">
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
                  className="w-full bg-[#07080a] border border-white/[0.12] focus:border-blue-400/70 text-white pl-10 pr-24 py-3 font-mono text-xs sm:text-sm placeholder:text-zinc-600 outline-none transition-colors"
                />
                <button
                  type="submit"
                  disabled={loading || !input.trim()}
                  className="absolute right-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white text-black hover:bg-zinc-200 disabled:bg-zinc-800 disabled:text-zinc-600 text-xs font-semibold transition-colors cursor-pointer"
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
// 2. GLOBAL OMNIBAR COMMAND PALETTE (⌘K / Ctrl+K)
// ============================================================================
const GlobalOmnibar = ({
  open,
  onClose,
  onSelectWorkbench,
  onOpenAIP,
}) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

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
    if (filtered.length > 0 && !query.trim()) {
      filtered[0].run();
      onClose();
      return;
    }
    if (filtered.length > 0) {
      filtered[0].run();
      onClose();
    } else if (query.trim()) {
      // Forward arbitrary natural-language input directly to AIP Co-Pilot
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
          transition={{ duration: 0.14 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center pt-[14vh] px-4"
        >
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-[#090b0f] border border-white/[0.15] shadow-2xl overflow-hidden"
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
                placeholder="Jump workbench or type any question for CrimeLens AIP..."
                className="flex-1 bg-transparent text-sm font-mono text-white placeholder:text-zinc-600 outline-none"
              />
              <button
                type="button"
                onClick={onClose}
                className="text-zinc-500 hover:text-white cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="divide-y divide-white/[0.05] max-h-[320px] overflow-y-auto">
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

              {query.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenAIP(query.trim());
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left bg-blue-500/[0.07] hover:bg-blue-500/[0.14] transition-colors cursor-pointer"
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

            <div className="px-4 py-2 border-t border-white/[0.08] bg-[#07080a] flex items-center justify-between text-[10px] font-mono text-zinc-500">
              <span>ENTER execute · ESC close</span>
              <span>⌘J toggle AIP Co-Pilot</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

// ============================================================================
// 3. INTERACTIVE PREDICTIVE AI WORKBENCH (WITH RISK GAUGE + AIP HANDOFF)
// ============================================================================
const RiskRadialGauge = ({ score = 0 }) => {
  const clamped = Math.max(0, Math.min(100, Number(score) || 0));
  const r = 46;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;
  const stroke = clamped >= 80 ? '#f43f5e' : clamped >= 55 ? '#60a5fa' : '#34d399';

  return (
    <div className="relative w-32 h-32 mx-auto flex items-center justify-center">
      <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke="rgba(255,255,255,0.07)"
          strokeWidth="7"
        />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth="7"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          strokeLinecap="butt"
          style={{ transition: 'stroke-dashoffset 450ms ease, stroke 250ms ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center font-mono">
        <span className="text-2xl font-semibold text-white tabular-nums">
          {clamped.toFixed(1)}
        </span>
        <span className="text-[9px] uppercase tracking-[0.18em] text-zinc-500">
          risk_idx
        </span>
      </div>
    </div>
  );
};

const MLPredictiveWorkbench = ({ onInvestigateInAIP }) => {
  const [districtData, setDistrictData] = useState([]);
  const [riskyPersons, setRiskyPersons] = useState([]);
  const [threshold, setThreshold] = useState(0);
  const [selectedPerson, setSelectedPerson] = useState(null);
  const [hoveredCell, setHoveredCell] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.all([
      axios.get(`${INTEL_API}/analytics/district_crimes`, { signal: controller.signal }),
      axios.get(`${INTEL_API}/ml/risk-scores?limit=12`, { signal: controller.signal }),
    ])
      .then(([districtRes, riskRes]) => {
        const dList = Array.isArray(districtRes.data) ? districtRes.data : [];
        const rList = Array.isArray(riskRes.data) ? riskRes.data : [];
        setDistrictData(dList);
        setRiskyPersons(rList);
        if (rList.length > 0) setSelectedPerson(rList[0]);
      })
      .catch((err) => {
        if (axios.isCancel(err)) return;
        setError('Unable to reach ML inference backend (localhost:8001).');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [refreshTick]);

  const filteredPersons = useMemo(
    () => riskyPersons.filter((p) => (Number(p.risk_score) || 0) >= threshold),
    [riskyPersons, threshold]
  );

  const maxCases = Math.max(...districtData.map((d) => Number(d.case_count) || 0), 1);

  const cells = useMemo(
    () =>
      Array.from({ length: 64 }, (_, i) => {
        if (!districtData.length) {
          return { idx: i, district: 'Unassigned', cases: 0, risk: 0 };
        }
        const d = districtData[i % districtData.length];
        const cases = Number(d.case_count) || 0;
        const risk = Math.min(100, Math.round((cases / maxCases) * 100));
        return { idx: i, district: d.districtname || 'Unknown', cases, risk };
      }),
    [districtData, maxCases]
  );

  const getCellColor = (risk) => {
    if (risk >= 80) return '#f43f5e';
    if (risk >= 55) return '#60a5fa';
    if (risk >= 30) return '#1d4ed8';
    return '#141820';
  };

  return (
    <div className="h-full overflow-y-auto bg-[#07080a] p-4 sm:p-6 lg:p-8">
      <div className="max-w-[1600px] mx-auto space-y-6">
        {/* Workbench Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-white/[0.08]">
          <div>
            <p className="text-[11px] font-mono text-blue-400 uppercase tracking-[0.18em] mb-1">
              workbench.02 · ml_inference
            </p>
            <h2 className="text-2xl font-semibold text-white tracking-tight">
              Predictive Risk & Threat Scoring
            </h2>
            <p className="text-xs text-zinc-500 mt-1">
              Filter by probability threshold, inspect subject risk telemetry, or hand off directly to AIP
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Interactive Threshold Slider */}
            <div className="flex items-center gap-3 px-3.5 py-1.5 border border-white/[0.1] bg-[#090b0f] text-[11px] font-mono">
              <SlidersHorizontal size={12} className="text-blue-400" />
              <span className="text-zinc-400">MIN RISK</span>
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

            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
            >
              <RefreshCw size={12} />
              Recompute
            </button>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-pulse">
            <div className="lg:col-span-4 h-[440px] bg-white/[0.03] border border-white/[0.08]" />
            <div className="lg:col-span-5 h-[440px] bg-white/[0.03] border border-white/[0.08]" />
            <div className="lg:col-span-3 h-[440px] bg-white/[0.03] border border-white/[0.08]" />
          </div>
        ) : error ? (
          <div className="border border-white/[0.08] bg-[#090b0f] p-10 text-center">
            <AlertTriangle size={22} className="text-rose-400 mx-auto mb-2" />
            <p className="text-xs font-mono text-zinc-300 mb-4">{error}</p>
            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              className="px-4 py-1.5 rounded-full bg-white text-black text-xs font-semibold cursor-pointer"
            >
              Retry Connection
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Column 1: 8x8 Spatial Risk Matrix */}
            <section className="lg:col-span-4 bg-[#07080a] border border-white/[0.08] flex flex-col">
              <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] bg-[#090b0f]">
                <div className="flex items-center gap-2.5">
                  <Crosshair size={14} className="text-blue-400" />
                  <h3 className="text-xs font-semibold text-white uppercase tracking-[0.14em]">
                    Spatial Risk Matrix
                  </h3>
                </div>
                <span className="text-[10px] font-mono text-zinc-500">CLICK TO QUERY</span>
              </div>

              <div className="p-5 flex-1 flex flex-col justify-between">
                <div className="grid grid-cols-8 gap-1.5 bg-[#050608] p-3 border border-white/[0.06]">
                  {cells.map((cell) => {
                    const passes = cell.risk >= threshold;
                    return (
                      <button
                        type="button"
                        key={cell.idx}
                        onMouseEnter={() => setHoveredCell(cell)}
                        onMouseLeave={() => setHoveredCell(null)}
                        onClick={() =>
                          onInvestigateInAIP(
                            `Provide a risk assessment and recent crime breakdown for ${cell.district} district (${cell.cases} FIRs logged).`
                          )
                        }
                        className="aspect-square transition-all duration-150 hover:scale-110 cursor-pointer border border-white/[0.06] hover:border-white"
                        style={{
                          backgroundColor: getCellColor(cell.risk),
                          opacity: passes ? Math.max(0.3, cell.risk / 100) : 0.08,
                        }}
                        aria-label={`${cell.district}: ${cell.risk}% risk`}
                      />
                    );
                  })}
                </div>

                <div className="mt-4 pt-3 border-t border-white/[0.08] flex items-center justify-between text-[11px] font-mono">
                  {hoveredCell ? (
                    <>
                      <span className="text-white truncate">{hoveredCell.district}</span>
                      <span className="text-rose-400 shrink-0 tabular-nums">
                        {hoveredCell.risk}% · {hoveredCell.cases.toLocaleString()} FIRs
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-zinc-500">click sector to open in AIP</span>
                      <span className="text-rose-400">LOW → CRIT</span>
                    </>
                  )}
                </div>
              </div>
            </section>

            {/* Column 2: Ranked Threat Queue */}
            <section className="lg:col-span-5 bg-[#07080a] border border-white/[0.08] flex flex-col">
              <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] bg-[#090b0f]">
                <div className="flex items-center gap-2.5">
                  <AlertTriangle size={14} className="text-rose-400" />
                  <h3 className="text-xs font-semibold text-white uppercase tracking-[0.14em]">
                    Threat Forecast Queue
                  </h3>
                </div>
                <span className="text-[10px] font-mono text-zinc-400 tabular-nums">
                  {filteredPersons.length} / {riskyPersons.length} SHOWN
                </span>
              </div>

              <div className="p-4 space-y-2 max-h-[430px] overflow-y-auto flex-1">
                {filteredPersons.map((person, i) => {
                  const score = Number(person.risk_score) || 0;
                  const isCrit = score >= 80;
                  const isSelected =
                    selectedPerson?.accusedmasterid === person.accusedmasterid;

                  return (
                    <button
                      type="button"
                      key={person.accusedmasterid || i}
                      onClick={() => setSelectedPerson(person)}
                      className={`w-full text-left p-3.5 border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-white/[0.06] border-white/[0.22]'
                          : 'bg-[#090b0f]/80 border-white/[0.06] hover:border-white/[0.14]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`p-1.5 border shrink-0 ${
                              isCrit
                                ? 'border-rose-500/40 bg-rose-500/10 text-rose-400'
                                : 'border-blue-400/30 bg-blue-500/10 text-blue-400'
                            }`}
                          >
                            <Fingerprint size={14} />
                          </div>
                          <div className="min-w-0">
                            <h4 className="text-xs sm:text-sm font-semibold text-white truncate">
                              {person.accusedname}
                            </h4>
                            <p className="text-[10px] font-mono text-zinc-500">
                              ID: {person.accusedmasterid}
                            </p>
                          </div>
                        </div>

                        <div className="text-right shrink-0 font-mono">
                          <div className="text-base font-semibold text-white tabular-nums leading-none">
                            {score.toFixed(1)}
                          </div>
                          <span
                            className={`text-[9px] uppercase tracking-widest ${
                              isCrit ? 'text-rose-400' : 'text-blue-400'
                            }`}
                          >
                            {isCrit ? 'CRIT' : 'ELEV'}
                          </span>
                        </div>
                      </div>

                      <div className="h-0.5 w-full bg-white/[0.06]">
                        <div
                          className="h-full"
                          style={{
                            width: `${Math.min(100, Math.max(4, score))}%`,
                            backgroundColor: isCrit ? '#f43f5e' : '#60a5fa',
                          }}
                        />
                      </div>
                    </button>
                  );
                })}

                {filteredPersons.length === 0 && (
                  <div className="py-16 text-center text-xs font-mono text-zinc-600">
                    no subjects exceed {threshold}% threshold
                  </div>
                )}
              </div>
            </section>

            {/* Column 3: Active Subject Dossier + AIP Handoff */}
            <section className="lg:col-span-3 bg-[#07080a] border border-white/[0.08] flex flex-col">
              <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] bg-[#090b0f]">
                <span className="text-xs font-semibold text-white uppercase tracking-[0.14em]">
                  Target Dossier
                </span>
                <span className="text-[10px] font-mono text-blue-400">ML.SCORE</span>
              </div>

              {selectedPerson ? (
                <div className="p-5 flex-1 flex flex-col justify-between gap-6">
                  <div className="space-y-5">
                    <RiskRadialGauge score={selectedPerson.risk_score} />

                    <div className="text-center">
                      <h4 className="text-base font-semibold text-white">
                        {selectedPerson.accusedname}
                      </h4>
                      <p className="text-[11px] font-mono text-zinc-500 mt-0.5">
                        MASTER_ID // {selectedPerson.accusedmasterid}
                      </p>
                    </div>

                    <div className="divide-y divide-white/[0.06] border border-white/[0.08] bg-[#090b0f] text-xs font-mono">
                      <div className="flex justify-between px-3 py-2">
                        <span className="text-zinc-500">classification</span>
                        <span
                          className={
                            Number(selectedPerson.risk_score) >= 80
                              ? 'text-rose-400 font-semibold'
                              : 'text-blue-400 font-semibold'
                          }
                        >
                          {Number(selectedPerson.risk_score) >= 80
                            ? 'CRITICAL_WATCH'
                            : 'ELEVATED_WATCH'}
                        </span>
                      </div>
                      <div className="flex justify-between px-3 py-2">
                        <span className="text-zinc-500">model_version</span>
                        <span className="text-zinc-300">v2.4-xgb</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onInvestigateInAIP(
                        `Pull full intelligence dossier, linked FIRs, and known syndicate associates for accused ${selectedPerson.accusedname} (ID: ${selectedPerson.accusedmasterid}, ML Risk Score: ${Number(
                          selectedPerson.risk_score
                        ).toFixed(1)}).`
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
// 4. MAIN PALANTIR-GRADE APPLICATION SHELL (ZERO SIDEBAR)
// ============================================================================
export default function App() {
  const [activeWorkbench, setActiveWorkbench] = useState('analytics');
  const [aipOpen, setAipOpen] = useState(false);
  const [pendingAipQuery, setPendingAipQuery] = useState(null);
  const [omnibarOpen, setOmnibarOpen] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  const [apiLatency, setApiLatency] = useState({ status: 'checking', ms: null });

  // Live clock
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Lightweight backend telemetry heartbeat
  useEffect(() => {
    let active = true;
    const ping = async () => {
      const start = performance.now();
      try {
        await axios.get(`${INTEL_API}/analytics/stats/enhanced`, { timeout: 4000 });
        if (active) {
          setApiLatency({ status: 'online', ms: Math.round(performance.now() - start) });
        }
      } catch {
        if (active) setApiLatency({ status: 'degraded', ms: null });
      }
    };
    ping();
    const interval = setInterval(ping, 45000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  // Global keyboard shortcuts (⌘K Omnibar, ⌘J AIP Co-Pilot, Esc close)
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

  return (
    <div className="flex flex-col h-screen w-screen bg-[#07080a] text-zinc-200 font-sans overflow-hidden selection:bg-blue-500/30 selection:text-white">
      {/* ====================================================================
          TOP FULL-BLEED HYPERGRAPH / PALANTIR COMMAND DECK (NO SIDEBAR)
      ==================================================================== */}
      <header className="h-14 px-4 sm:px-6 border-b border-white/[0.08] bg-[#050608]/95 backdrop-blur-xl flex items-center justify-between gap-4 shrink-0 z-40">
        {/* Left: Brand Identity */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setActiveWorkbench('analytics')}
            className="flex items-center gap-2.5 cursor-pointer group"
          >
            <div className="w-7 h-7 border border-white/[0.15] bg-[#090b0f] flex items-center justify-center group-hover:border-blue-400/60 transition-colors">
              <Shield size={14} className="text-blue-400" />
            </div>
            <div className="text-left leading-none">
              <span className="text-sm font-semibold text-white tracking-tight block">
                CrimeLens
              </span>
              <span className="text-[9px] font-mono uppercase tracking-[0.2em] text-zinc-500">
                gotham.os
              </span>
            </div>
          </button>
        </div>

        {/* Center: Precision Segmented Workbench Switcher */}
        <nav className="flex items-center bg-[#090b0f] border border-white/[0.08] p-0.5">
          {WORKBENCHES.map((wb) => {
            const Icon = wb.icon;
            const isActive = activeWorkbench === wb.id;
            return (
              <button
                key={wb.id}
                type="button"
                onClick={() => setActiveWorkbench(wb.id)}
                className={`relative px-3 sm:px-4 py-1.5 text-xs font-mono transition-colors cursor-pointer flex items-center gap-2 ${
                  isActive ? 'text-white' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="active-workbench-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute inset-0 bg-white/[0.08] border border-white/[0.14]"
                  />
                )}
                <Icon
                  size={13}
                  className={`relative z-10 ${isActive ? 'text-blue-400' : 'text-zinc-500'}`}
                />
                <span className="relative z-10 hidden sm:inline">{wb.label}</span>
                <span className="relative z-10 sm:hidden">{wb.num}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Omnibar, Live Ping, AIP Co-Pilot Launch Pill */}
        <div className="flex items-center gap-2.5 shrink-0">
          {/* Backend Latency Pill */}
          <div className="hidden xl:flex items-center gap-2 px-2.5 py-1 border border-white/[0.08] bg-[#090b0f] text-[10px] font-mono">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                apiLatency.status === 'online'
                  ? 'bg-emerald-400'
                  : apiLatency.status === 'degraded'
                  ? 'bg-amber-400'
                  : 'bg-zinc-500 animate-pulse'
              }`}
            />
            <span className="text-zinc-400">
              {apiLatency.status === 'online'
                ? `API ${apiLatency.ms}ms`
                : apiLatency.status === 'degraded'
                ? 'API OFFLINE'
                : 'SYNCING'}
            </span>
          </div>

          {/* Omnibar Trigger */}
          <button
            type="button"
            onClick={() => setOmnibarOpen(true)}
            className="hidden md:inline-flex items-center gap-2 px-3 py-1.5 border border-white/[0.1] bg-[#090b0f] hover:border-white/[0.22] text-[11px] font-mono text-zinc-400 hover:text-white transition-colors cursor-pointer"
          >
            <Command size={11} />
            <span>Omnibar</span>
            <kbd className="text-[10px] text-zinc-500 border border-white/[0.1] px-1">
              ⌘K
            </kbd>
          </button>

          {/* Stark White Hypergraph Pill: Launch AIP Co-Pilot */}
          <button
            type="button"
            onClick={() => handleOpenAIP(null)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Terminal size={12} />
            <span>AIP Co-Pilot</span>
          </button>
        </div>
      </header>

      {/* ====================================================================
          FULL-BLEED WORKBENCH VIEWPORT (100% WIDTH)
      ==================================================================== */}
      <main className="flex-1 min-h-0 overflow-hidden relative bg-[#07080a]">
        <AnimatePresence mode="wait">
          {activeWorkbench === 'analytics' && (
            <motion.div
              key="wb-analytics"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="h-full w-full"
            >
              <AnalyticsPage />
            </motion.div>
          )}

          {activeWorkbench === 'ml' && (
            <motion.div
              key="wb-ml"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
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
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="h-full w-full overflow-y-auto p-4 sm:p-6 lg:p-8"
            >
              <div className="max-w-[1600px] mx-auto">
                <ErrorBoundary
                  moduleCode="net.topology"
                  moduleName="Criminal Network Topology"
                >
                  <NetworkSection />
                </ErrorBoundary>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* ====================================================================
          ULTRA-THIN PALANTIR TELEMETRY STATUS RAIL
      ==================================================================== */}
      <footer className="h-7 px-4 sm:px-6 border-t border-white/[0.08] bg-[#050608] flex items-center justify-between text-[10px] font-mono text-zinc-500 shrink-0 z-40">
        <div className="flex items-center gap-3">
          <span className="text-zinc-300">OP.VARDHAN · L5</span>
          <span className="text-zinc-700">|</span>
          <span className="hidden sm:inline">KARNATAKA STATE INTEL</span>
        </div>

        <div className="flex items-center gap-4">
          <span className="hidden md:inline">⌘K OMNIBAR · ⌘J AIP CO-PILOT</span>
          <span className="text-zinc-300 tabular-nums">
            {clock.toISOString().slice(0, 10)}{' '}
            {clock.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })}
          </span>
        </div>
      </footer>

      {/* OVERLAYS */}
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