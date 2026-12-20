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
  Crosshair,
  ArrowUpDown,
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
  MADE_CALL:      '#38bdf8',
  RECEIVED_BY:    '#7dd3fc',
  RELATED_TO:     '#a78bfa',
};

const DEMO_GRAPH = {
  nodes: [
    { id: 'Person:pool_1', label: 'Vikram Rao', type: 'Person', properties: { personKey: 'pool_1', age: 38, gender: 'Male', phone: '+91-98450-11223' } },
    { id: 'Person:pool_2', label: 'Sameer Khan', type: 'Person', properties: { personKey: 'pool_2', age: 31, gender: 'Male', phone: '+91-98450-44556' } },
    { id: 'Person:pool_3', label: 'Anita Nair', type: 'Person', properties: { personKey: 'pool_3', age: 29, gender: 'Female', phone: '+91-98450-77889' } },
    { id: 'Gang:1', label: 'Deccan Syndicate', type: 'Gang', properties: { gangId: 1, active: true, territory: 'Bengaluru Urban' } },
    { id: 'Account:101', label: 'ACCT-9921', type: 'Account', properties: { bank: 'Global Standard', accountType: 'Current', balance: 4500000 } },
    { id: 'Account:102', label: 'ACCT-4421', type: 'Account', properties: { bank: 'Apex Financial', accountType: 'Savings', balance: 1250000 } },
    { id: 'Case:501', label: 'FIR-2025-041', type: 'Case', properties: { status: 'Under Investigation', gravity: 'Heinous', category: 'Financial Fraud' } },
    { id: 'Arrest:88', label: 'Arrest #88', type: 'Arrest', properties: { date: '2025-08-14', isAccused: true } },
    { id: 'PhoneCall:901', label: 'Call 14m 20s', type: 'PhoneCall', properties: { durationSec: 860, datetime: '2025-08-10T22:14:00' } },
    { id: 'District:12', label: 'Bengaluru Urban', type: 'District', properties: { districtId: 12, active: true } },
  ],
  edges: [
    { source: 'Person:pool_1', target: 'Gang:1', type: 'MEMBER_OF', properties: { role: 'Kingpin' } },
    { source: 'Person:pool_2', target: 'Gang:1', type: 'MEMBER_OF', properties: { role: 'Financier' } },
    { source: 'Gang:1', target: 'District:12', type: 'OPERATES_IN' },
    { source: 'Person:pool_1', target: 'Account:101', type: 'OWNS' },
    { source: 'Person:pool_3', target: 'Account:102', type: 'OWNS' },
    { source: 'Account:101', target: 'Account:102', type: 'TRANSFERRED_TO', properties: { amount: 1850000, remarks: 'Shell invoice' } },
    { source: 'Person:pool_1', target: 'Case:501', type: 'ACCUSED_IN' },
    { source: 'Person:pool_2', target: 'Case:501', type: 'ACCUSED_IN' },
    { source: 'Person:pool_2', target: 'Arrest:88', type: 'ARRESTED_IN' },
    { source: 'Arrest:88', target: 'Case:501', type: 'FOR_CASE' },
    { source: 'Person:pool_1', target: 'PhoneCall:901', type: 'MADE_CALL' },
    { source: 'PhoneCall:901', target: 'Person:pool_3', type: 'RECEIVED_BY' },
    { source: 'PhoneCall:901', target: 'District:12', type: 'ROUTED_VIA_TOWER_IN' },
  ],
};

// --- Smooth Counter Hook ---
const useCounter = (end, duration = 1100) => {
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
  <section className={cn('bg-[#07080a] border border-white/[0.08] flex flex-col', className)}>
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
          {subtitle && <p className="text-[11px] text-zinc-500 truncate mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {headerRight && <div className="flex items-center gap-2 shrink-0">{headerRight}</div>}
    </div>
    <div className="relative flex-grow">{children}</div>
  </section>
);

// --- 1. Hairline Financial KPI Strip ---
const FinancialKpiCell = ({ code, label, value, prefix = '', icon: Icon, accentHex, subtext }) => {
  const animatedValue = useCounter(value);
  return (
    <div className="p-5 sm:p-6 bg-[#07080a] hover:bg-[#0b0d12] transition-colors">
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
      {subtext && <p className="text-[11px] font-mono text-zinc-600 mt-2">{subtext}</p>}
    </div>
  );
};

const FinancialStrip = ({ refreshKey, onDataSource }) => {
  const [data, setData] = useState({
    total_transactions: 0,
    total_amount: 0,
    avg_amount: 0,
    active_rings: 0,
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
          active_rings: 4,
        });
        onDataSource('demo');
      });
    return () => controller.abort();
  }, [refreshKey, onDataSource]);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-white/[0.08] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08]">
      <FinancialKpiCell
        code="fin.edges"
        label="Tracked Transfers"
        value={data.total_transactions}
        icon={AlertTriangle}
        accentHex="#f43f5e"
        subtext="TRANSFERRED_TO links"
      />
      <FinancialKpiCell
        code="fin.volume"
        label="Aggregate Volume"
        value={data.total_amount}
        prefix="₹"
        icon={CircleDollarSign}
        accentHex="#60a5fa"
        subtext="Flagged account throughput"
      />
      <FinancialKpiCell
        code="fin.mean"
        label="Mean Transfer Size"
        value={data.avg_amount}
        prefix="₹"
        icon={DollarSign}
        accentHex="#e4e4e7"
        subtext="Per-hop transaction avg"
      />
      <FinancialKpiCell
        code="fin.cycles"
        label="Suspicious Cycles"
        value={data.active_rings || 4}
        icon={ShieldAlert}
        accentHex="#fb7185"
        subtext="Closed multi-hop loops"
      />
    </div>
  );
};

