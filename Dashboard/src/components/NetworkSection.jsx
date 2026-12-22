import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  DollarSign,
  GitBranch,
  CircleDollarSign,
  AlertTriangle,
  ShieldAlert,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Users,
  Search,
  RefreshCw,
  X,
  Pause,
  Play,
  Eye,
  EyeOff,
  Radio,
  MapPin,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowUpDown,
  Phone,
  Signal,
  Sparkles,
  Repeat,
  Layers,
  PlusCircle,
} from 'lucide-react';
import * as d3 from 'd3';
import axios from 'axios';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

const API_BASE = 'http://localhost:8001/api/analytics';

function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// --- Entity Visual Config (Aligned with Neo4j Schema) ---
const ENTITY_CONFIG = {
  Person:        { color: '#60a5fa', label: 'Person',         radius: 11 },
  Gang:          { color: '#f43f5e', label: 'Syndicate',      radius: 15 },
  Account:       { color: '#10b981', label: 'Account',        radius: 10 },
  Case:          { color: '#f59e0b', label: 'Case / FIR',     radius: 12 },
  Arrest:        { color: '#fb923c', label: 'Arrest',         radius: 9 },
  PhoneCall:     { color: '#38bdf8', label: 'Telecom',        radius: 9 },
  District:      { color: '#a78bfa', label: 'District',       radius: 13 },
  PoliceStation: { color: '#94a3b8', label: 'Station',        radius: 11 },
};

const EDGE_COLORS = {
  TRANSFERRED_TO: '#10b981',
  OWNS:           '#34d399',
  MEMBER_OF:      '#f43f5e',
  OPERATES_IN:    '#fb7185',
  ACCUSED_IN:     '#f59e0b',
  VICTIM_IN:      '#fbbf24',
  ARRESTED_IN:    '#fb923c',
  FOR_CASE:       '#fdba74',
  CALLED:         '#38bdf8',
  MADE_CALL:      '#38bdf8',
  RECEIVED_BY:    '#7dd3fc',
  RELATED_TO:     '#a78bfa',
};

const RISK_TIER_BADGE = {
  CRITICAL: 'bg-rose-500/10 text-rose-400 border-rose-500/35',
  HIGH:     'bg-amber-500/10 text-amber-400 border-amber-500/35',
  ELEVATED: 'bg-blue-500/10 text-blue-300 border-blue-500/35',
};

const DEMO_GRAPH = {
  nodes: [
    { id: 'Person:pool_1', rawId: 'pool_1', label: 'Vikram Rao', type: 'Person', properties: { personId: 'pool_1', age: 38, gender: 'Male', phone: '+91-98450-11223' } },
    { id: 'Person:pool_2', rawId: 'pool_2', label: 'Sameer Khan', type: 'Person', properties: { personId: 'pool_2', age: 31, gender: 'Male', phone: '+91-98450-44556' } },
    { id: 'Person:pool_3', rawId: 'pool_3', label: 'Anita Nair', type: 'Person', properties: { personId: 'pool_3', age: 29, gender: 'Female', phone: '+91-98450-77889' } },
    { id: 'Gang:1', rawId: '1', label: 'Deccan Syndicate', type: 'Gang', properties: { gangId: 1, active: true, territory: 'Bengaluru Urban' } },
    { id: 'Account:101', rawId: '101', label: 'ACCT-9921', type: 'Account', properties: { accountId: 101, bank: 'Global Standard', accountType: 'Current', balance: 4500000 } },
    { id: 'Account:102', rawId: '102', label: 'ACCT-4421', type: 'Account', properties: { accountId: 102, bank: 'Apex Financial', accountType: 'Savings', balance: 1250000 } },
    { id: 'Case:501', rawId: '501', label: 'FIR-2025-041', type: 'Case', properties: { caseId: 501, status: 'Under Investigation', gravity: 'Heinous' } },
  ],
  edges: [
    { source: 'Person:pool_1', target: 'Gang:1', type: 'MEMBER_OF', properties: { role: 'Kingpin' } },
    { source: 'Person:pool_2', target: 'Gang:1', type: 'MEMBER_OF', properties: { role: 'Financier' } },
    { source: 'Person:pool_1', target: 'Account:101', type: 'OWNS', properties: {} },
    { source: 'Person:pool_3', target: 'Account:102', type: 'OWNS', properties: {} },
    { source: 'Account:101', target: 'Account:102', type: 'TRANSFERRED_TO', properties: { amount: 1850000 } },
    { source: 'Person:pool_1', target: 'Case:501', type: 'ACCUSED_IN', properties: {} },
    { source: 'Person:pool_2', target: 'Case:501', type: 'ACCUSED_IN', properties: {} },
    { source: 'Person:pool_1', target: 'Person:pool_3', type: 'CALLED', properties: { durationSec: 860 } },
  ],
};

