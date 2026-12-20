import React from 'react';
import {
  AlertTriangle,
  RefreshCw,
  RotateCcw,
  Terminal,
  Copy,
  Check,
  ChevronDown,
} from 'lucide-react';

const generateFaultId = () =>
  `FLT-${Math.random().toString(36).substring(2, 6).toUpperCase()}-${Date.now()
    .toString(36)
    .slice(-4)
    .toUpperCase()}`;

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
      faultId: null,
      timestamp: null,
      showTrace: false,
      copied: false,
    };
    this.copyTimeout = null;
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      error,
      faultId: generateFaultId(),
      timestamp: new Date().toISOString(),
    };
  }

  componentDidCatch(error, errorInfo) {
    this.setState({ errorInfo });
    if (typeof this.props.onError === 'function') {
      this.props.onError(error, errorInfo);
    }
    console.error(
      `[ErrorBoundary:${this.props.moduleCode || 'module'}]`,
      error,
      errorInfo
    );
  }

  componentDidUpdate(prevProps) {
    const { resetKeys } = this.props;
    if (
      this.state.hasError &&
      Array.isArray(resetKeys) &&
      Array.isArray(prevProps.resetKeys)
    ) {
      const changed =
        resetKeys.length !== prevProps.resetKeys.length ||
        resetKeys.some((key, idx) => !Object.is(key, prevProps.resetKeys[idx]));
      if (changed) {
        this.handleReset();
      }
    }
  }

  componentWillUnmount() {
    if (this.copyTimeout) clearTimeout(this.copyTimeout);
  }

  handleReset = () => {
    if (typeof this.props.onReset === 'function') {
      this.props.onReset();
    }
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
      faultId: null,
      timestamp: null,
      showTrace: false,
      copied: false,
    });
  };

  handleHardReload = () => {
    window.location.reload();
  };

  handleCopyDiagnostics = async () => {
    const { error, errorInfo, faultId, timestamp } = this.state;
    const payload = {
      faultId,
      timestamp,
      module: this.props.moduleName || 'Analytics Module',
      url: typeof window !== 'undefined' ? window.location.href : '',
      message: error?.message || 'Unknown runtime error',
      stack: error?.stack || null,
      componentStack: errorInfo?.componentStack || null,
    };

    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      this.setState({ copied: true });
      if (this.copyTimeout) clearTimeout(this.copyTimeout);
      this.copyTimeout = setTimeout(() => this.setState({ copied: false }), 2000);
    } catch {
      console.warn('Clipboard write unavailable.');
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { error, errorInfo, faultId, timestamp, showTrace, copied } = this.state;
    const moduleCode = this.props.moduleCode || 'sys.fault_boundary';
    const moduleName = this.props.moduleName || 'Telemetry Module';

    return (
      <section
        role="alert"
        className="w-full bg-[#07080a] border border-white/[0.08] overflow-hidden"
      >
        {/* Top Obsidian Status Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-white/[0.08] bg-[#090b0f]">
          <div className="flex items-center gap-2.5 text-[11px] font-mono">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500" />
            </span>
            <span className="text-rose-400 uppercase tracking-[0.18em] font-semibold">
              {moduleCode}
            </span>
            <span className="text-zinc-700">/</span>
            <span className="text-zinc-400">{faultId}</span>
          </div>

          <div className="text-[11px] font-mono text-zinc-500 tabular-nums">
            {timestamp ? timestamp.replace('T', ' ').slice(0, 19) + ' UTC' : ''}
          </div>
        </div>

        {/* Main Fault Readout */}
        <div
          className="p-6 sm:p-8 bg-[#050608]"
          style={{
            backgroundImage:
              'radial-gradient(rgba(244,63,94,0.06) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        >
          <div className="max-w-2xl border-l-2 border-rose-500 pl-5 space-y-4">
            <div>
              <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.2em] text-rose-400 mb-1.5">
                <AlertTriangle size={12} />
                <span>runtime_exception_isolated</span>
              </div>
              <h2 className="text-xl font-semibold text-white tracking-tight">
                {moduleName} encountered a rendering fault
              </h2>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed mt-1.5">
                This panel has been isolated so the rest of the command dashboard
                remains operational. You can remount the module or inspect the
                diagnostic trace below.
              </p>
            </div>

            {/* Error Message Strip */}
            <div className="bg-[#090b0f] border border-white/[0.08] px-3.5 py-2.5 font-mono text-xs text-rose-300 break-words">
              {error?.name ? `${error.name}: ` : ''}
              {error?.message || 'Unexpected rendering exception.'}
            </div>

            {/* Action Bar */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={this.handleReset}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
              >
                <RefreshCw size={12} />
                Reload Module
              </button>

              <button
                type="button"
                onClick={this.handleHardReload}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 border border-white/[0.12] bg-[#07080a] hover:bg-white/[0.05] text-zinc-200 text-xs font-mono transition-colors cursor-pointer"
              >
                <RotateCcw size={12} />
                Hard Refresh
              </button>

              <button
                type="button"
                onClick={() => this.setState((s) => ({ showTrace: !s.showTrace }))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-white/[0.08] bg-transparent hover:bg-white/[0.04] text-zinc-400 hover:text-zinc-200 text-xs font-mono transition-colors cursor-pointer"
              >
                <Terminal size={12} />
                <span>{showTrace ? 'Hide Trace' : 'Inspect Trace'}</span>
                <ChevronDown
                  size={12}
                  className={`transition-transform duration-150 ${
                    showTrace ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={this.handleCopyDiagnostics}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-white/[0.08] bg-transparent hover:bg-white/[0.04] text-zinc-400 hover:text-zinc-200 text-xs font-mono transition-colors cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check size={12} className="text-emerald-400" />
                    <span className="text-emerald-400">Copied JSON</span>
                  </>
                ) : (
                  <>
                    <Copy size={12} />
                    <span>Copy Report</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Collapsible Diagnostic Stack Viewer */}
          {showTrace && (
            <div className="mt-6 border border-white/[0.08] bg-[#07080a] divide-y divide-white/[0.06]">
              {error?.stack && (
                <div className="p-4">
                  <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 mb-2">
                    js_stack_trace
                  </p>
                  <pre className="text-[11px] font-mono text-zinc-400 overflow-x-auto max-h-48 leading-relaxed whitespace-pre-wrap">
                    {error.stack}
                  </pre>
                </div>
              )}

              {errorInfo?.componentStack && (
                <div className="p-4">
                  <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 mb-2">
                    react_component_stack
                  </p>
                  <pre className="text-[11px] font-mono text-zinc-500 overflow-x-auto max-h-44 leading-relaxed whitespace-pre-wrap">
                    {errorInfo.componentStack.trim()}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    );
  }
}

export default ErrorBoundary;