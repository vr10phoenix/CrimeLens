import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Shield,
  Users,
  Target,
  Activity,
  TrendingUp,
  TrendingDown,
  RefreshCw,
} from 'lucide-react';
import { AreaChart, Area, ResponsiveContainer, Tooltip } from 'recharts';
import { motion } from 'framer-motion';
import axios from 'axios';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

const API_BASE = 'http://localhost:8001/api/analytics';

function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// Smooth Counter Hook (properly resets when target value updates)
const useCounter = (end, duration = 1200) => {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const target = Number(end) || 0;
    if (target === 0) {
      setCount(0);
      return;
    }

    let frameId;
    let startTime = null;
    const easeOutExpo = (x) => (x === 1 ? 1 : 1 - Math.pow(2, -10 * x));

    const animate = (timestamp) => {
      if (!startTime) startTime = timestamp;
      const progress = Math.min((timestamp - startTime) / duration, 1);
      setCount(Math.floor(easeOutExpo(progress) * target));
      if (progress < 1) frameId = requestAnimationFrame(animate);
    };

    frameId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frameId);
  }, [end, duration]);

  return count;
};

// ============================================================================
// INTERACTIVE HYPERGRAPH CONSTELLATION CANVAS (60fps HTML5 Canvas)
// ============================================================================
const CrimeConstellationCanvas = ({ crimeHeads = [], onHoverNode }) => {
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const mouseRef = useRef({ x: -999, y: -999, active: false });
  const hoveredIdRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    let animId;
    let width = container.clientWidth || 560;
    let height = container.clientHeight || 360;

    const setupSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = container.clientWidth || 560;
      height = container.clientHeight || 360;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    setupSize();
    const resizeObserver = new ResizeObserver(setupSize);
    resizeObserver.observe(container);

    // Seed primary data nodes from /crime_types (or fallback clusters)
    const fallbackHeads = [
      { crimeheadname: 'Cyber & Financial Fraud', count: 3420 },
      { crimeheadname: 'Property & Theft', count: 2890 },
      { crimeheadname: 'Narcotics & Contraband', count: 1640 },
      { crimeheadname: 'Organized Syndicate', count: 1210 },
      { crimeheadname: 'Assault & Battery', count: 980 },
      { crimeheadname: 'Arms & Weapons', count: 640 },
      { crimeheadname: 'Extortion Rings', count: 490 },
      { crimeheadname: 'Vehicle Trafficking', count: 410 },
      { crimeheadname: 'Identity Forgery', count: 320 },
      { crimeheadname: 'Public Order', count: 270 },
    ];

    const sourceList = crimeHeads.length > 0 ? crimeHeads.slice(0, 12) : fallbackHeads;
    const maxCount = Math.max(...sourceList.map((d) => Number(d.count) || 1), 1);

    // Primary mesh nodes
    const nodes = sourceList.map((item, i) => {
      const angle = (i / sourceList.length) * Math.PI * 2 + 0.4;
      const spreadX = width * 0.34;
      const spreadY = height * 0.34;
      const radiusFactor = 0.45 + ((i * 37) % 55) / 100;
      const count = Number(item.count) || 0;
      return {
        id: i,
        label: item.crimeheadname || `Cluster ${i + 1}`,
        count,
        x: width / 2 + Math.cos(angle) * spreadX * radiusFactor,
        y: height / 2 + Math.sin(angle) * spreadY * radiusFactor,
        vx: (Math.random() - 0.5) * 0.28,
        vy: (Math.random() - 0.5) * 0.28,
        r: 3.5 + (count / maxCount) * 4.5,
        isHotspot: i === 0,
      };
    });

    // Ambient starfield / vector cloud particles
    const particles = Array.from({ length: 140 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.12,
      vy: (Math.random() - 0.5) * 0.12,
      r: Math.random() * 1.4 + 0.4,
      alpha: Math.random() * 0.38 + 0.08,
    }));

    let tick = 0;

    const render = () => {
      tick += 0.012;
      ctx.clearRect(0, 0, width, height);

      // 1. Subtle radial void vignette
      const bgGrad = ctx.createRadialGradient(
        width * 0.52,
        height * 0.5,
        10,
        width * 0.52,
        height * 0.5,
        Math.max(width, height) * 0.65
      );
      bgGrad.addColorStop(0, 'rgba(59, 130, 246, 0.06)');
      bgGrad.addColorStop(0.55, 'rgba(7, 8, 10, 0)');
      bgGrad.addColorStop(1, 'rgba(7, 8, 10, 0)');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      // 2. Ambient point cloud
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < 0) p.x = width;
        if (p.x > width) p.x = 0;
        if (p.y < 0) p.y = height;
        if (p.y > height) p.y = 0;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(203, 213, 225, ${p.alpha})`;
        ctx.fill();
      }

      // 3. Update primary nodes (gentle drift inside bounds)
      const pad = 42;
      let nearest = null;
      let nearestDist = 48;

      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < pad || n.x > width - pad) n.vx *= -1;
        if (n.y < pad || n.y > height - pad) n.vy *= -1;

        if (mouseRef.current.active) {
          const dx = mouseRef.current.x - n.x;
          const dy = mouseRef.current.y - n.y;
          const dist = Math.hypot(dx, dy);
          if (dist < nearestDist) {
            nearestDist = dist;
            nearest = n;
          }
        }
      }

      const nextHoverId = nearest ? nearest.id : null;
      if (nextHoverId !== hoveredIdRef.current) {
        hoveredIdRef.current = nextHoverId;
        if (onHoverNode) {
          onHoverNode(nearest ? { label: nearest.label, count: nearest.count } : null);
        }
      }

      // 4. Translucent simplex triangles (Hypergraph mesh effect)
      const maxEdgeDist = Math.min(width, height) * 0.42;
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const d1 = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
          if (d1 > maxEdgeDist) continue;

          for (let k = j + 1; k < nodes.length; k++) {
            const d2 = Math.hypot(nodes[j].x - nodes[k].x, nodes[j].y - nodes[k].y);
            const d3 = Math.hypot(nodes[i].x - nodes[k].x, nodes[i].y - nodes[k].y);
            if (d2 < maxEdgeDist && d3 < maxEdgeDist) {
              const isHighlighted =
                nearest &&
                (nearest.id === nodes[i].id ||
                  nearest.id === nodes[j].id ||
                  nearest.id === nodes[k].id);
              ctx.beginPath();
              ctx.moveTo(nodes[i].x, nodes[i].y);
              ctx.lineTo(nodes[j].x, nodes[j].y);
              ctx.lineTo(nodes[k].x, nodes[k].y);
              ctx.closePath();
              ctx.fillStyle = isHighlighted
                ? 'rgba(96, 165, 250, 0.11)'
                : 'rgba(96, 165, 250, 0.035)';
              ctx.fill();
            }
          }
        }
      }

      // 5. Crisp wireframe edges
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          if (dist < maxEdgeDist) {
            const isConnected =
              nearest && (nearest.id === a.id || nearest.id === b.id);
            const alpha = isConnected
              ? 0.65
              : (1 - dist / maxEdgeDist) * 0.28;

            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = isConnected
              ? `rgba(147, 197, 253, ${alpha})`
              : `rgba(96, 165, 250, ${alpha})`;
            ctx.lineWidth = isConnected ? 1.3 : 0.7;
            ctx.stroke();
          }
        }
      }

      // 6. Nodes + focal crimson/ice-blue halo
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const isHovered = nearest && nearest.id === n.id;

        // Pulsing ring on primary hotspot or hovered node
        if (isHovered || n.isHotspot) {
          const pulse = 1 + Math.sin(tick * 2.5) * 0.25;
          ctx.beginPath();
          ctx.arc(n.x, n.y, (isHovered ? 16 : 12) * pulse, 0, Math.PI * 2);
          ctx.strokeStyle = isHovered
            ? 'rgba(244, 63, 94, 0.65)'
            : 'rgba(96, 165, 250, 0.35)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        // Glow core
        const glow = ctx.createRadialGradient(n.x, n.y, 0.5, n.x, n.y, n.r * 3.2);
        glow.addColorStop(
          0,
          isHovered
            ? 'rgba(244, 63, 94, 0.95)'
            : n.isHotspot
            ? 'rgba(244, 63, 94, 0.6)'
            : 'rgba(147, 197, 253, 0.65)'
        );
        glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r * 3.2, 0, Math.PI * 2);
        ctx.fill();

        // Solid crisp sphere
        ctx.beginPath();
        ctx.arc(n.x, n.y, isHovered ? n.r + 1.5 : n.r, 0, Math.PI * 2);
        ctx.fillStyle = isHovered ? '#ffffff' : n.isHotspot ? '#fb7185' : '#e2e8f0';
        ctx.fill();

        // Monospace label on hover or top 2 clusters
        if (isHovered || i < 2) {
          ctx.font = `${isHovered ? '600 11px' : '500 10px'} ui-monospace, SFMono-Regular, Menlo, monospace`;
          ctx.fillStyle = isHovered ? '#ffffff' : 'rgba(161, 161, 170, 0.75)';
          ctx.fillText(
            n.label.length > 22 ? `${n.label.slice(0, 20)}…` : n.label,
            n.x + n.r + 8,
            n.y + 3
          );
        }
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
    };
  }, [crimeHeads, onHoverNode]);

  const handleMouseMove = (e) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    mouseRef.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      active: true,
    };
  };

  const handleMouseLeave = () => {
    mouseRef.current.active = false;
    hoveredIdRef.current = null;
    if (onHoverNode) onHoverNode(null);
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full h-[300px] sm:h-[360px] select-none cursor-crosshair"
    >
      <canvas
        ref={canvasRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        className="block w-full h-full"
      />
      <div className="absolute bottom-3 right-4 text-[10px] font-mono text-zinc-600 pointer-events-none">
        hover nodes to inspect cluster volume
      </div>
    </div>
  );
};

// ============================================================================
// MINIMALIST HAIRLINE SPARKLINE
// ============================================================================
const MiniSparkline = ({ data, color, id }) => (
  <ResponsiveContainer width="100%" height={44}>
    <AreaChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
      <defs>
        <linearGradient id={`spark-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.28} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <Tooltip
        content={({ active, payload }) => {
          if (!active || !payload?.length) return null;
          return (
            <div className="bg-[#0c0e12] border border-white/[0.12] text-white px-2 py-1 text-[11px] font-mono tabular-nums">
              {Number(payload[0].value).toLocaleString()}
            </div>
          );
        }}
        cursor={{ stroke: 'rgba(255,255,255,0.18)', strokeWidth: 1 }}
      />
      <Area
        type="monotone"
        dataKey="value"
        stroke={color}
        strokeWidth={1.5}
        fillOpacity={1}
        fill={`url(#spark-${id})`}
        animationDuration={900}
      />
    </AreaChart>
  </ResponsiveContainer>
);

