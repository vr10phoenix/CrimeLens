import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Activity,
  GitBranch,
  Map as MapIcon,
  Clock,
  Users,
  Layers,
  Maximize2,
  Search,
  Radio,
  Command,
  ArrowUp,
  X,
  CornerDownLeft,
} from 'lucide-react';
import CommandCentreCards from '../components/CommandCentreCards';
import TemporalSection from '../components/TemporalSection';
import SpatialSection from '../components/SpatialSection';
import ProfilingSection from '../components/ProfilingSection';
import NetworkSection from '../components/NetworkSection';
import ErrorBoundary from '../components/ErrorBoundary';

// ============================================================================
// MODULE REGISTRY
// ============================================================================
const MODULES = [
  {
    id: 'overview',
    num: '01',
    code: 'sys.command',
    label: 'Overview',
    title: 'Command Centre & Constellation',
    icon: Activity,
  },
  {
    id: 'network',
    num: '02',
    code: 'net.topology',
    label: 'Network',
    title: 'Financial & Criminal Network Intelligence',
    icon: GitBranch,
  },
  {
    id: 'spatial',
    num: '03',
    code: 'geo.spatial',
    label: 'Spatial',
    title: 'Spatial Hotspots & Migration Corridors',
    icon: MapIcon,
  },
  {
    id: 'temporal',
    num: '04',
    code: 'temp.pulse',
    label: 'Temporal',
    title: 'Temporal & Categorical Intelligence',
    icon: Clock,
  },
  {
    id: 'profiling',
    num: '05',
    code: 'prof.subjects',
    label: 'Profiling',
    title: 'Subject Profiling & Threat Telemetry',
    icon: Users,
  },
];

// ============================================================================
// COMMAND PALETTE MODAL (⌘K / Ctrl+K)
// ============================================================================
const CommandPalette = ({
  open,
  onClose,
  onSelectModule,
  liveMode,
  onToggleLive,
  viewMode,
  onToggleViewMode,
}) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const actions = [
    ...MODULES.map((m) => ({
      id: `nav-${m.id}`,
      group: 'MODULES',
      label: `${m.num} · ${m.title}`,
      hint: m.code,
      icon: m.icon,
      run: () => onSelectModule(m.id),
    })),
    {
      id: 'act-live',
      group: 'SYSTEM',
      label: liveMode ? 'Disable Live Telemetry Sync' : 'Enable Live Telemetry Sync',
      hint: liveMode ? 'currently ON' : 'currently OFF',
      icon: Radio,
      run: onToggleLive,
    },
    {
      id: 'act-view',
      group: 'WORKSPACE',
      label:
        viewMode === 'stack'
          ? 'Switch to Focused Single-Module View'
          : 'Switch to Full-Stack Briefing View',
      hint: viewMode === 'stack' ? 'STACK → FOCUS' : 'FOCUS → STACK',
      icon: viewMode === 'stack' ? Maximize2 : Layers,
      run: onToggleViewMode,
    },
  ];

  const filtered = actions.filter(
    (a) =>
      !query.trim() ||
      a.label.toLowerCase().includes(query.toLowerCase()) ||
      a.hint.toLowerCase().includes(query.toLowerCase())
  );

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
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-[#090b0f] border border-white/[0.14] shadow-2xl overflow-hidden"
          >
            {/* Search Input */}
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
              <Search size={15} className="text-zinc-500 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') onClose();
                  if (e.key === 'Enter' && filtered[0]) {
                    filtered[0].run();
                    onClose();
                  }
                }}
                placeholder="Jump to module or run command..."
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

            {/* Results */}
            <div className="max-h-[340px] overflow-y-auto divide-y divide-white/[0.05]">
              {filtered.length > 0 ? (
                filtered.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        item.run();
                        onClose();
                      }}
                      className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.05] transition-colors cursor-pointer group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon
                          size={14}
                          className="text-zinc-500 group-hover:text-blue-400 shrink-0"
                        />
                        <span className="text-xs sm:text-sm text-zinc-200 group-hover:text-white truncate">
                          {item.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] font-mono text-zinc-500">
                          {item.hint}
                        </span>
                        <CornerDownLeft
                          size={11}
                          className="text-zinc-600 opacity-0 group-hover:opacity-100"
                        />
                      </div>
                    </button>
                  );
                })
              ) : (
                <div className="py-10 text-center text-xs font-mono text-zinc-600">
                  no matching commands
                </div>
              )}
            </div>

            {/* Footer Hints */}
            <div className="px-4 py-2.5 border-t border-white/[0.08] bg-[#07080a] flex items-center justify-between text-[10px] font-mono text-zinc-500">
              <span>ENTER to execute · ESC to dismiss</span>
              <span>KEYS 1–5 quick jump</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