// --- 2. Syndicate Volume Cluster (Obsidian Packed Spheres) ---
const GangBubbleChart = ({ refreshKey }) => {
  const [data, setData] = useState([]);
  const [activeGang, setActiveGang] = useState(null);
  const svgRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    axios
      .get(`${API_BASE}/gang_activity`, { signal: controller.signal })
      .then((res) => setData(res.data || []))
      .catch((err) => {
        if (axios.isCancel(err)) return;
        setData([
          { gangname: 'Deccan Syndicate', member_count: 142, districtname: 'Bengaluru Urban', active: true },
          { gangname: 'Hawala Ops', member_count: 112, districtname: 'Mumbai Suburban', active: true },
          { gangname: 'Bhaiya Ring', member_count: 85, districtname: 'Thane', active: true },
          { gangname: 'Local Syndicate', member_count: 54, districtname: 'Mysuru', active: false },
          { gangname: 'Tech Scammers', member_count: 32, districtname: 'Bengaluru Urban', active: true },
          { gangname: 'Cartel X', member_count: 24, districtname: 'Mangaluru', active: true },
        ]);
      });
    return () => controller.abort();
  }, [refreshKey]);

  const totalMembers = useMemo(
    () => data.reduce((sum, d) => sum + (Number(d.member_count) || 0), 0),
    [data]
  );

  useEffect(() => {
    if (!data.length || !svgRef.current) return;
    const svg = d3.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = 440;
    const height = 300;
    const pack = d3.pack().size([width - 16, height - 16]).padding(8);
    const root = d3.hierarchy({ children: data }).sum((d) => Number(d.member_count) || 1);
    const nodes = pack(root).leaves();

    const defs = svg.append('defs');
    // Surgical obsidian palette: crimson for largest, ice-blue & slate for others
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
      });

    groups
      .append('circle')
      .attr('r', 0)
      .attr('fill', (_, i) => `url(#obsidian-gang-${i})`)
      .attr('stroke', (_, i) => palette[i % palette.length])
      .attr('stroke-opacity', 0.7)
      .attr('stroke-width', 1)
      .transition()
      .duration(700)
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
  }, [data]);

  return (
    <TelemetryPanel
      code="net.syndicates"
      title="Syndicate Volume Distribution"
      subtitle="Node area scaled by MEMBER_OF link density"
      icon={Users}
    >
      <div className="p-5 flex flex-col justify-between h-[360px]">
        <div className="relative flex-1 flex items-center justify-center">
          <svg
            ref={svgRef}
            viewBox="0 0 440 300"
            className="w-full h-full max-h-[265px] overflow-visible"
          />
        </div>

        {/* Bottom HUD Inspection Strip */}
        <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between text-[11px] font-mono">
          {activeGang ? (
            <>
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                <span className="text-white font-semibold truncate">{activeGang.gangname}</span>
                {activeGang.districtname && (
                  <span className="text-zinc-500 hidden sm:inline-flex items-center gap-1">
                    <MapPin size={10} />
                    {activeGang.districtname}
                  </span>
                )}
              </div>
              <span className="text-blue-400 shrink-0 tabular-nums">
                {activeGang.member_count} members (
                {totalMembers ? ((activeGang.member_count / totalMembers) * 100).toFixed(1) : 0}%)
              </span>
            </>
          ) : (
            <>
              <span className="text-zinc-500">hover sphere to inspect syndicate</span>
              <span className="text-zinc-300 tabular-nums">
                {data.length} syndicates · {totalMembers} nodes
              </span>
            </>
          )}
        </div>
      </div>
    </TelemetryPanel>
  );
};