// ============================================================================
// HAIRLINE TELEMETRY CELL
// ============================================================================
const TelemetryCell = ({
  id,
  icon: Icon,
  label,
  code,
  value,
  trend,
  sparkData,
  accentHex,
  suffix = '',
  invertTrendColor = false,
}) => {
  const animatedValue = useCounter(value);
  const isUp = trend >= 0;
  // For crimes/response time, downward trend is favorable
  const isFavorable = invertTrendColor ? !isUp : isUp;

  return (
    <div className="group bg-[#07080a] hover:bg-[#0b0d12] transition-colors duration-200 p-5 sm:p-6 flex flex-col justify-between min-h-[156px]">
      <div className="flex items-start justify-between gap-2 mb-5">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 mb-1">
            <Icon size={12} style={{ color: accentHex }} />
            <span>{code}</span>
          </div>
          <p className="text-xs font-medium text-zinc-300">{label}</p>
        </div>

        {trend !== undefined && (
          <span
            className={cn(
              'inline-flex items-center gap-1 text-[11px] font-mono font-medium tabular-nums px-2 py-0.5 border',
              isFavorable
                ? 'border-emerald-500/25 text-emerald-400 bg-emerald-500/[0.06]'
                : 'border-rose-500/25 text-rose-400 bg-rose-500/[0.06]'
            )}
          >
            {isUp ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
            {Math.abs(trend)}%
          </span>
        )}
      </div>

      <div className="flex items-end justify-between gap-4">
        <div className="text-3xl sm:text-4xl font-mono font-medium text-white tracking-tight tabular-nums leading-none">
          {animatedValue.toLocaleString()}
          {suffix && (
            <span className="text-lg text-zinc-500 ml-0.5 font-normal">{suffix}</span>
          )}
        </div>
        <div className="w-24 sm:w-28 shrink-0 -mb-1">
          {sparkData?.length > 0 && (
            <MiniSparkline id={id} data={sparkData} color={accentHex} />
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// MAIN EXPORT: COMMAND CENTRE HERO + TELEMETRY STRIP
// ============================================================================
const CommandCentreCards = ({ liveMode = true }) => {
  const [stats, setStats] = useState(null);
  const [crimeHeads, setCrimeHeads] = useState([]);
  const [hoveredCluster, setHoveredCluster] = useState(null);
  const [sparklines, setSparklines] = useState({
    firs: [],
    gangs: [],
    closure: [],
    arrest: [],
  });
  const [loading, setLoading] = useState(true);
  const [lastSynced, setLastSynced] = useState(() => new Date());
  const [isRefreshing, setIsRefreshing] = useState(false);

  const fetchStats = useCallback(async (manual = false) => {
    if (manual) setIsRefreshing(true);
    try {
      const [statsRes, crimesRes] = await Promise.all([
        axios.get(`${API_BASE}/stats/enhanced`).catch(() => ({
          data: {
            total_firs: 12450,
            total_gangs: 84,
            closure_rate_pct: 68,
            avg_days_to_first_arrest: 14,
          },
        })),
        axios.get(`${API_BASE}/crime_types`).catch(() => ({ data: [] })),
      ]);

      const data = statsRes.data;
      setStats(data);
      if (Array.isArray(crimesRes.data)) {
        setCrimeHeads(crimesRes.data);
      }

      const genSpark = (base, variance, trend = 'up') => {
        let current = Math.max(1, base);
        return Array.from({ length: 14 }, (_, i) => {
          const change = Math.random() * variance * 2 - variance;
          const drift = trend === 'up' ? i * variance * 0.16 : -i * variance * 0.16;
          current = Math.max(1, current + change + drift);
          return { value: Math.floor(current) };
        });
      };

      setSparklines({
        firs: genSpark((data.total_firs || 1200) / 30, 18, 'down'),
        gangs: genSpark(data.total_gangs || 20, 4, 'down'),
        closure: genSpark(data.closure_rate_pct || 60, 3, 'up'),
        arrest: genSpark(data.avg_days_to_first_arrest || 10, 2, 'down'),
      });
      setLastSynced(new Date());
    } catch (err) {
      console.error('Stats fetch error:', err);
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchStats(false);
  }, [fetchStats]);

  useEffect(() => {
    if (!liveMode) return;
    const interval = setInterval(() => fetchStats(false), 30000);
    return () => clearInterval(interval);
  }, [liveMode, fetchStats]);

  const handleHoverNode = useCallback((node) => {
    setHoveredCluster(node);
  }, []);

  if (loading) {
    return (
      <div className="w-full bg-[#07080a] border border-white/[0.08] animate-pulse">
        <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[360px]">
          <div className="lg:col-span-5 p-8 space-y-5">
            <div className="h-3 w-36 bg-white/[0.06]" />
            <div className="h-10 w-64 bg-white/[0.08]" />
            <div className="h-16 w-full bg-white/[0.05]" />
          </div>
          <div className="lg:col-span-7 bg-white/[0.02]" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 border-t border-white/[0.08] divide-y md:divide-y-0 md:divide-x divide-white/[0.08]">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-36 p-6 bg-[#07080a]" />
          ))}
        </div>
      </div>
    );
  }

  const topCrime = crimeHeads[0];
  const displayHeadlineMetric = hoveredCluster
    ? hoveredCluster.count
    : stats.closure_rate_pct;
  const displayMetricSuffix = hoveredCluster ? '' : '%';
  const displayMetricCaption = hoveredCluster
    ? `logged FIRs in cluster "${hoveredCluster.label}"`
    : 'case resolution rate across active Karnataka jurisdiction';

  const cardConfig = [
    {
      id: 'firs',
      icon: Shield,
      code: 'kpi.firs',
      label: 'Active FIRs Indexed',
      value: stats.total_firs,
      trend: -2.4,
      invertTrendColor: true,
      sparkData: sparklines.firs,
      accentHex: '#60a5fa', // Ice blue
    },
    {
      id: 'gangs',
      icon: Users,
      code: 'kpi.syndicates',
      label: 'Tracked Syndicates',
      value: stats.total_gangs,
      trend: -5.1,
      invertTrendColor: true,
      sparkData: sparklines.gangs,
      accentHex: '#f43f5e', // Surgical crimson
    },
    {
      id: 'closure',
      icon: Target,
      code: 'kpi.clearance',
      label: 'Resolution Rate',
      value: stats.closure_rate_pct,
      trend: 8.2,
      suffix: '%',
      sparkData: sparklines.closure,
      accentHex: '#e4e4e7', // Stark monochrome white
    },
    {
      id: 'arrest',
      icon: Activity,
      code: 'kpi.response',
      label: 'Avg Days to Arrest',
      value: stats.avg_days_to_first_arrest || 0,
      trend: -12.5,
      invertTrendColor: true,
      suffix: 'd',
      sparkData: sparklines.arrest,
      accentHex: '#38bdf8', // Electric cyan
    },
  ];

  return (
    <motion.section
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.45 }}
      className="w-full bg-[#07080a] border border-white/[0.08] overflow-hidden"
    >
      {/* Top Hairline Status Bar (mirrors Hypergraph explorer header) */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 border-b border-white/[0.08] bg-[#090b0f]">
        <div className="flex items-center gap-3 text-[11px] font-mono text-zinc-400">
          <span className="text-zinc-500">telemetry</span>
          <span className="text-zinc-700">/</span>
          <span className="text-zinc-200">karnataka-crime-graph</span>
          {liveMode && (
            <span className="inline-flex items-center gap-1.5 ml-2 text-emerald-400">
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400" />
              </span>
              live
            </span>
          )}
        </div>

        <div className="flex items-center gap-4">
          <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono">
            <span className="text-zinc-500">as_of</span>
            <span className="text-zinc-200 tabular-nums">
              {lastSynced.toISOString().slice(0, 10)}{' '}
              {lastSynced.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          </div>
          <button
            type="button"
            onClick={() => fetchStats(true)}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-white text-black text-[11px] font-semibold hover:bg-zinc-200 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw size={11} className={isRefreshing ? 'animate-spin' : ''} />
            Sync Feed
          </button>
        </div>
      </div>

      {/* Editorial Split-Pane Hero */}
      <div className="grid grid-cols-1 lg:grid-cols-12 items-center">
        {/* Left: Editorial Narrative & Giant Monospace Stat */}
        <div className="lg:col-span-5 p-6 sm:p-8 lg:p-10 flex flex-col justify-between space-y-6">
          <div>
            <p className="text-[11px] font-mono text-blue-400 tracking-wider mb-3">
              {lastSynced.toISOString().slice(0, 10)} · LIVE INTELLIGENCE
            </p>
            <h1 className="text-3xl sm:text-4xl font-semibold text-white tracking-tight leading-[1.12] mb-4">
              Crime Intelligence Graph.
            </h1>
            <p className="text-sm text-zinc-400 leading-relaxed max-w-md">
              Real-time spatial, temporal, and Neo4j syndicate telemetry across{' '}
              <span className="text-zinc-200 font-mono">
                {Number(stats.total_firs || 0).toLocaleString()}
              </span>{' '}
              indexed FIR records.
            </p>
          </div>

          {/* Left-bordered Editorial Callout */}
          <div className="border-l border-white/20 pl-4 py-0.5 space-y-1">
            <p className="text-[11px] font-mono text-zinc-500">
              {hoveredCluster ? 'active_cluster' : 'dominant_modus_operandi'}
            </p>
            <p className="text-sm text-zinc-200 leading-snug">
              {hoveredCluster
                ? `${hoveredCluster.label} accounts for ${hoveredCluster.count.toLocaleString()} linked incident nodes in the current topology.`
                : topCrime
                ? `${topCrime.crimeheadname} leads current intake volume with ${Number(
                    topCrime.count || 0
                  ).toLocaleString()} logged FIRs across active districts.`
                : 'Hover over any glowing node in the constellation to inspect cluster density in real time.'}
            </p>
          </div>

          {/* Giant Monospace Hero Stat (mirrors 52.5% callout) */}
          <div className="flex items-baseline gap-4 pt-1">
            <span className="text-4xl sm:text-5xl font-mono font-medium text-white tracking-tight tabular-nums">
              {Number(displayHeadlineMetric || 0).toLocaleString()}
              {displayMetricSuffix}
            </span>
            <span className="text-xs text-zinc-500 leading-snug max-w-[220px]">
              {displayMetricCaption}
            </span>
          </div>
        </div>

        {/* Right: Full-Bleed Interactive Particle & Wireframe Constellation */}
        <div className="lg:col-span-7 relative border-t lg:border-t-0 lg:border-l border-white/[0.06] bg-[#050608]">
          <CrimeConstellationCanvas
            crimeHeads={crimeHeads}
            onHoverNode={handleHoverNode}
          />
        </div>
      </div>

      {/* Bottom 1px Hairline 4-Column Telemetry Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 border-t border-white/[0.08] divide-y md:divide-y-0 md:divide-x divide-white/[0.08]">
        {cardConfig.map((card) => (
          <TelemetryCell key={card.id} {...card} />
        ))}
      </div>
    </motion.section>
  );
};

export default CommandCentreCards;