// --- Helpers ---
const formatDuration = (sec) => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${rem}s`;
  return `${rem}s`;
};

const normalizeApiGraph = (payload) => {
  const rawNodes = Array.isArray(payload?.nodes) ? payload.nodes : [];
  const rawEdges = Array.isArray(payload?.edges) ? payload.edges : [];

  const nodes = rawNodes.map((n) => {
    const type = n.nodeType || n.type || 'Person';
    const rawId =
      n.id ??
      n.personId ??
      n.personKey ??
      n.gangId ??
      n.accountId ??
      n.caseId ??
      n.arrestId ??
      n.callId ??
      n.districtId;
    const rawStr = String(rawId);
    const id = rawStr.includes(':') ? rawStr : `${type}:${rawStr}`;
    return {
      id,
      rawId: rawStr.includes(':') ? rawStr.split(':').slice(1).join(':') : rawStr,
      label: n.label || n.name || n.gangName || n.accountNumber || n.crimeNo || id,
      type,
      degree: n.degree,
      properties: n.properties || n,
    };
  });

  const idSet = new Set(nodes.map((n) => n.id));
  const rawToFull = new Map();
  nodes.forEach((n) => {
    if (!rawToFull.has(n.rawId)) rawToFull.set(n.rawId, n.id);
  });

  const edges = rawEdges
    .map((e) => {
      const sRaw = String(e.source);
      const tRaw = String(e.target);
      const source = idSet.has(sRaw) ? sRaw : rawToFull.get(sRaw);
      const target = idSet.has(tRaw) ? tRaw : rawToFull.get(tRaw);
      return {
        source,
        target,
        type: e.type || 'LINKED',
        properties: e.properties || {},
      };
    })
    .filter((e) => e.source && e.target && idSet.has(e.source) && idSet.has(e.target));

  return { nodes, edges };
};

// --- Smooth Counter Hook ---
const useCounter = (end, duration = 900) => {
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

// --- Obsidian Hairline Panel Wrapper ---
const TelemetryPanel = ({ code, title, subtitle, icon: Icon, children, className, headerRight }) => (
  <section className={cn('bg-[#06080c] border border-white/[0.07] flex flex-col', className)}>
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.07] bg-[#080a0f]">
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
          {subtitle && <p className="text-[11px] text-zinc-500 truncate mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {headerRight && <div className="flex items-center gap-2 shrink-0">{headerRight}</div>}
    </div>
    <div className="relative flex-grow">{children}</div>
  </section>
);

// --- 1. Hairline Financial KPI Strip (/financial_crimes + /money_laundering_cycles) ---
const FinancialKpiCell = ({ code, label, value, prefix = '', icon: Icon, accentHex, subtext }) => {
  const animatedValue = useCounter(value);
  return (
    <div className="p-5 sm:p-6 bg-[#06080c] hover:bg-[#090c12] transition-colors">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
          {code}
        </span>
        <Icon size={14} style={{ color: accentHex }} />
      </div>
      <p className="text-xs text-zinc-400 mb-2">{label}</p>
      <div className="text-2xl sm:text-3xl font-mono font-medium text-white tabular-nums tracking-tight">
        {prefix && <span className="text-zinc-500 text-lg mr-1">{prefix}</span>}
        {animatedValue.toLocaleString('en-IN')}
      </div>
      {subtext && <p className="text-[11px] font-mono text-zinc-500 mt-2 truncate">{subtext}</p>}
    </div>
  );
};

const FinancialStrip = ({ refreshKey, cycleCount, onDataSource }) => {
  const [data, setData] = useState({
    total_transactions: 0,
    total_amount: 0,
    avg_amount: 0,
    median_amount: 0,
    high_value_txns: 0,
    total_accounts: 0,
    total_tracked_balance: 0,
  });

  useEffect(() => {
    const controller = new AbortController();
    axios
      .get(`${API_BASE}/financial_crimes`, { signal: controller.signal })
      .then((res) => {
        const row = Array.isArray(res.data) ? res.data[0] : res.data;
        if (row) {
          setData((prev) => ({ ...prev, ...row }));
          onDataSource('live');
        }
      })
      .catch((err) => {
        if (axios.isCancel(err)) return;
        setData({
          total_transactions: 14205,
          total_amount: 84502000,
          avg_amount: 5948,
          median_amount: 4120,
          high_value_txns: 318,
          total_accounts: 612,
          total_tracked_balance: 192400000,
        });
        onDataSource('demo');
      });
    return () => controller.abort();
  }, [refreshKey, onDataSource]);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-white/[0.07] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07]">
      <FinancialKpiCell
        code="fin.transfers"
        label="Tracked Transfers"
        value={data.total_transactions}
        icon={AlertTriangle}
        accentHex="#f43f5e"
        subtext={`${Number(data.high_value_txns || 0).toLocaleString('en-IN')} high-value (≥₹1L)`}
      />
      <FinancialKpiCell
        code="fin.volume"
        label="Aggregate Volume"
        value={data.total_amount}
        prefix="₹"
        icon={CircleDollarSign}
        accentHex="#60a5fa"
        subtext={`${Number(data.total_accounts || 0).toLocaleString('en-IN')} monitored accounts`}
      />
      <FinancialKpiCell
        code="fin.mean"
        label="Mean Transfer Size"
        value={data.avg_amount}
        prefix="₹"
        icon={DollarSign}
        accentHex="#e4e4e7"
        subtext={`median ₹${Number(data.median_amount || 0).toLocaleString('en-IN')}`}
      />
      <FinancialKpiCell
        code="fin.cycles"
        label="Laundering Cycles"
        value={cycleCount}
        icon={ShieldAlert}
        accentHex="#fb7185"
        subtext={`₹${Math.round(Number(data.total_tracked_balance || 0) / 100000).toLocaleString('en-IN')}L tracked balance`}
      />
    </div>
  );
};

// --- 2. Syndicate Volume Cluster (/gang_activity with Territory, Cases & Balance) ---
const GangBubbleChart = ({ refreshKey, onInvestigateInAIP }) => {
  const [data, setData] = useState([]);
  const [activeOnly, setActiveOnly] = useState(false);
  const [activeGang, setActiveGang] = useState(null);
  const svgRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    axios
      .get(`${API_BASE}/gang_activity`, {
        params: { active_only: activeOnly, limit: 25 },
        signal: controller.signal,
      })
      .then((res) => setData(Array.isArray(res.data) ? res.data : []))
      .catch((err) => {
        if (axios.isCancel(err)) return;
        setData([
          { gangname: 'Deccan Syndicate', member_count: 142, involved_cases: 38, heinous_cases: 12, territory_district: 'Bengaluru Urban', total_linked_balance: 18500000, active: true },
          { gangname: 'Hawala Ops', member_count: 112, involved_cases: 29, heinous_cases: 5, territory_district: 'Mumbai Suburban', total_linked_balance: 24200000, active: true },
          { gangname: 'Bhaiya Ring', member_count: 85, involved_cases: 21, heinous_cases: 9, territory_district: 'Thane', total_linked_balance: 6400000, active: true },
          { gangname: 'Local Syndicate', member_count: 54, involved_cases: 14, heinous_cases: 3, territory_district: 'Mysuru', total_linked_balance: 1900000, active: false },
          { gangname: 'Tech Scammers', member_count: 32, involved_cases: 19, heinous_cases: 1, territory_district: 'Bengaluru Urban', total_linked_balance: 9100000, active: true },
        ]);
      });
    return () => controller.abort();
  }, [refreshKey, activeOnly]);

  const totalMembers = useMemo(
    () => data.reduce((sum, d) => sum + (Number(d.member_count) || 0), 0),
    [data]
  );

  useEffect(() => {
    if (!data.length || !svgRef.current) return;
    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 440;
    const height = 290;
    const pack = d3.pack().size([width - 16, height - 16]).padding(8);
    const root = d3.hierarchy({ children: data }).sum((d) => Math.max(1, Number(d.member_count) || 1));
    const nodes = pack(root).leaves();

    const defs = svg.append('defs');
    const palette = ['#f43f5e', '#60a5fa', '#38bdf8', '#818cf8', '#94a3b8', '#64748b'];

    nodes.forEach((_, i) => {
      const col = palette[i % palette.length];
      const grad = defs
        .append('radialGradient')
        .attr('id', `obsidian-gang-${i}`)
        .attr('cx', '35%')
        .attr('cy', '30%')
        .attr('r', '70%');
      grad.append('stop').attr('offset', '0%').attr('stop-color', col).attr('stop-opacity', 0.35);
      grad.append('stop').attr('offset', '100%').attr('stop-color', col).attr('stop-opacity', 0.08);
    });

    const g = svg.append('g').attr('transform', 'translate(8,8)');

    const groups = g
      .selectAll('g')
      .data(nodes)
      .enter()
      .append('g')
      .attr('transform', (d) => `translate(${d.x},${d.y})`)
      .style('cursor', 'pointer')
      .on('mouseenter', function (_, d) {
        setActiveGang(d.data);
        d3.select(this).select('circle').attr('stroke', '#ffffff').attr('stroke-width', 1.5);
      })
      .on('mouseleave', function (_, d) {
        setActiveGang(null);
        const idx = nodes.indexOf(d);
        d3.select(this)
          .select('circle')
          .attr('stroke', palette[idx % palette.length])
          .attr('stroke-width', 1);
      })
      .on('click', (_, d) => {
        if (onInvestigateInAIP) {
          const gData = d.data;
          onInvestigateInAIP(
            `Compile a syndicate briefing for ${gData.gangname} (Territory: ${gData.territory_district || 'Unknown'}, Members: ${gData.member_count}, Linked FIRs: ${gData.involved_cases ?? 0}, Heinous: ${gData.heinous_cases ?? 0}).`
          );
        }
      });

    groups
      .append('circle')
      .attr('r', 0)
      .attr('fill', (_, i) => `url(#obsidian-gang-${i})`)
      .attr('stroke', (_, i) => palette[i % palette.length])
      .attr('stroke-opacity', 0.72)
      .attr('stroke-width', 1)
      .transition()
      .duration(650)
      .ease(d3.easeCubicOut)
      .attr('r', (d) => d.r);

    groups
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', '-0.15em')
      .attr('fill', '#f4f4f5')
      .attr('font-size', (d) => Math.max(9, Math.min(11, d.r / 3.2)))
      .attr('font-weight', '600')
      .style('pointer-events', 'none')
      .text((d) =>
        d.r > 24
          ? d.data.gangname.length > 13
            ? `${d.data.gangname.slice(0, 11)}…`
            : d.data.gangname
          : ''
      );

    groups
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', '1.15em')
      .attr('fill', '#a1a1aa')
      .attr('font-size', (d) => Math.max(8, Math.min(10, d.r / 3.8)))
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('pointer-events', 'none')
      .text((d) => (d.r > 20 ? d.data.member_count : ''));
  }, [data, onInvestigateInAIP]);

  return (
    <TelemetryPanel
      code="net.syndicates"
      title="Syndicate Volume & Territory"
      subtitle="Area scaled by member density · click sphere to brief AIP"
      icon={Users}
      headerRight={
        <button
          type="button"
          onClick={() => setActiveOnly((v) => !v)}
          className={cn(
            'px-2.5 py-1 text-[10px] font-mono border transition-colors cursor-pointer',
            activeOnly
              ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
              : 'bg-[#030406] border-white/[0.1] text-zinc-400 hover:text-white'
          )}
        >
          {activeOnly ? 'ACTIVE ONLY' : 'ALL SYNDICATES'}
        </button>
      }
    >
      <div className="p-5 flex flex-col justify-between h-[370px]">
        <div className="relative flex-1 flex items-center justify-center">
          <svg
            ref={svgRef}
            viewBox="0 0 440 290"
            className="w-full h-full max-h-[265px] overflow-visible"
          />
        </div>

        <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px] font-mono">
          {activeGang ? (
            <>
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                <span className="text-white font-semibold truncate">{activeGang.gangname}</span>
                {(activeGang.territory_district || activeGang.districtname) && (
                  <span className="text-zinc-500 hidden sm:inline-flex items-center gap-1 truncate">
                    <MapPin size={10} />
                    {activeGang.territory_district || activeGang.districtname}
                  </span>
                )}
              </div>
              <span className="text-blue-400 shrink-0 tabular-nums">
                {activeGang.member_count}m · {activeGang.involved_cases ?? 0} FIRs
                {activeGang.heinous_cases > 0 ? ` (${activeGang.heinous_cases}H)` : ''}
              </span>
            </>
          ) : (
            <>
              <span className="text-zinc-500">hover sphere to inspect turf &amp; cases</span>
              <span className="text-zinc-300 tabular-nums">
                {data.length} syndicates · {totalMembers} members
              </span>
            </>
          )}
        </div>
      </div>
    </TelemetryPanel>
  );
};