// ============================================================================
// MAIN ANALYTICS WORKSPACE
// ============================================================================
const AnalyticsPage = () => {
  const [liveMode, setLiveMode] = useState(true);
  const [viewMode, setViewMode] = useState('stack'); // 'stack' | 'focus'
  const [activeModule, setActiveModule] = useState('overview');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);

  const scrollContainerRef = useRef(null);

  const handleSelectModule = useCallback(
    (moduleId) => {
      setActiveModule(moduleId);
      if (viewMode === 'stack') {
        const el = document.getElementById(`section-${moduleId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      } else if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [viewMode]
  );

  // Global keyboard shortcuts (⌘K / Ctrl+K for palette, 1-5 for quick jump)
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName?.toLowerCase();
      const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }

      if (isTyping || paletteOpen) return;

      const numIdx = Number(e.key) - 1;
      if (numIdx >= 0 && numIdx < MODULES.length) {
        handleSelectModule(MODULES[numIdx].id);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSelectModule, paletteOpen]);

  // Scroll-spy for active module indicator in STACK mode
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const onScroll = () => {
      setShowScrollTop(container.scrollTop > 480);

      if (viewMode !== 'stack') return;
      const offset = container.scrollTop + 160;
      for (let i = MODULES.length - 1; i >= 0; i--) {
        const el = document.getElementById(`section-${MODULES[i].id}`);
        if (el && el.offsetTop <= offset) {
          setActiveModule(MODULES[i].id);
          break;
        }
      }
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    return () => container.removeEventListener('scroll', onScroll);
  }, [viewMode]);

  const renderModule = (id) => {
    switch (id) {
      case 'overview':
        return (
          <ErrorBoundary moduleCode="sys.command" moduleName="Command Centre">
            <CommandCentreCards liveMode={liveMode} />
          </ErrorBoundary>
        );
      case 'network':
        return (
          <ErrorBoundary
            moduleCode="net.topology"
            moduleName="Financial & Criminal Network"
          >
            <NetworkSection />
          </ErrorBoundary>
        );
      case 'spatial':
        return (
          <ErrorBoundary
            moduleCode="geo.spatial"
            moduleName="Spatial Hotspots & Migration"
          >
            <SpatialSection />
          </ErrorBoundary>
        );
      case 'temporal':
        return (
          <ErrorBoundary
            moduleCode="temp.pulse"
            moduleName="Temporal & Categorical Intelligence"
          >
            <TemporalSection />
          </ErrorBoundary>
        );
      case 'profiling':
        return (
          <ErrorBoundary
            moduleCode="prof.subjects"
            moduleName="Subject Profiling & Threat Telemetry"
          >
            <ProfilingSection />
          </ErrorBoundary>
        );
      default:
        return null;
    }
  };

  return (
    <div
      ref={scrollContainerRef}
      className="h-full w-full bg-[#07080a] text-zinc-200 overflow-y-auto relative selection:bg-blue-500/30 selection:text-white"
    >
      {/* Subtle Obsidian Dot-Matrix Backdrop */}
      <div
        className="fixed inset-0 pointer-events-none opacity-45"
        style={{
          backgroundImage:
            'radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }}
      />

      {/* Sticky Hypergraph Top Command Bar */}
      <header className="sticky top-0 z-40 bg-[#07080a]/90 backdrop-blur-xl border-b border-white/[0.08]">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-4">
          {/* Brand + Section Navigation */}
          <div className="flex items-center gap-6 min-w-0">
            <button
              type="button"
              onClick={() => handleSelectModule('overview')}
              className="flex items-center gap-2.5 shrink-0 cursor-pointer group"
            >
              <span className="w-2 h-2 bg-blue-400 group-hover:bg-rose-500 transition-colors" />
              <span className="text-sm font-semibold text-white tracking-tight">
                Hypergraph
              </span>
              <span className="hidden md:inline text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 border-l border-white/[0.1] pl-2.5">
                Crime Intel
              </span>
            </button>

            <nav className="hidden lg:flex items-center gap-1">
              {MODULES.map((m) => {
                const isActive = activeModule === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectModule(m.id)}
                    className={`px-3 py-1.5 text-xs font-mono transition-colors cursor-pointer ${
                      isActive
                        ? 'text-white bg-white/[0.07] border border-white/[0.12]'
                        : 'text-zinc-500 hover:text-zinc-200 border border-transparent'
                    }`}
                  >
                    <span className="text-zinc-600 mr-1.5">{m.num}</span>
                    {m.label}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right: Command Palette, Workspace Mode, Live Sync */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 border border-white/[0.1] bg-[#0b0d12] hover:border-white/[0.2] text-[11px] font-mono text-zinc-400 hover:text-white transition-colors cursor-pointer"
            >
              <Command size={11} />
              <span>Jump</span>
              <kbd className="text-[10px] text-zinc-500 border border-white/[0.1] px-1">
                ⌘K
              </kbd>
            </button>

            {/* STACK vs FOCUS Workspace Switcher */}
            <div className="inline-flex border border-white/[0.1] bg-[#0b0d12] text-[10px] font-mono">
              <button
                type="button"
                onClick={() => setViewMode('stack')}
                title="Full scrollable briefing"
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 transition-colors cursor-pointer ${
                  viewMode === 'stack'
                    ? 'bg-white text-black font-bold'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Layers size={11} />
                <span className="hidden sm:inline">STACK</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('focus')}
                title="Isolated single-module workspace"
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 transition-colors cursor-pointer ${
                  viewMode === 'focus'
                    ? 'bg-white text-black font-bold'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Maximize2 size={11} />
                <span className="hidden sm:inline">FOCUS</span>
              </button>
            </div>

            {/* Live Telemetry Toggle */}
            <button
              type="button"
              onClick={() => setLiveMode((v) => !v)}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                liveMode
                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                  : 'bg-[#0b0d12] border-white/[0.12] text-zinc-400 hover:text-white'
              }`}
            >
              <span className="relative flex h-1.5 w-1.5">
                {liveMode && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                )}
                <span
                  className={`relative inline-flex rounded-full h-1.5 w-1.5 ${
                    liveMode ? 'bg-emerald-400' : 'bg-zinc-600'
                  }`}
                />
              </span>
              {liveMode ? 'LIVE' : 'PAUSED'}
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Module Strip */}
        <div className="lg:hidden flex items-center gap-1 overflow-x-auto px-4 py-2 border-t border-white/[0.06] bg-[#07080a]">
          {MODULES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => handleSelectModule(m.id)}
              className={`px-2.5 py-1 text-[11px] font-mono whitespace-nowrap cursor-pointer ${
                activeModule === m.id
                  ? 'bg-white text-black font-bold'
                  : 'text-zinc-400 border border-white/[0.08]'
              }`}
            >
              {m.num} {m.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Intelligence Canvas */}
      <main className="relative z-10 max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {viewMode === 'stack' ? (
          <div className="space-y-12">
            {MODULES.map((m) => (
              <div
                key={m.id}
                id={`section-${m.id}`}
                className="scroll-mt-20"
              >
                {renderModule(m.id)}
              </div>
            ))}
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={activeModule}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
            >
              {renderModule(activeModule)}
            </motion.div>
          </AnimatePresence>
        )}

        {/* Minimalist Telemetry Footer */}
        <footer className="mt-16 pt-6 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-4 text-[11px] font-mono text-zinc-600">
          <div className="flex items-center gap-3">
            <span className="text-zinc-400">HYPERGRAPH // CRIME INTEL</span>
            <span>·</span>
            <span>5 MODULES ONLINE</span>
          </div>
          <div className="flex items-center gap-4">
            <span>KEYS 1–5: JUMP MODULE</span>
            <span>·</span>
            <span>⌘K: COMMAND PALETTE</span>
          </div>
        </footer>
      </main>

      {/* Floating Scroll-to-Top Control */}
      <AnimatePresence>
        {showScrollTop && viewMode === 'stack' && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            onClick={() =>
              scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
            }
            aria-label="Scroll to top"
            className="fixed bottom-6 right-6 z-40 p-2.5 bg-[#090b0f] border border-white/[0.16] text-zinc-300 hover:text-white hover:border-white/40 shadow-2xl cursor-pointer"
          >
            <ArrowUp size={15} />
          </motion.button>
        )}
      </AnimatePresence>

      {/* Keyboard Command Palette */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectModule={handleSelectModule}
        liveMode={liveMode}
        onToggleLive={() => setLiveMode((v) => !v)}
        viewMode={viewMode}
        onToggleViewMode={() =>
          setViewMode((m) => (m === 'stack' ? 'focus' : 'stack'))
        }
      />
    </div>
  );
};

export default AnalyticsPage;