// --- 3. Money Laundering Cycles Table (Searchable + Sortable) ---
const MoneyLaunderingTable = ({ refreshKey }) => {
  const [rings, setRings] = useState([]);
  const [riskFilter, setRiskFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortField, setSortField] = useState('cycle_length'); // 'cycle_length' | 'balance'

  useEffect(() => {
    const controller = new AbortController();
    axios
      .get(`${API_BASE}/money_laundering_rings`, { signal: controller.signal })
      .then((res) => setRings(res.data || []))
      .catch((err) => {
        if (axios.isCancel(err)) return;
        setRings([
          { account_number: 'ACCT-7544', bank: 'Apex Financial', account_type: 'Current', balance: 12500000, cycle_length: 8 },
          { account_number: 'ACCT-4921', bank: 'Global Standard', account_type: 'Current', balance: 4500000, cycle_length: 6 },
          { account_number: 'ACCT-1102', bank: 'Metro National', account_type: 'Savings', balance: 2100000, cycle_length: 4 },
          { account_number: 'ACCT-8833', bank: 'Coastal Trust', account_type: 'Savings', balance: 890000, cycle_length: 3 },
        ]);
      });
    return () => controller.abort();
  }, [refreshKey]);

  const filteredRings = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rings
      .filter((r) => {
        if (riskFilter === 'CRITICAL' && r.cycle_length < 5) return false;
        if (riskFilter === 'ELEVATED' && r.cycle_length >= 5) return false;
        if (q) {
          const acc = String(r.account_number || '').toLowerCase();
          const bank = String(r.bank || '').toLowerCase();
          if (!acc.includes(q) && !bank.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => Number(b[sortField] || 0) - Number(a[sortField] || 0));
  }, [rings, riskFilter, searchTerm, sortField]);

  return (
    <TelemetryPanel
      code="fin.laundering"
      title="Identified Laundering Cycles"
      subtitle="Circular TRANSFERRED_TO paths across accounts"
      icon={CircleDollarSign}
      headerRight={
        <div className="inline-flex border border-white/[0.1] bg-[#07080a] text-[10px] font-mono">
          {['ALL', 'CRITICAL', 'ELEVATED'].map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => setRiskFilter(lvl)}
              className={cn(
                'px-2.5 py-1 uppercase transition-colors cursor-pointer',
                riskFilter === lvl
                  ? 'bg-white text-black font-bold'
                  : 'text-zinc-400 hover:text-white'
              )}
            >
              {lvl}
            </button>
          ))}
        </div>
      }
    >
      <div className="p-5 flex flex-col h-[360px]">
        {/* Search & Sort Controls */}
        <div className="flex items-center gap-2 mb-3">
          <div className="relative flex-1">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter account or bank..."
              className="w-full bg-[#0b0d12] border border-white/[0.08] focus:border-blue-400/60 pl-8 pr-3 py-1.5 text-xs font-mono text-zinc-200 placeholder:text-zinc-600 outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => setSortField((f) => (f === 'cycle_length' ? 'balance' : 'cycle_length'))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-white/[0.08] bg-[#0b0d12] text-[11px] font-mono text-zinc-300 hover:text-white cursor-pointer"
          >
            <ArrowUpDown size={11} />
            Sort: {sortField === 'cycle_length' ? 'Hops' : 'Balance'}
          </button>
        </div>

        <div className="flex-1 overflow-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[#07080a] z-10">
              <tr className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500 border-b border-white/[0.08]">
                <th className="py-2.5 pr-2 font-medium">Account</th>
                <th className="py-2.5 px-2 font-medium">Institution</th>
                <th className="py-2.5 px-2 font-medium text-right">Balance (₹)</th>
                <th className="py-2.5 pl-2 font-medium text-right">Cycle Risk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredRings.length > 0 ? (
                filteredRings.map((ring, idx) => {
                  const isCritical = ring.cycle_length >= 5;
                  return (
                    <tr
                      key={`${ring.account_number}-${idx}`}
                      className="hover:bg-white/[0.03] transition-colors"
                    >
                      <td className="py-2.5 pr-2">
                        <div className="font-mono text-xs text-white">{ring.account_number}</div>
                        {ring.account_type && (
                          <div className="text-[10px] font-mono text-zinc-600">
                            {ring.account_type}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-xs text-zinc-400">{ring.bank}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-xs text-zinc-200">
                        ₹{Number(ring.balance || 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-semibold border',
                            isCritical
                              ? 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                              : 'bg-blue-500/10 text-blue-300 border-blue-500/30'
                          )}
                        >
                          {isCritical ? 'CRIT' : 'ELEV'} · {ring.cycle_length}h
                        </span>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-zinc-600 font-mono text-xs">
                    no matching laundering cycles
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </TelemetryPanel>
  );
};

// --- 4. Palantir Gotham Interactive Topology Explorer ---
const ForceGraph = ({ refreshKey }) => {
  const [rawGraph, setRawGraph] = useState({ nodes: [], edges: [] });
  const [activeTypes, setActiveTypes] = useState(() => new Set(Object.keys(ENTITY_CONFIG)));
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [hopDepth, setHopDepth] = useState(1); // 1-hop or 2-hop focus isolation
  const [showEdgeLabels, setShowEdgeLabels] = useState(true);
  const [isPaused, setIsPaused] = useState(false);

  const svgRef = useRef(null);
  const zoomRef = useRef(null);
  const simRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    axios
      .get(`${API_BASE}/neo4j-network?limit=80`, { signal: controller.signal })
      .then((res) => {
        if (res.data?.nodes?.length > 0) {
          const nodes = res.data.nodes.map((n) => {
            const type = n.type || n.nodeType || 'Person';
            const rawId =
              n.id ??
              n.personKey ??
              n.personId ??
              n.gangId ??
              n.accountId ??
              n.caseId ??
              n.arrestId ??
              n.callId ??
              n.districtId;
            const id = String(rawId).includes(':') ? String(rawId) : `${type}:${rawId}`;
            return {
              id,
              rawId: String(rawId),
              label: n.label || n.name || n.accountNumber || n.crimeNo || id,
              type,
              properties: n.properties || n,
            };
          });

          const idSet = new Set(nodes.map((n) => n.id));
          const rawToFull = new Map(nodes.map((n) => [n.rawId, n.id]));

          const edges = (res.data.edges || [])
            .map((e) => {
              const s = idSet.has(String(e.source))
                ? String(e.source)
                : rawToFull.get(String(e.source));
              const t = idSet.has(String(e.target))
                ? String(e.target)
                : rawToFull.get(String(e.target));
              return { source: s, target: t, type: e.type || 'LINKED', properties: e.properties || {} };
            })
            .filter((e) => e.source && e.target && idSet.has(e.source) && idSet.has(e.target));

          setRawGraph({ nodes, edges });
        } else {
          setRawGraph(DEMO_GRAPH);
        }
      })
      .catch((err) => {
        if (!axios.isCancel(err)) setRawGraph(DEMO_GRAPH);
      });
    return () => controller.abort();
  }, [refreshKey]);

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

  // Clone data so D3 mutations never corrupt React state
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

  // Helper to compute k-hop neighborhood set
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

  // D3 Force Simulation Render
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
      .force('charge', d3.forceManyBody().strength(-400))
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

    // Outer glow halo
    nodeGroup
      .append('circle')
      .attr('r', (d) => (ENTITY_CONFIG[d.type]?.radius || 11) + 6)
      .attr('fill', (d) => ENTITY_CONFIG[d.type]?.color || '#60a5fa')
      .attr('fill-opacity', 0.12);

    // Pin indicator dashed ring (shown on double-click pin)
    nodeGroup
      .append('circle')
      .attr('class', 'pin-ring')
      .attr('r', (d) => (ENTITY_CONFIG[d.type]?.radius || 11) + 4)
      .attr('fill', 'none')
      .attr('stroke', '#ffffff')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '2 2')
      .attr('opacity', 0);

    // Primary node circle
    nodeGroup
      .append('circle')
      .attr('class', 'node-core')
      .attr('r', (d) => ENTITY_CONFIG[d.type]?.radius || 11)
      .attr('fill', '#07080a')
      .attr('stroke', (d) => ENTITY_CONFIG[d.type]?.color || '#60a5fa')
      .attr('stroke-width', 2);

    // Inner bright dot
    nodeGroup
      .append('circle')
      .attr('r', 3)
      .attr('fill', (d) => ENTITY_CONFIG[d.type]?.color || '#60a5fa');

    // Monospace label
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
            n.id === focusId ? ENTITY_CONFIG[n.type]?.color || '#60a5fa' : '#07080a'
          );
        linkGroup.style('opacity', (e) =>
          visible.has(e.source.id) && visible.has(e.target.id) ? 0.95 : 0.06
        );
      } else if (q) {
        nodeGroup.style('opacity', (n) =>
          n.label.toLowerCase().includes(q) ? 1 : 0.16
        );
        linkGroup.style('opacity', 0.1);
      } else {
        nodeGroup.style('opacity', 1);
        nodeGroup
          .select('.node-core')
          .attr('stroke-width', 2)
          .attr('fill', '#07080a');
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
    d3.select(svgRef.current)
      .transition()
      .duration(280)
      .call(zoomRef.current.transform, d3.zoomIdentity);
  };

  const handleTogglePhysics = () => {
    if (!simRef.current) return;
    if (isPaused) simRef.current.alphaTarget(0.1).restart();
    else simRef.current.stop();
    setIsPaused((p) => !p);
  };

  return (
    <TelemetryPanel
      code="graph.topology"
      title="Criminal Intelligence Topology Explorer"
      subtitle={`${filteredGraph.nodes.length} entities · ${filteredGraph.edges.length} links · click to inspect, double-click to pin`}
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
              className="bg-[#07080a] border border-white/[0.1] pl-7 pr-2.5 py-1 text-xs font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-blue-400 w-40 sm:w-48"
            />
          </div>

          {/* 1-Hop / 2-Hop Neighborhood Depth Selector */}
          <div className="inline-flex border border-white/[0.1] bg-[#07080a] text-[10px] font-mono">
            {[1, 2].map((depth) => (
              <button
                key={depth}
                type="button"
                onClick={() => setHopDepth(depth)}
                className={cn(
                  'px-2 py-1 transition-colors cursor-pointer',
                  hopDepth === depth ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
                )}
                title={`Isolate ${depth}-hop neighborhood`}
              >
                {depth}-Hop
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowEdgeLabels((v) => !v)}
            title="Toggle Relationship Labels"
            className="p-1.5 border border-white/[0.1] bg-[#07080a] text-zinc-400 hover:text-white cursor-pointer"
          >
            {showEdgeLabels ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>

          <button
            type="button"
            onClick={handleTogglePhysics}
            title={isPaused ? 'Resume Simulation' : 'Freeze Simulation'}
            className="p-1.5 border border-white/[0.1] bg-[#07080a] text-zinc-400 hover:text-white cursor-pointer"
          >
            {isPaused ? <Play size={13} /> : <Pause size={13} />}
          </button>

          <div className="inline-flex border border-white/[0.1] bg-[#07080a] divide-x divide-white/[0.1]">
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
      <div className="flex flex-wrap items-center gap-1.5 px-5 py-2.5 border-b border-white/[0.06] bg-[#07080a]">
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
        className="relative w-full h-[560px] overflow-hidden bg-[#050608]"
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px)',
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
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="absolute top-0 right-0 bottom-0 w-80 bg-[#090b0f]/95 backdrop-blur-xl border-l border-white/[0.1] p-5 flex flex-col overflow-hidden z-20"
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

              <div className="mt-4 space-y-5 overflow-y-auto pr-1 flex-grow">
                {/* Entity Attributes */}
                <div>
                  <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 mb-2">
                    dossier.attributes
                  </p>
                  <div className="divide-y divide-white/[0.05] border border-white/[0.07] bg-[#07080a]">
                    {Object.entries(selectedNode.properties || {})
                      .filter(([k, v]) => v !== null && v !== undefined && !['id', 'label', 'type'].includes(k))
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

                {/* Pivotable Direct Connections */}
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
                        className="w-full text-left bg-[#07080a] hover:bg-white/[0.05] border border-white/[0.07] hover:border-blue-400/50 px-3 py-2 transition-colors cursor-pointer"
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
  );
};

// --- Main Export ---
const NetworkSection = () => {
  const [refreshKey, setRefreshKey] = useState(0);
  const [dataSource, setDataSource] = useState('live');

  const handleDataSource = useCallback((src) => setDataSource(src), []);

  return (
    <div className="space-y-6 w-full">
      {/* Section Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-white/[0.08]">
        <div>
          <p className="text-[11px] font-mono text-blue-400 uppercase tracking-[0.18em] mb-1">
            module.02 · link_analysis
          </p>
          <h2 className="text-2xl font-semibold text-white tracking-tight">
            Financial & Criminal Network Intelligence
          </h2>
          <p className="text-xs text-zinc-500 mt-1">
            Neo4j graph traversal across syndicates, accounts, cases, arrests, and telecom relays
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
      <FinancialStrip refreshKey={refreshKey} onDataSource={handleDataSource} />

      {/* Analytical Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <GangBubbleChart refreshKey={refreshKey} />
        <MoneyLaunderingTable refreshKey={refreshKey} />
      </div>

      {/* Full-Width Gotham Topology Explorer */}
      <ForceGraph refreshKey={refreshKey} />
    </div>
  );
};

export default NetworkSection;