// --- 3. Tabbed Anti-Money Laundering Deck (/money_laundering_rings + /money_laundering_cycles) ---
const AMLIntelligencePanel = ({ refreshKey, onCyclesLoaded, onInvestigateInAIP }) => {
  const [tab, setTab] = useState('rings'); // 'rings' | 'cycles'
  const [rings, setRings] = useState([]);
  const [cycles, setCycles] = useState([]);
  const [riskFilter, setRiskFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortField, setSortField] = useState('total_sent'); // 'total_sent' | 'balance' | 'turnover_ratio'

  useEffect(() => {
    const controller = new AbortController();

    Promise.allSettled([
      axios.get(`${API_BASE}/money_laundering_rings`, {
        params: { min_balance: 50000, limit: 30 },
        signal: controller.signal,
      }),
      axios.get(`${API_BASE}/money_laundering_cycles`, {
        params: { max_hops: 4, min_amount: 10000, limit: 25 },
        signal: controller.signal,
      }),
    ]).then(([ringsRes, cyclesRes]) => {
      if (controller.signal.aborted) return;

      if (ringsRes.status === 'fulfilled' && Array.isArray(ringsRes.value.data)) {
        setRings(ringsRes.value.data);
      } else {
        setRings([
          { account_number: 'ACCT-7544', bank: 'Apex Financial', balance: 12500000, total_sent: 31200000, out_txns: 14, turnover_ratio: 2.5, owner_name: 'Vikram Rao', risk_tier: 'CRITICAL' },
          { account_number: 'ACCT-4921', bank: 'Global Standard', balance: 4500000, total_sent: 8900000, out_txns: 9, turnover_ratio: 1.98, owner_name: 'Sameer Khan', risk_tier: 'HIGH' },
          { account_number: 'ACCT-1102', bank: 'Metro National', balance: 2100000, total_sent: 2450000, out_txns: 5, turnover_ratio: 1.17, owner_name: 'Anita Nair', risk_tier: 'ELEVATED' },
        ]);
      }

      if (cyclesRes.status === 'fulfilled' && Array.isArray(cyclesRes.value.data)) {
        setCycles(cyclesRes.value.data);
        onCyclesLoaded(cyclesRes.value.data.length);
      } else {
        const fallbackCycles = [
          {
            hop_count: 3,
            cycle_volume: 6450000,
            min_hop_amount: 1850000,
            accounts: [
              { account_number: 'ACCT-7544', bank: 'Apex Financial' },
              { account_number: 'ACCT-4921', bank: 'Global Standard' },
              { account_number: 'ACCT-1102', bank: 'Metro National' },
            ],
          },
        ];
        setCycles(fallbackCycles);
        onCyclesLoaded(fallbackCycles.length);
      }
    });

    return () => controller.abort();
  }, [refreshKey, onCyclesLoaded]);

  const filteredRings = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rings
      .filter((r) => {
        const tier = r.risk_tier || 'ELEVATED';
        if (riskFilter !== 'ALL' && tier !== riskFilter) return false;
        if (q) {
          const hay = `${r.account_number || ''} ${r.bank || ''} ${r.owner_name || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => Number(b[sortField] || 0) - Number(a[sortField] || 0));
  }, [rings, riskFilter, searchTerm, sortField]);

  const cycleSort = () => {
    setSortField((prev) =>
      prev === 'total_sent' ? 'turnover_ratio' : prev === 'turnover_ratio' ? 'balance' : 'total_sent'
    );
  };

  return (
    <TelemetryPanel
      code="fin.aml"
      title="Anti-Money Laundering Telemetry"
      subtitle={
        tab === 'rings'
          ? 'High-velocity accounts ranked by outgoing volume & turnover'
          : 'Detected 2–4 hop closed-loop round-tripping transfer cycles'
      }
      icon={tab === 'rings' ? CircleDollarSign : Repeat}
      headerRight={
        <div className="inline-flex border border-white/[0.1] bg-[#030406] text-[10px] font-mono">
          <button
            type="button"
            onClick={() => setTab('rings')}
            className={cn(
              'px-2.5 py-1 uppercase transition-colors cursor-pointer',
              tab === 'rings' ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
            )}
          >
            Velocity ({rings.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('cycles')}
            className={cn(
              'px-2.5 py-1 uppercase transition-colors cursor-pointer',
              tab === 'cycles' ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
            )}
          >
            Cycles ({cycles.length})
          </button>
        </div>
      }
    >
      <div className="p-5 flex flex-col h-[370px]">
        {tab === 'rings' ? (
          <>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <div className="relative flex-1 min-w-[140px]">
                <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Account, bank, or owner..."
                  className="w-full bg-[#030406] border border-white/[0.08] focus:border-blue-400/60 pl-8 pr-3 py-1.5 text-xs font-mono text-zinc-200 placeholder:text-zinc-600 outline-none"
                />
              </div>

              <div className="inline-flex border border-white/[0.08] bg-[#030406] text-[10px] font-mono">
                {['ALL', 'CRITICAL', 'HIGH'].map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setRiskFilter(lvl)}
                    className={cn(
                      'px-2 py-1.5 cursor-pointer transition-colors',
                      riskFilter === lvl ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                    )}
                  >
                    {lvl}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={cycleSort}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-white/[0.08] bg-[#030406] text-[10px] font-mono text-zinc-300 hover:text-white cursor-pointer"
              >
                <ArrowUpDown size={11} />
                {sortField === 'total_sent' ? 'Sent' : sortField === 'turnover_ratio' ? 'Velocity' : 'Balance'}
              </button>
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[#06080c] z-10">
                  <tr className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-500 border-b border-white/[0.08]">
                    <th className="py-2 pr-2 font-medium">Account / Owner</th>
                    <th className="py-2 px-2 font-medium text-right">Sent (₹)</th>
                    <th className="py-2 px-2 font-medium text-right">Velocity</th>
                    <th className="py-2 pl-2 font-medium text-right">Tier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filteredRings.length > 0 ? (
                    filteredRings.map((ring, idx) => {
                      const tier = ring.risk_tier || 'ELEVATED';
                      return (
                        <tr
                          key={`${ring.account_number}-${idx}`}
                          onClick={() =>
                            onInvestigateInAIP?.(
                              `Trace financial transfers and counterparties for account ${ring.account_number} (${ring.bank || 'Unknown Bank'}, Owner: ${ring.owner_name || 'Unlinked'}, Total Sent: ₹${Number(ring.total_sent || 0).toLocaleString('en-IN')}, Risk: ${tier}).`
                            )
                          }
                          className="hover:bg-white/[0.04] transition-colors cursor-pointer"
                        >
                          <td className="py-2.5 pr-2">
                            <div className="font-mono text-xs text-white">{ring.account_number}</div>
                            <div className="text-[10px] font-mono text-zinc-500 truncate max-w-[180px]">
                              {ring.bank || 'Bank'} {ring.owner_name ? `· ${ring.owner_name}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-xs text-zinc-200">
                            ₹{Number(ring.total_sent || 0).toLocaleString('en-IN')}
                            <div className="text-[10px] text-zinc-500">{ring.out_txns || 0} txns</div>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-xs text-blue-300">
                            {Number(ring.turnover_ratio || 0).toFixed(2)}x
                          </td>
                          <td className="py-2.5 pl-2 text-right">
                            <span
                              className={cn(
                                'inline-block px-2 py-0.5 text-[10px] font-mono font-semibold border',
                                RISK_TIER_BADGE[tier] || RISK_TIER_BADGE.ELEVATED
                              )}
                            >
                              {tier}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-zinc-600 font-mono text-xs">
                        no high-velocity accounts match filter
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-auto space-y-2.5 pr-1">
            {cycles.length > 0 ? (
              cycles.map((cyc, idx) => (
                <div
                  key={idx}
                  className="p-3.5 border border-white/[0.08] bg-[#030406] hover:border-rose-500/40 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2 font-mono text-xs">
                      <span className="px-1.5 py-0.5 text-[10px] bg-rose-500/15 text-rose-400 border border-rose-500/35">
                        {cyc.hop_count}-HOP LOOP
                      </span>
                      <span className="text-white tabular-nums font-semibold">
                        ₹{Number(cyc.cycle_volume || 0).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onInvestigateInAIP?.(
                          `Investigate this ${cyc.hop_count}-hop circular money laundering loop totaling ₹${Number(cyc.cycle_volume || 0).toLocaleString('en-IN')} across accounts: ${(cyc.accounts || []).map((a) => a.account_number).join(' -> ')}.`
                        )
                      }
                      className="text-[10px] font-mono text-blue-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Sparkles size={10} />
                      Brief AIP
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                    {(cyc.accounts || []).map((acc, aIdx) => (
                      <React.Fragment key={`${acc.account_number}-${aIdx}`}>
                        <span className="px-2 py-0.5 bg-white/[0.04] border border-white/[0.08] text-zinc-200">
                          {acc.account_number}
                        </span>
                        <span className="text-rose-400">→</span>
                      </React.Fragment>
                    ))}
                    {cyc.accounts?.[0] && (
                      <span className="px-2 py-0.5 bg-rose-500/10 border border-rose-500/30 text-rose-300">
                        {cyc.accounts[0].account_number}
                      </span>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <div className="h-full flex items-center justify-center text-xs font-mono text-zinc-600">
                no closed-loop laundering cycles detected in Neo4j
              </div>
            )}
          </div>
        )}
      </div>
    </TelemetryPanel>
  );
};

// --- 4. NEW: Gang Network Centrality Hubs (/gang_network_centrality) ---
const NetworkCentralityPanel = ({ refreshKey, onFocusEntity, onInvestigateInAIP }) => {
  const [hubs, setHubs] = useState([]);

  useEffect(() => {
    const controller = new AbortController();
    axios
      .get(`${API_BASE}/gang_network_centrality`, {
        params: { limit: 15 },
        signal: controller.signal,
      })
      .then((res) => setHubs(Array.isArray(res.data) ? res.data : []))
      .catch((err) => {
        if (axios.isCancel(err)) return;
        setHubs([
          { name: 'Vikram Rao', personid: 'pool_1', degree: 24, centrality_score: 100, gang_links: 2, case_links: 6, call_links: 14, account_links: 2, gangs: ['Deccan Syndicate'] },
          { name: 'Sameer Khan', personid: 'pool_2', degree: 18, centrality_score: 75, gang_links: 1, case_links: 4, call_links: 11, account_links: 2, gangs: ['Deccan Syndicate'] },
        ]);
      });
    return () => controller.abort();
  }, [refreshKey]);

  return (
    <TelemetryPanel
      code="net.centrality"
      title="Key Network Brokers & Hubs"
      subtitle="Neo4j degree centrality across gangs, FIRs, calls & accounts"
      icon={Layers}
      headerRight={
        <span className="text-[10px] font-mono text-zinc-500 tabular-nums">
          TOP {hubs.length} PERSONS
        </span>
      }
    >
      <div className="p-4 space-y-2 max-h-[340px] overflow-y-auto">
        {hubs.map((h, idx) => (
          <div
            key={`${h.personid || h.name}-${idx}`}
            className="p-3 border border-white/[0.06] bg-[#030406] hover:border-white/[0.16] transition-colors"
          >
            <div className="flex items-center justify-between gap-3 mb-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-mono text-zinc-500">#{idx + 1}</span>
                  <span className="text-xs sm:text-sm font-semibold text-white truncate">
                    {h.name || `Person ${h.personid}`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] font-mono text-zinc-500">
                  <span>G:{h.gang_links ?? 0}</span>
                  <span>FIR:{h.case_links ?? 0}</span>
                  <span>CDR:{h.call_links ?? 0}</span>
                  <span>ACC:{h.account_links ?? 0}</span>
                  {Array.isArray(h.gangs) && h.gangs.length > 0 && (
                    <span className="text-rose-400 truncate max-w-[140px]">
                      · {h.gangs[0]}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {h.personid && (
                  <button
                    type="button"
                    onClick={() => onFocusEntity(String(h.personid))}
                    title="Expand live neighborhood in Topology Explorer"
                    className="px-2 py-1 border border-white/[0.1] hover:border-blue-400/60 text-[10px] font-mono text-blue-300 hover:text-white cursor-pointer"
                  >
                    Expand
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    onInvestigateInAIP?.(
                      `Analyze high-centrality network broker ${h.name} (Person ID: ${h.personid}, Degree: ${h.degree}, Linked Gangs: ${(h.gangs || []).join(', ') || 'None'}).`
                    )
                  }
                  className="p-1.5 border border-white/[0.1] hover:border-white/[0.25] text-zinc-400 hover:text-white cursor-pointer"
                  title="Investigate in AIP"
                >
                  <Sparkles size={11} />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex-1 h-[3px] bg-white/[0.06]">
                <div
                  className="h-full bg-blue-400"
                  style={{ width: `${Math.min(100, Math.max(4, Number(h.centrality_score) || 0))}%` }}
                />
              </div>
              <span className="text-[10px] font-mono text-zinc-300 tabular-nums w-12 text-right">
                deg {h.degree}
              </span>
            </div>
          </div>
        ))}

        {hubs.length === 0 && (
          <div className="py-12 text-center text-xs font-mono text-zinc-600">
            no centrality records returned from Neo4j
          </div>
        )}
      </div>
    </TelemetryPanel>
  );
};

// --- 5. NEW: CDR / Phone-Tower Communication Intelligence (/cdr_intelligence) ---
const CDRIntelligencePanel = ({ refreshKey, onInvestigateInAIP }) => {
  const [records, setRecords] = useState([]);
  const [sortBy, setSortBy] = useState('total_calls');

  useEffect(() => {
    const controller = new AbortController();
    axios
      .get(`${API_BASE}/cdr_intelligence`, {
        params: { limit: 15, sort_by: sortBy },
        signal: controller.signal,
      })
      .then((res) => setRecords(Array.isArray(res.data) ? res.data : []))
      .catch((err) => {
        if (axios.isCancel(err)) return;
        setRecords([
          { personpoolid: 1, person_name: 'Vikram Rao', phone: '+91-98450-11223', home_district: 'Bengaluru Urban', total_calls: 128, outgoing_calls: 74, incoming_calls: 54, unique_contacts: 19, total_duration_sec: 14820, towers_hit: 5, tower_districts: ['Bengaluru Urban', 'Mysuru', 'Mandya'], gang_affiliations: ['Deccan Syndicate'] },
        ]);
      });
    return () => controller.abort();
  }, [refreshKey, sortBy]);

  return (
    <TelemetryPanel
      code="tel.cdr"
      title="CDR & Tower Mobility Intelligence"
      subtitle="PostgreSQL ext_phonecall hubs, contact reach & tower footprint"
      icon={Phone}
      headerRight={
        <div className="inline-flex border border-white/[0.1] bg-[#030406] text-[10px] font-mono">
          {[
            { id: 'total_calls', label: 'Calls' },
            { id: 'unique_contacts', label: 'Reach' },
            { id: 'towers_hit', label: 'Towers' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSortBy(opt.id)}
              className={cn(
                'px-2 py-1 cursor-pointer transition-colors',
                sortBy === opt.id ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      }
    >
      <div className="p-4 max-h-[340px] overflow-auto">
        <table className="w-full text-left border-collapse">
          <thead className="sticky top-0 bg-[#06080c] z-10">
            <tr className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-500 border-b border-white/[0.08]">
              <th className="py-2 pr-2 font-medium">Subscriber</th>
              <th className="py-2 px-2 font-medium text-right">Calls</th>
              <th className="py-2 px-2 font-medium text-right">Duration</th>
              <th className="py-2 pl-2 font-medium text-right">Towers</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {records.length > 0 ? (
              records.map((r) => (
                <tr
                  key={r.personpoolid}
                  onClick={() =>
                    onInvestigateInAIP?.(
                      `Analyze Call Detail Records (CDR) for ${r.person_name || `Pool #${r.personpoolid}`} (${r.phone || 'No phone'}, ${r.total_calls} calls across ${r.unique_contacts} contacts, tower districts: ${(r.tower_districts || []).join(', ') || 'Unknown'}).`
                    )
                  }
                  className="hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <td className="py-2.5 pr-2">
                    <div className="text-xs font-medium text-white truncate max-w-[165px]">
                      {r.person_name || `Pool #${r.personpoolid}`}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500 truncate max-w-[165px]">
                      {r.phone || r.home_district || '—'}
                      {r.gang_affiliations?.length > 0 ? ` · ${r.gang_affiliations[0]}` : ''}
                    </div>
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums text-xs text-white">
                    {r.total_calls}
                    <div className="text-[10px] text-zinc-500">{r.unique_contacts} peers</div>
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums text-xs text-zinc-300">
                    {formatDuration(r.total_duration_sec)}
                  </td>
                  <td className="py-2.5 pl-2 text-right">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono border border-sky-500/30 bg-sky-500/10 text-sky-300 tabular-nums">
                      <Signal size={9} />
                      {r.towers_hit}
                    </span>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={4} className="py-10 text-center text-zinc-600 font-mono text-xs">
                  no CDR telecom logs available
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </TelemetryPanel>
  );
};

// --- 6. Palantir Gotham Interactive Topology Explorer (/neo4j-network + /entity_neighborhood) ---
const ForceGraph = ({ refreshKey, externalExpandId, onConsumeExternalExpand, onInvestigateInAIP }) => {
  const [rawGraph, setRawGraph] = useState({ nodes: [], edges: [] });
  const [activeTypes, setActiveTypes] = useState(() => new Set(Object.keys(ENTITY_CONFIG)));
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [hopDepth, setHopDepth] = useState(1);
  const [showEdgeLabels, setShowEdgeLabels] = useState(true);
  const [isPaused, setIsPaused] = useState(false);
  const [expanding, setExpanding] = useState(false);

  const svgRef = useRef(null);
  const zoomRef = useRef(null);
  const simRef = useRef(null);
  const sectionRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    axios
      .get(`${API_BASE}/neo4j-network`, {
        params: { limit: 100, max_edges: 350 },
        signal: controller.signal,
      })
      .then((res) => {
        if (res.data?.nodes?.length > 0) {
          setRawGraph(normalizeApiGraph(res.data));
        } else {
          setRawGraph(DEMO_GRAPH);
        }
      })
      .catch((err) => {
        if (!axios.isCancel(err)) setRawGraph(DEMO_GRAPH);
      });
    return () => controller.abort();
  }, [refreshKey]);

  // Live 1- or 2-hop Neo4j Ego-Neighborhood Expansion
  const expandNeighborhood = useCallback(
    async (rawEntityId, hops = hopDepth) => {
      if (!rawEntityId || expanding) return;
      setExpanding(true);
      try {
        const res = await axios.get(
          `${API_BASE}/entity_neighborhood/${encodeURIComponent(rawEntityId)}`,
          { params: { hops, limit: 100 } }
        );
        const expanded = normalizeApiGraph(res.data);

        setRawGraph((prev) => {
          const nodeMap = new Map(prev.nodes.map((n) => [n.id, n]));
          expanded.nodes.forEach((n) => {
            if (!nodeMap.has(n.id)) nodeMap.set(n.id, n);
          });

          const edgeKeySet = new Set(
            prev.edges.map((e) => `${e.source}|${e.target}|${e.type}`)
          );
          const mergedEdges = [...prev.edges];
          expanded.edges.forEach((e) => {
            const k = `${e.source}|${e.target}|${e.type}`;
            if (!edgeKeySet.has(k) && nodeMap.has(e.source) && nodeMap.has(e.target)) {
              edgeKeySet.add(k);
              mergedEdges.push(e);
            }
          });

          return { nodes: Array.from(nodeMap.values()), edges: mergedEdges };
        });

        const centerMatch = expanded.nodes.find((n) => n.rawId === String(rawEntityId));
        if (centerMatch) setSelectedNodeId(centerMatch.id);
      } catch {
        // Silent fallback if entity is not present in Neo4j
      } finally {
        setExpanding(false);
      }
    },
    [hopDepth, expanding]
  );

  // Triggered when clicking "Expand" in the Network Centrality panel
  useEffect(() => {
    if (externalExpandId) {
      const targetId = externalExpandId;
      onConsumeExternalExpand();
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      expandNeighborhood(targetId, hopDepth);
    }
  }, [externalExpandId, onConsumeExternalExpand, expandNeighborhood, hopDepth]);

  const typeCounts = useMemo(() => {
    const counts = {};
    rawGraph.nodes.forEach((n) => {
      counts[n.type] = (counts[n.type] || 0) + 1;
    });
    return counts;
  }, [rawGraph.nodes]);

  const presentTypes = useMemo(
    () => Object.keys(ENTITY_CONFIG).filter((t) => typeCounts[t] > 0),
    [typeCounts]
  );

  const filteredGraph = useMemo(() => {
    const nodes = rawGraph.nodes
      .filter((n) => activeTypes.has(n.type))
      .map((n) => ({ ...n }));
    const visibleIds = new Set(nodes.map((n) => n.id));
    const edges = rawGraph.edges
      .filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target))
      .map((e) => ({ ...e }));
    return { nodes, edges };
  }, [rawGraph, activeTypes]);

  const selectedNode = useMemo(
    () => rawGraph.nodes.find((n) => n.id === selectedNodeId) || null,
    [rawGraph.nodes, selectedNodeId]
  );

  const selectedConnections = useMemo(() => {
    if (!selectedNode) return [];
    const nodeMap = new Map(rawGraph.nodes.map((n) => [n.id, n]));
    return rawGraph.edges
      .filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
      .map((e) => {
        const isOutgoing = e.source === selectedNode.id;
        const other = nodeMap.get(isOutgoing ? e.target : e.source);
        return {
          direction: isOutgoing ? 'OUT' : 'IN',
          type: e.type,
          otherLabel: other?.label || 'Unknown',
          otherType: other?.type || 'Entity',
          otherId: other?.id,
        };
      });
  }, [selectedNode, rawGraph]);

  const toggleType = (type) => {
    setActiveTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  const getNeighborhood = useCallback((startId, adjMap, depth) => {
    const visited = new Set([startId]);
    let frontier = new Set([startId]);
    for (let step = 0; step < depth; step++) {
      const nextFrontier = new Set();
      frontier.forEach((id) => {
        const nbrs = adjMap.get(id);
        if (nbrs) {
          nbrs.forEach((n) => {
            if (!visited.has(n)) {
              visited.add(n);
              nextFrontier.add(n);
            }
          });
        }
      });
      frontier = nextFrontier;
    }
    return visited;
  }, []);

  useEffect(() => {
    if (!filteredGraph.nodes.length || !svgRef.current) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = svgRef.current.clientWidth || 960;
    const height = 560;

    const defs = svg.append('defs');
    defs
      .append('marker')
      .attr('id', 'gotham-arrow')
      .attr('viewBox', '0 -4 8 8')
      .attr('refX', 20)
      .attr('refY', 0)
      .attr('markerWidth', 5)
      .attr('markerHeight', 5)
      .attr('orient', 'auto')
      .append('path')
      .attr('fill', '#64748b')
      .attr('d', 'M0,-4L8,0L0,4');

    const container = svg.append('g');
    const zoom = d3
      .zoom()
      .scaleExtent([0.25, 4])
      .on('zoom', (event) => container.attr('transform', event.transform));

    zoomRef.current = zoom;
    svg.call(zoom);

    const adjMap = new Map();
    filteredGraph.edges.forEach((e) => {
      if (!adjMap.has(e.source)) adjMap.set(e.source, new Set());
      if (!adjMap.has(e.target)) adjMap.set(e.target, new Set());
      adjMap.get(e.source).add(e.target);
      adjMap.get(e.target).add(e.source);
    });

    const simulation = d3
      .forceSimulation(filteredGraph.nodes)
      .force('link', d3.forceLink(filteredGraph.edges).id((d) => d.id).distance(120))
      .force('charge', d3.forceManyBody().strength(-380))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force(
        'collide',
        d3.forceCollide().radius((d) => (ENTITY_CONFIG[d.type]?.radius || 11) + 20)
      );

    simRef.current = simulation;

    const linkGroup = container
      .append('g')
      .selectAll('g')
      .data(filteredGraph.edges)
      .enter()
      .append('g');

    const linkLine = linkGroup
      .append('line')
      .attr('stroke', (d) => EDGE_COLORS[d.type] || '#3f3f46')
      .attr('stroke-opacity', 0.45)
      .attr('stroke-width', 1.25)
      .attr('marker-end', 'url(#gotham-arrow)');

    const linkText = linkGroup
      .append('text')
      .text((d) => (showEdgeLabels ? d.type : ''))
      .attr('fill', '#71717a')
      .attr('font-size', '8px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .attr('text-anchor', 'middle')
      .style('pointer-events', 'none');

    const nodeGroup = container
      .append('g')
      .selectAll('g')
      .data(filteredGraph.nodes)
      .enter()
      .append('g')
      .style('cursor', 'pointer')
      .call(
        d3
          .drag()
          .on('start', (event, d) => {
            if (!event.active) simulation.alphaTarget(0.25).restart();
            d.fx = d.x;
            d.fy = d.y;
          })
          .on('drag', (event, d) => {
            d.fx = event.x;
            d.fy = event.y;
          })
          .on('end', (event, d) => {
            if (!event.active) simulation.alphaTarget(0);
            if (!d.pinned) {
              d.fx = null;
              d.fy = null;
            }
          })
      )
      .on('click', (event, d) => {
        event.stopPropagation();
        setSelectedNodeId(d.id);
      })
      .on('dblclick', (event, d) => {
        event.stopPropagation();
        d.pinned = !d.pinned;
        d.fx = d.pinned ? d.x : null;
        d.fy = d.pinned ? d.y : null;
        d3.select(event.currentTarget)
          .select('.pin-ring')
          .attr('opacity', d.pinned ? 1 : 0);
      });

    nodeGroup
      .append('circle')
      .attr('r', (d) => (ENTITY_CONFIG[d.type]?.radius || 11) + 6)
      .attr('fill', (d) => ENTITY_CONFIG[d.type]?.color || '#60a5fa')
      .attr('fill-opacity', 0.12);

    nodeGroup
      .append('circle')
      .attr('class', 'pin-ring')
      .attr('r', (d) => (ENTITY_CONFIG[d.type]?.radius || 11) + 4)
      .attr('fill', 'none')
      .attr('stroke', '#ffffff')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '2 2')
      .attr('opacity', 0);

    nodeGroup
      .append('circle')
      .attr('class', 'node-core')
      .attr('r', (d) => ENTITY_CONFIG[d.type]?.radius || 11)
      .attr('fill', '#030406')
      .attr('stroke', (d) => ENTITY_CONFIG[d.type]?.color || '#60a5fa')
      .attr('stroke-width', 2);

    nodeGroup
      .append('circle')
      .attr('r', 3)
      .attr('fill', (d) => ENTITY_CONFIG[d.type]?.color || '#60a5fa');

    nodeGroup
      .append('text')
      .text((d) => (d.label.length > 20 ? `${d.label.slice(0, 18)}…` : d.label))
      .attr('y', (d) => (ENTITY_CONFIG[d.type]?.radius || 11) + 15)
      .attr('text-anchor', 'middle')
      .attr('fill', '#d4d4d8')
      .attr('font-size', '10px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('pointer-events', 'none');

    const applyFocus = (focusId) => {
      const q = searchQuery.trim().toLowerCase();
      if (focusId) {
        const visible = getNeighborhood(focusId, adjMap, hopDepth);
        nodeGroup.style('opacity', (n) => (visible.has(n.id) ? 1 : 0.14));
        nodeGroup
          .select('.node-core')
          .attr('stroke-width', (n) => (n.id === focusId ? 3 : 2))
          .attr('fill', (n) =>
            n.id === focusId ? ENTITY_CONFIG[n.type]?.color || '#60a5fa' : '#030406'
          );
        linkGroup.style('opacity', (e) =>
          visible.has(e.source.id) && visible.has(e.target.id) ? 0.95 : 0.06
        );
      } else if (q) {
        nodeGroup.style('opacity', (n) => (n.label.toLowerCase().includes(q) ? 1 : 0.16));
        linkGroup.style('opacity', 0.1);
      } else {
        nodeGroup.style('opacity', 1);
        nodeGroup.select('.node-core').attr('stroke-width', 2).attr('fill', '#030406');
        linkGroup.style('opacity', 1);
      }
    };

    nodeGroup
      .on('mouseenter', (_, d) => applyFocus(d.id))
      .on('mouseleave', () => applyFocus(selectedNodeId));

    svg.on('click', () => {
      setSelectedNodeId(null);
      applyFocus(null);
    });

    applyFocus(selectedNodeId);

    simulation.on('tick', () => {
      linkLine
        .attr('x1', (d) => d.source.x)
        .attr('y1', (d) => d.source.y)
        .attr('x2', (d) => d.target.x)
        .attr('y2', (d) => d.target.y);

      linkText
        .attr('x', (d) => (d.source.x + d.target.x) / 2)
        .attr('y', (d) => (d.source.y + d.target.y) / 2 - 4);

      nodeGroup.attr('transform', (d) => `translate(${d.x},${d.y})`);
    });

    return () => simulation.stop();
  }, [filteredGraph, showEdgeLabels, searchQuery, selectedNodeId, hopDepth, getNeighborhood]);

  const handleZoom = (factor) => {
    if (!svgRef.current || !zoomRef.current) return;
    d3.select(svgRef.current).transition().duration(240).call(zoomRef.current.scaleBy, factor);
  };

  const handleResetZoom = () => {
    if (!svgRef.current || !zoomRef.current) return;
    d3.select(svgRef.current).transition().duration(280).call(zoomRef.current.transform, d3.zoomIdentity);
  };

  const handleTogglePhysics = () => {
    if (!simRef.current) return;
    if (isPaused) simRef.current.alphaTarget(0.1).restart();
    else simRef.current.stop();
    setIsPaused((p) => !p);
  };

  return (
    <div ref={sectionRef}>
      <TelemetryPanel
        code="graph.topology"
        title="Criminal Intelligence Topology Explorer"
        subtitle={`${filteredGraph.nodes.length} entities · ${filteredGraph.edges.length} links · click to inspect & expand live Neo4j hops`}
        icon={GitBranch}
        headerRight={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search node..."
                className="bg-[#030406] border border-white/[0.1] pl-7 pr-2.5 py-1 text-xs font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-blue-400 w-40 sm:w-48"
              />
            </div>

            <div className="inline-flex border border-white/[0.1] bg-[#030406] text-[10px] font-mono">
              {[1, 2].map((depth) => (
                <button
                  key={depth}
                  type="button"
                  onClick={() => setHopDepth(depth)}
                  className={cn(
                    'px-2 py-1 transition-colors cursor-pointer',
                    hopDepth === depth ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
                  )}
                  title={`Focus & expand ${depth}-hop neighborhood`}
                >
                  {depth}-Hop
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowEdgeLabels((v) => !v)}
              title="Toggle Relationship Labels"
              className="p-1.5 border border-white/[0.1] bg-[#030406] text-zinc-400 hover:text-white cursor-pointer"
            >
              {showEdgeLabels ? <Eye size={13} /> : <EyeOff size={13} />}
            </button>

            <button
              type="button"
              onClick={handleTogglePhysics}
              title={isPaused ? 'Resume Simulation' : 'Freeze Simulation'}
              className="p-1.5 border border-white/[0.1] bg-[#030406] text-zinc-400 hover:text-white cursor-pointer"
            >
              {isPaused ? <Play size={13} /> : <Pause size={13} />}
            </button>

            <div className="inline-flex border border-white/[0.1] bg-[#030406] divide-x divide-white/[0.1]">
              <button type="button" onClick={() => handleZoom(1.25)} className="p-1.5 text-zinc-400 hover:text-white cursor-pointer" title="Zoom In">
                <ZoomIn size={13} />
              </button>
              <button type="button" onClick={() => handleZoom(0.8)} className="p-1.5 text-zinc-400 hover:text-white cursor-pointer" title="Zoom Out">
                <ZoomOut size={13} />
              </button>
              <button type="button" onClick={handleResetZoom} className="p-1.5 text-zinc-400 hover:text-white cursor-pointer" title="Reset View">
                <Maximize2 size={13} />
              </button>
            </div>
          </div>
        }
      >
        {/* Entity Filter Strip */}
        <div className="flex flex-wrap items-center gap-1.5 px-5 py-2.5 border-b border-white/[0.06] bg-[#06080c]">
          {presentTypes.map((type) => {
            const cfg = ENTITY_CONFIG[type];
            const active = activeTypes.has(type);
            return (
              <button
                key={type}
                type="button"
                onClick={() => toggleType(type)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono border transition-all cursor-pointer',
                  active
                    ? 'bg-white/[0.05] border-white/[0.14] text-zinc-200'
                    : 'bg-transparent border-white/[0.05] text-zinc-600 line-through'
                )}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: cfg.color, opacity: active ? 1 : 0.3 }} />
                <span>{cfg.label}</span>
                <span className="text-zinc-500 text-[10px]">{typeCounts[type]}</span>
              </button>
            );
          })}
        </div>

        {/* Tactical Canvas + Gotham Slide-Over Dossier */}
        <div
          className="relative w-full h-[560px] overflow-hidden bg-[#030406]"
          style={{
            backgroundImage: 'radial-gradient(rgba(255,255,255,0.055) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        >
          <svg ref={svgRef} width="100%" height="100%" className="cursor-grab active:cursor-grabbing" />

          <AnimatePresence>
            {selectedNode && (
              <motion.aside
                initial={{ x: 320, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: 320, opacity: 0 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="absolute top-0 right-0 bottom-0 w-80 bg-[#07090d]/95 backdrop-blur-2xl border-l border-white/[0.1] p-5 flex flex-col overflow-hidden z-20"
              >
                <div className="flex items-start justify-between gap-2 pb-4 border-b border-white/[0.08]">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: ENTITY_CONFIG[selectedNode.type]?.color || '#60a5fa' }}
                      />
                      <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-400">
                        {selectedNode.type}
                      </span>
                    </div>
                    <h4 className="text-base font-semibold text-white truncate">{selectedNode.label}</h4>
                    <p className="text-[11px] font-mono text-zinc-500 truncate">{selectedNode.id}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(null)}
                    className="p-1 text-zinc-500 hover:text-white cursor-pointer"
                  >
                    <X size={15} />
                  </button>
                </div>

                {/* Live Action Controls */}
                <div className="grid grid-cols-2 gap-2 py-3 border-b border-white/[0.07]">
                  <button
                    type="button"
                    disabled={expanding}
                    onClick={() => expandNeighborhood(selectedNode.rawId, hopDepth)}
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 border border-blue-400/40 bg-blue-500/10 hover:bg-blue-500/20 text-[11px] font-mono text-blue-300 cursor-pointer disabled:opacity-50"
                  >
                    <PlusCircle size={12} className={expanding ? 'animate-spin' : ''} />
                    <span>{expanding ? 'Loading…' : `Expand ${hopDepth}H`}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onInvestigateInAIP?.(
                        `Analyze Neo4j entity ${selectedNode.label} (${selectedNode.id}, Type: ${selectedNode.type}) and its ${selectedConnections.length} direct graph connections.`
                      )
                    }
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-full bg-white text-black hover:bg-zinc-200 text-[11px] font-semibold cursor-pointer"
                  >
                    <Sparkles size={11} />
                    <span>Ask AIP</span>
                  </button>
                </div>

                <div className="mt-4 space-y-5 overflow-y-auto pr-1 flex-grow">
                  <div>
                    <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 mb-2">
                      dossier.attributes
                    </p>
                    <div className="divide-y divide-white/[0.05] border border-white/[0.07] bg-[#030406]">
                      {Object.entries(selectedNode.properties || {})
                        .filter(
                          ([k, v]) =>
                            v !== null &&
                            v !== undefined &&
                            !['id', 'label', 'type', 'nodeType'].includes(k)
                        )
                        .slice(0, 8)
                        .map(([k, v]) => (
                          <div key={k} className="flex justify-between gap-3 px-3 py-2 text-xs">
                            <span className="text-zinc-500 font-mono">{k}</span>
                            <span className="text-zinc-200 font-mono text-right truncate max-w-[140px]">
                              {String(v)}
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                        pivot.links ({selectedConnections.length})
                      </p>
                      <span className="text-[10px] font-mono text-zinc-600">click to pivot</span>
                    </div>
                    <div className="space-y-1.5">
                      {selectedConnections.map((conn, idx) => (
                        <button
                          type="button"
                          key={idx}
                          onClick={() => conn.otherId && setSelectedNodeId(conn.otherId)}
                          className="w-full text-left bg-[#030406] hover:bg-white/[0.05] border border-white/[0.07] hover:border-blue-400/50 px-3 py-2 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-[10px] font-mono text-zinc-500">
                            <span className="inline-flex items-center gap-1">
                              {conn.direction === 'OUT' ? (
                                <ArrowUpRight size={11} className="text-blue-400" />
                              ) : (
                                <ArrowDownLeft size={11} className="text-rose-400" />
                              )}
                              {conn.type}
                            </span>
                            <span>{conn.otherType}</span>
                          </div>
                          <div className="text-xs text-white font-medium mt-0.5 truncate">
                            {conn.otherLabel}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </motion.aside>
            )}
          </AnimatePresence>
        </div>
      </TelemetryPanel>
    </div>
  );
};

// --- Main Export ---
const NetworkSection = ({ onInvestigateInAIP }) => {
  const [refreshKey, setRefreshKey] = useState(0);
  const [dataSource, setDataSource] = useState('live');
  const [cycleCount, setCycleCount] = useState(0);
  const [externalExpandId, setExternalExpandId] = useState(null);

  const handleDataSource = useCallback((src) => setDataSource(src), []);
  const handleCyclesLoaded = useCallback((n) => setCycleCount(n), []);
  const handleFocusEntity = useCallback((id) => setExternalExpandId(id), []);
  const handleConsumeExpand = useCallback(() => setExternalExpandId(null), []);

  return (
    <div className="space-y-6 w-full">
      {/* Section Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-white/[0.07]">
        <div>
          <p className="text-[11px] font-mono text-blue-400 uppercase tracking-[0.18em] mb-1">
            module.03 · link_analysis
          </p>
          <h2 className="text-2xl font-semibold text-white tracking-tight">
            Financial, Telecom &amp; Syndicate Network Intelligence
          </h2>
          <p className="text-xs text-zinc-500 mt-1">
            Live Neo4j graph traversal fused with PostgreSQL AML, syndicate turf, and CDR tower telemetry
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono border',
              dataSource === 'live'
                ? 'border-emerald-500/30 text-emerald-400 bg-emerald-500/[0.06]'
                : 'border-amber-500/30 text-amber-300 bg-amber-500/[0.06]'
            )}
          >
            <Radio size={11} className={dataSource === 'live' ? 'animate-pulse' : ''} />
            {dataSource === 'live' ? 'neo4j.live' : 'neo4j.demo'}
          </span>

          <button
            type="button"
            onClick={() => setRefreshKey((k) => k + 1)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            <RefreshCw size={12} />
            Sync Graph
          </button>
        </div>
      </div>

      {/* 4-Column Financial Telemetry Strip */}
      <FinancialStrip
        refreshKey={refreshKey}
        cycleCount={cycleCount}
        onDataSource={handleDataSource}
      />

      {/* Row 1: Syndicate Volume + Tabbed AML Velocity / Circular Cycles */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <GangBubbleChart refreshKey={refreshKey} onInvestigateInAIP={onInvestigateInAIP} />
        <AMLIntelligencePanel
          refreshKey={refreshKey}
          onCyclesLoaded={handleCyclesLoaded}
          onInvestigateInAIP={onInvestigateInAIP}
        />
      </div>

      {/* Row 2: Network Centrality Hubs + CDR Telecom Intelligence */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <NetworkCentralityPanel
          refreshKey={refreshKey}
          onFocusEntity={handleFocusEntity}
          onInvestigateInAIP={onInvestigateInAIP}
        />
        <CDRIntelligencePanel
          refreshKey={refreshKey}
          onInvestigateInAIP={onInvestigateInAIP}
        />
      </div>

      {/* Row 3: Full-Width Gotham Topology Explorer with Live Ego-Expansion */}
      <ForceGraph
        refreshKey={refreshKey}
        externalExpandId={externalExpandId}
        onConsumeExternalExpand={handleConsumeExpand}
        onInvestigateInAIP={onInvestigateInAIP}
      />
    </div>
  );
};

export default NetworkSection;
