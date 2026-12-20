import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Map as MapIcon,
  BarChart3,
  GitBranch,
  Activity,
  RefreshCw,
  AlertCircle,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Crosshair,
  X,
  ArrowRight,
} from 'lucide-react';
import { scaleQuantize } from 'd3-scale';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
} from 'recharts';
import * as d3 from 'd3';
import { geoMercator, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import axios from 'axios';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

const API_BASE = 'http://localhost:8001/api/analytics';
const KARNATAKA_GEOJSON_URL =
  'https://raw.githubusercontent.com/datameet/maps/master/States/Karnataka.geojson';

function cn(...inputs) {
  return twMerge(clsx(inputs));
}

const formatNumber = (num) => new Intl.NumberFormat('en-US').format(Math.round(num || 0));
const formatCompact = (num) =>
  new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(num || 0);

// Obsidian-to-Ice-Blue-to-Crimson scale
const CHOROPLETH_COLORS = ['#0b0f17', '#132038', '#1d3b6b', '#2563eb', '#60a5fa', '#f43f5e'];
const MATRIX_COLORS = ['#60a5fa', '#f43f5e', '#38bdf8', '#a78bfa', '#e4e4e7', '#fb923c'];
const CHORD_COLORS = ['#60a5fa', '#f43f5e', '#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#e4e4e7'];

const normalizeDistrict = (name) => String(name || '').trim().toLowerCase();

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

const CustomMatrixTooltip = ({ active, payload, label, isPercent }) => {
  if (!active || !payload?.length) return null;
  const total = payload.reduce((s, e) => s + (Number(e.value) || 0), 0);
  return (
    <div className="bg-[#090b0f]/95 backdrop-blur-md border border-white/[0.14] px-3.5 py-2.5 shadow-2xl min-w-[175px]">
      <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-400 border-b border-white/[0.08] pb-1.5 mb-2">
        {label}
      </p>
      <div className="space-y-1">
        {payload.map((entry, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 shrink-0" style={{ backgroundColor: entry.color || entry.fill }} />
              <span className="text-zinc-300 truncate max-w-[120px]">{entry.name}</span>
            </div>
            <span className="font-mono text-white tabular-nums">
              {isPercent ? `${Number(entry.value).toFixed(1)}%` : formatNumber(entry.value)}
            </span>
          </div>
        ))}
      </div>
      {!isPercent && (
        <div className="mt-2 pt-1.5 border-t border-white/[0.08] flex justify-between text-[11px] font-mono">
          <span className="text-zinc-500">TOTAL</span>
          <span className="text-blue-400 font-semibold">{formatNumber(total)}</span>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// 1. ZOOMABLE KARNATAKA CHOROPLETH MAP (CROSS-LINKED)
// ============================================================================
const DistrictMap = ({ districtData, selectedDistrict, onSelectDistrict }) => {
  const [geoJson, setGeoJson] = useState(null);
  const [hovered, setHovered] = useState(null);
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });
  const [mapError, setMapError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  const svgRef = useRef(null);
  const gRef = useRef(null);
  const zoomRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    setMapError(false);

    fetch(KARNATAKA_GEOJSON_URL, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (data?.type === 'Topology') {
          setGeoJson(feature(data, data.objects[Object.keys(data.objects)[0]]));
        } else if (data?.type === 'FeatureCollection' || data?.features) {
          setGeoJson(data);
        } else {
          throw new Error('Invalid GeoJSON');
        }
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setMapError(true);
      });

    return () => controller.abort();
  }, [retryTick]);

  // Attach d3.zoom for tactical pan/zoom
  useEffect(() => {
    if (!geoJson || !svgRef.current || !gRef.current) return;
    const svg = d3.select(svgRef.current);
    const g = d3.select(gRef.current);

    const zoom = d3
      .zoom()
      .scaleExtent([0.85, 5])
      .on('zoom', (event) => g.attr('transform', event.transform));

    zoomRef.current = zoom;
    svg.call(zoom);
  }, [geoJson]);

  const { countsByNorm, totalStateCases, maxCount, rankByNorm } = useMemo(() => {
    const map = {};
    let total = 0;
    const sorted = [...(districtData || [])].sort(
      (a, b) => (Number(b.case_count) || 0) - (Number(a.case_count) || 0)
    );
    const ranks = {};
    sorted.forEach((d, idx) => {
      const k = normalizeDistrict(d.districtname);
      const val = Number(d.case_count) || 0;
      map[k] = val;
      ranks[k] = idx + 1;
      total += val;
    });
    const max = Math.max(...Object.values(map), 1);
    return { countsByNorm: map, totalStateCases: total, maxCount: max, rankByNorm: ranks };
  }, [districtData]);

  const colorScale = useMemo(
    () => scaleQuantize().domain([0, maxCount]).range(CHOROPLETH_COLORS),
    [maxCount]
  );

  const pathGenerator = useMemo(() => {
    const projection = geoMercator().center([76.5, 15.1]).scale(3150).translate([225, 240]);
    return geoPath().projection(projection);
  }, []);

  const handleZoom = (factor) => {
    if (!svgRef.current || !zoomRef.current) return;
    d3.select(svgRef.current).transition().duration(220).call(zoomRef.current.scaleBy, factor);
  };

  const handleResetZoom = () => {
    if (!svgRef.current || !zoomRef.current) return;
    d3.select(svgRef.current)
      .transition()
      .duration(260)
      .call(zoomRef.current.transform, d3.zoomIdentity);
  };

  return (
    <TelemetryPanel
      code="geo.choropleth"
      title="Geospatial Crime Hotspots"
      subtitle="Click any district to cross-filter matrix & migration chords"
      icon={MapIcon}
      headerRight={
        <div className="inline-flex border border-white/[0.1] bg-[#07080a] divide-x divide-white/[0.1]">
          <button type="button" onClick={() => handleZoom(1.3)} className="p-1.5 text-zinc-400 hover:text-white cursor-pointer" title="Zoom In">
            <ZoomIn size={13} />
          </button>
          <button type="button" onClick={() => handleZoom(0.75)} className="p-1.5 text-zinc-400 hover:text-white cursor-pointer" title="Zoom Out">
            <ZoomOut size={13} />
          </button>
          <button type="button" onClick={handleResetZoom} className="p-1.5 text-zinc-400 hover:text-white cursor-pointer" title="Reset Map">
            <Maximize2 size={13} />
          </button>
        </div>
      }
    >
      <div
        className="relative w-full h-[430px] bg-[#050608] overflow-hidden"
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.055) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setMousePos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
        }}
        onMouseLeave={() => setHovered(null)}
      >
        {mapError ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6">
            <AlertCircle size={24} className="text-rose-400 mb-2" />
            <p className="text-xs font-mono text-zinc-300 mb-3">
              Unable to fetch Karnataka GeoJSON topology.
            </p>
            <button
              type="button"
              onClick={() => setRetryTick((t) => t + 1)}
              className="px-3 py-1.5 rounded-full bg-white text-black text-xs font-semibold cursor-pointer"
            >
              Retry Uplink
            </button>
          </div>
        ) : !geoJson ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-zinc-400">
            <div className="w-6 h-6 border border-blue-400/30 border-t-blue-400 rounded-full animate-spin" />
            <span className="text-[11px] font-mono uppercase tracking-[0.2em]">
              loading topology...
            </span>
          </div>
        ) : (
          <svg
            ref={svgRef}
            width="100%"
            height="100%"
            viewBox="0 0 450 480"
            preserveAspectRatio="xMidYMid meet"
            className="cursor-grab active:cursor-grabbing"
          >
            <g ref={gRef}>
              {geoJson.features.map((feat, idx) => {
                const name =
                  feat.properties.district ||
                  feat.properties.KGISDist_1 ||
                  feat.properties.NAME_2 ||
                  feat.properties.name ||
                  'Unknown';
                const norm = normalizeDistrict(name);
                const count = countsByNorm[norm] || 0;
                const rank = rankByNorm[norm] || '—';
                const isHovered = hovered && normalizeDistrict(hovered.name) === norm;
                const isSelected = selectedDistrict && normalizeDistrict(selectedDistrict) === norm;

                return (
                  <path
                    key={idx}
                    d={pathGenerator(feat)}
                    fill={
                      isSelected
                        ? '#f43f5e'
                        : isHovered
                        ? '#60a5fa'
                        : colorScale(count)
                    }
                    stroke={isSelected || isHovered ? '#ffffff' : 'rgba(255,255,255,0.16)'}
                    strokeWidth={isSelected ? 1.4 : isHovered ? 1.1 : 0.45}
                    onMouseEnter={() => setHovered({ name, count, rank })}
                    onClick={() =>
                      onSelectDistrict(isSelected ? null : name)
                    }
                    className="cursor-pointer transition-colors duration-150"
                  />
                );
              })}
            </g>
          </svg>
        )}

        {/* Floating Tactical Tooltip */}
        <AnimatePresence>
          {hovered && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
              className="absolute pointer-events-none bg-[#090b0f]/95 backdrop-blur-md border border-white/[0.15] px-3.5 py-2.5 shadow-2xl z-30 min-w-[165px]"
              style={{
                left: Math.min(mousePos.x + 14, 260),
                top: Math.max(mousePos.y - 10, 12),
              }}
            >
              <div className="flex items-center justify-between gap-3 text-[10px] font-mono text-blue-400 uppercase tracking-widest mb-1">
                <span>sector.ka</span>
                <span>rank #{hovered.rank}</span>
              </div>
              <p className="text-sm font-semibold text-white capitalize mb-1.5">
                {hovered.name}
              </p>
              <div className="flex items-baseline justify-between font-mono text-xs border-t border-white/[0.08] pt-1.5">
                <span className="text-white font-bold tabular-nums">
                  {formatNumber(hovered.count)} FIRs
                </span>
                <span className="text-zinc-400">
                  {totalStateCases
                    ? `${((hovered.count / totalStateCases) * 100).toFixed(1)}%`
                    : '0%'}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Footer Choropleth Legend */}
      <div className="flex items-center justify-between px-5 py-3 border-t border-white/[0.08] bg-[#07080a] text-[10px] font-mono text-zinc-500">
        <span>KARNATAKA · {districtData.length} DISTRICTS</span>
        <div className="flex items-center gap-1">
          <span className="mr-1">LOW</span>
          {CHOROPLETH_COLORS.map((c) => (
            <span
              key={c}
              className="w-5 h-2 border border-white/[0.08]"
              style={{ backgroundColor: c }}
            />
          ))}
          <span className="ml-1 text-rose-400">PEAK</span>
        </div>
      </div>
    </TelemetryPanel>
  );
};

// ============================================================================
// 2. DISTRICT-CRIME MATRIX (COUNT / % SHARE + CROSS-LINKED SELECTION)
// ============================================================================
const DistrictCrimeMatrix = ({ refreshKey, selectedDistrict, onSelectDistrict }) => {
  const [rawData, setRawData] = useState([]);
  const [crimeKeys, setCrimeKeys] = useState([]);
  const [mode, setMode] = useState('count'); // 'count' | 'percent'

  useEffect(() => {
    const controller = new AbortController();
    axios
      .get(`${API_BASE}/district_crime_matrix`, { signal: controller.signal })
      .then((res) => {
        const keys = new Set();
        const formatted = (res.data || []).map((d) => {
          const row = { districtname: d.districtname };
          if (d.top_crimes) {
            d.top_crimes.forEach((c) => {
              row[c.crime] = Number(c.count) || 0;
              keys.add(c.crime);
            });
          }
          return row;
        });
        setCrimeKeys(Array.from(keys));
        setRawData(formatted.slice(0, 10));
      })
      .catch((err) => {
        if (!axios.isCancel(err)) console.error(err);
      });
    return () => controller.abort();
  }, [refreshKey]);

  const chartData = useMemo(() => {
    if (mode === 'count') return rawData;
    return rawData.map((row) => {
      const total = crimeKeys.reduce((s, k) => s + (Number(row[k]) || 0), 0) || 1;
      const pctRow = { districtname: row.districtname };
      crimeKeys.forEach((k) => {
        pctRow[k] = ((Number(row[k]) || 0) / total) * 100;
      });
      return pctRow;
    });
  }, [rawData, crimeKeys, mode]);

  return (
    <TelemetryPanel
      code="geo.matrix"
      title="Top Crime Heads by District"
      subtitle="Click any district row to synchronize geospatial focus"
      icon={BarChart3}
      headerRight={
        <div className="inline-flex border border-white/[0.1] bg-[#07080a] text-[10px] font-mono">
          {[
            { id: 'count', label: '#' },
            { id: 'percent', label: '%' },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={cn(
                'px-2.5 py-1 transition-colors cursor-pointer',
                mode === m.id ? 'bg-white text-black font-bold' : 'text-zinc-400 hover:text-white'
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
      }
    >
      <div className="p-5 flex flex-col h-[476px]">
        {/* Compact Legend Strip */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mb-3 pb-3 border-b border-white/[0.06]">
          {crimeKeys.map((crime, idx) => (
            <div key={crime} className="flex items-center gap-1.5 text-[11px] font-mono text-zinc-400">
              <span
                className="w-2 h-2 shrink-0"
                style={{ backgroundColor: MATRIX_COLORS[idx % MATRIX_COLORS.length] }}
              />
              <span className="truncate max-w-[130px]">{crime}</span>
            </div>
          ))}
        </div>

        <div className="flex-1 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              layout="vertical"
              data={chartData}
              margin={{ top: 4, right: 16, left: 6, bottom: 0 }}
              barSize={15}
              onClick={(state) => {
                if (state?.activeLabel) {
                  const clicked = state.activeLabel;
                  onSelectDistrict(
                    selectedDistrict && normalizeDistrict(selectedDistrict) === normalizeDistrict(clicked)
                      ? null
                      : clicked
                  );
                }
              }}
            >
              <CartesianGrid strokeDasharray="2 4" horizontal vertical={false} stroke="rgba(255,255,255,0.06)" />
              <XAxis
                type="number"
                domain={mode === 'percent' ? [0, 100] : [0, 'auto']}
                tickFormatter={(v) => (mode === 'percent' ? `${v}%` : formatCompact(v))}
                tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'monospace' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey="districtname"
                tick={({ x, y, payload }) => {
                  const isSel =
                    selectedDistrict &&
                    normalizeDistrict(selectedDistrict) === normalizeDistrict(payload.value);
                  return (
                    <text
                      x={x - 6}
                      y={y + 3}
                      textAnchor="end"
                      fill={isSel ? '#f43f5e' : '#a1a1aa'}
                      fontSize={10}
                      fontWeight={isSel ? 700 : 500}
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {payload.value.length > 14 ? `${payload.value.slice(0, 12)}…` : payload.value}
                    </text>
                  );
                }}
                axisLine={false}
                tickLine={false}
                width={96}
              />
              <RechartsTooltip
                content={<CustomMatrixTooltip isPercent={mode === 'percent'} />}
                cursor={{ fill: 'rgba(255,255,255,0.04)' }}
              />
              {crimeKeys.map((crime, idx) => (
                <Bar
                  key={crime}
                  dataKey={crime}
                  stackId="a"
                  fill={MATRIX_COLORS[idx % MATRIX_COLORS.length]}
                  animationDuration={800}
                  className="cursor-pointer"
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </TelemetryPanel>
  );
};

// ============================================================================
// 3. CROSS-DISTRICT CRIME MIGRATION CHORD (WITH OUTBOUND/INBOUND CORRIDORS)
// ============================================================================
const MigrationChord = ({ refreshKey, selectedDistrict, onSelectDistrict }) => {
  const [chordData, setChordData] = useState(null);
  const [hoveredIndex, setHoveredIndex] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    axios
      .get(`${API_BASE}/cross_district_crime?limit=30`, { signal: controller.signal })
      .then((res) => {
        const raw = res.data;
        if (!raw || raw.length === 0) return;

        const districts = [...new Set(raw.flatMap((d) => [d.home_district, d.crime_district]))];
        const indexMap = {};
        districts.forEach((d, i) => {
          indexMap[d] = i;
        });

        const matrix = Array.from({ length: districts.length }, () =>
          new Array(districts.length).fill(0)
        );
        raw.forEach((d) => {
          matrix[indexMap[d.home_district]][indexMap[d.crime_district]] +=
            Number(d.cases_in_other_districts) || 0;
        });

        setChordData({ districts, matrix });
      })
      .catch((err) => {
        if (!axios.isCancel(err)) console.error(err);
      });
    return () => controller.abort();
  }, [refreshKey]);

  const selectedIndex = useMemo(() => {
    if (!chordData || !selectedDistrict) return null;
    const idx = chordData.districts.findIndex(
      (d) => normalizeDistrict(d) === normalizeDistrict(selectedDistrict)
    );
    return idx === -1 ? null : idx;
  }, [chordData, selectedDistrict]);

  const activeGroup = hoveredIndex ?? selectedIndex;

  const { chords, arcGenerator, ribbonGenerator, outerRadius } = useMemo(() => {
    if (!chordData) return { chords: null };
    const size = 580;
    const innerR = size * 0.5 - 98;
    const outerR = innerR + 12;
    const chordGen = d3.chord().padAngle(0.04).sortSubgroups(d3.descending);
    return {
      chords: chordGen(chordData.matrix),
      arcGenerator: d3.arc().innerRadius(innerR).outerRadius(outerR),
      ribbonGenerator: d3.ribbon().radius(innerR - 2),
      outerRadius: outerR,
    };
  }, [chordData]);

  // Compute outbound & inbound corridors for the active district
  const corridors = useMemo(() => {
    if (!chordData || activeGroup === null) return { outbound: [], inbound: [], total: 0 };
    const { districts, matrix } = chordData;
    const outbound = [];
    const inbound = [];

    districts.forEach((name, idx) => {
      if (idx === activeGroup) return;
      const outVal = matrix[activeGroup][idx];
      const inVal = matrix[idx][activeGroup];
      if (outVal > 0) outbound.push({ target: name, value: outVal });
      if (inVal > 0) inbound.push({ source: name, value: inVal });
    });

    outbound.sort((a, b) => b.value - a.value);
    inbound.sort((a, b) => b.value - a.value);

    const total =
      outbound.reduce((s, d) => s + d.value, 0) + inbound.reduce((s, d) => s + d.value, 0);

    return { outbound: outbound.slice(0, 5), inbound: inbound.slice(0, 4), total };
  }, [chordData, activeGroup]);

  return (
    <TelemetryPanel
      code="geo.migration"
      title="Cross-District Crime Migration Corridors"
      subtitle="Origin-to-offense flow matrix • click any arc to lock corridor telemetry"
      icon={GitBranch}
    >
      {!chordData || !chords ? (
        <div className="h-[460px] flex items-center justify-center text-xs font-mono text-zinc-500">
          establishing inter-district flow links...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 items-center">
          {/* Left: Full-Bleed Chord SVG */}
          <div className="lg:col-span-7 h-[460px] sm:h-[520px] flex items-center justify-center bg-[#050608] p-4">
            <svg
              width="100%"
              height="100%"
              viewBox="0 0 580 580"
              preserveAspectRatio="xMidYMid meet"
            >
              <g transform="translate(290,290)">
                {/* Ribbons */}
                <g>
                  {chords.map((chord, i) => {
                    const isFocused =
                      activeGroup === null ||
                      chord.source.index === activeGroup ||
                      chord.target.index === activeGroup;
                    const color = CHORD_COLORS[chord.source.index % CHORD_COLORS.length];
                    return (
                      <path
                        key={`ribbon-${i}`}
                        d={ribbonGenerator(chord)}
                        fill={color}
                        fillOpacity={isFocused ? 0.55 : 0.04}
                        stroke={isFocused ? color : 'none'}
                        strokeOpacity={0.6}
                        strokeWidth={0.6}
                        style={{ transition: 'fill-opacity 220ms ease' }}
                      />
                    );
                  })}
                </g>

                {/* Perimeter Arcs & Labels */}
                <g>
                  {chords.groups.map((group) => {
                    const name = chordData.districts[group.index];
                    const isActive = activeGroup === group.index;
                    const midAngle = (group.startAngle + group.endAngle) / 2;
                    const color = CHORD_COLORS[group.index % CHORD_COLORS.length];

                    return (
                      <g
                        key={name}
                        onMouseEnter={() => setHoveredIndex(group.index)}
                        onMouseLeave={() => setHoveredIndex(null)}
                        onClick={() =>
                          onSelectDistrict(
                            selectedDistrict &&
                              normalizeDistrict(selectedDistrict) === normalizeDistrict(name)
                              ? null
                              : name
                          )
                        }
                        className="cursor-pointer"
                      >
                        <path
                          d={arcGenerator(group)}
                          fill={isActive ? '#ffffff' : color}
                          fillOpacity={activeGroup === null || isActive ? 0.95 : 0.3}
                          stroke="#050608"
                          strokeWidth={1.5}
                          style={{ transition: 'fill-opacity 180ms ease' }}
                        />
                        <text
                          transform={`rotate(${(midAngle * 180) / Math.PI - 90}) translate(${
                            outerRadius + 10
                          }) ${midAngle > Math.PI ? 'rotate(180)' : ''}`}
                          textAnchor={midAngle > Math.PI ? 'end' : 'start'}
                          dominantBaseline="middle"
                          fill={isActive ? '#ffffff' : '#71717a'}
                          fontSize={isActive ? '11px' : '9.5px'}
                          fontWeight={isActive ? '700' : '500'}
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        >
                          {name.length > 16 ? `${name.slice(0, 14)}…` : name}
                        </text>
                      </g>
                    );
                  })}
                </g>
              </g>
            </svg>
          </div>

          {/* Right: Editorial Corridor Telemetry Dossier */}
          <div className="lg:col-span-5 p-6 sm:p-8 border-t lg:border-t-0 lg:border-l border-white/[0.08] h-full flex flex-col justify-center">
            {activeGroup !== null ? (
              <div className="space-y-6">
                <div>
                  <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-blue-400 mb-1.5">
                    corridor.telemetry
                  </p>
                  <h4 className="text-2xl font-semibold text-white tracking-tight capitalize">
                    {chordData.districts[activeGroup]}
                  </h4>
                  <div className="flex items-baseline gap-3 mt-3">
                    <span className="text-4xl font-mono font-medium text-white tabular-nums">
                      {formatNumber(corridors.total)}
                    </span>
                    <span className="text-xs font-mono text-zinc-500">
                      cross-border linked FIRs
                    </span>
                  </div>
                </div>

                {/* Top Outbound Corridors */}
                {corridors.outbound.length > 0 && (
                  <div>
                    <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 mb-2.5">
                      outbound_migration (home → offense)
                    </p>
                    <div className="space-y-2">
                      {corridors.outbound.map((c) => {
                        const maxOut = corridors.outbound[0].value || 1;
                        return (
                          <div key={c.target} className="space-y-1">
                            <div className="flex items-center justify-between text-xs font-mono">
                              <span className="text-zinc-200 inline-flex items-center gap-1.5 truncate">
                                <ArrowRight size={11} className="text-rose-400 shrink-0" />
                                {c.target}
                              </span>
                              <span className="text-white tabular-nums">{formatNumber(c.value)}</span>
                            </div>
                            <div className="h-1 w-full bg-white/[0.05]">
                              <div
                                className="h-full bg-rose-500"
                                style={{ width: `${(c.value / maxOut) * 100}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Top Inbound Corridors */}
                {corridors.inbound.length > 0 && (
                  <div>
                    <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 mb-2.5">
                      inbound_migration (external → local)
                    </p>
                    <div className="space-y-1.5">
                      {corridors.inbound.map((c) => (
                        <div
                          key={c.source}
                          className="flex items-center justify-between text-xs font-mono py-1 border-b border-white/[0.05]"
                        >
                          <span className="text-zinc-400 truncate">{c.source}</span>
                          <span className="text-blue-400 tabular-nums">{formatNumber(c.value)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="border-l border-white/20 pl-5 py-2 space-y-2">
                <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-500 uppercase tracking-widest">
                  <Crosshair size={13} className="text-blue-400" />
                  <span>awaiting_selection</span>
                </div>
                <p className="text-sm text-zinc-300 leading-relaxed">
                  Hover or click any district arc on the chord diagram—or click a district on the
                  Karnataka map above—to trace inter-district offender migration pathways.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </TelemetryPanel>
  );
};

// ============================================================================
// MAIN EXPORT: CROSS-LINKED SPATIAL INTELLIGENCE SECTION
// ============================================================================
const SpatialSection = () => {
  const [districtData, setDistrictData] = useState([]);
  const [selectedDistrict, setSelectedDistrict] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const handleSelectDistrict = useCallback((name) => {
    setSelectedDistrict(name);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    axios
      .get(`${API_BASE}/district_crimes`, { signal: controller.signal })
      .then((res) => setDistrictData(res.data || []))
      .catch((err) => {
        if (!axios.isCancel(err)) console.error(err);
      });
    return () => controller.abort();
  }, [refreshKey]);

  return (
    <div className="space-y-6 w-full">
      {/* Section Command Bar */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-white/[0.08]">
        <div>
          <p className="text-[11px] font-mono text-blue-400 uppercase tracking-[0.18em] mb-1">
            module.03 · geospatial_intel
          </p>
          <h2 className="text-2xl font-semibold text-white tracking-tight">
            Spatial Hotspots & Inter-District Migration
          </h2>
          <p className="text-xs text-zinc-500 mt-1">
            Synchronized Karnataka choropleth, crime-head matrix, and offender migration corridors
          </p>
        </div>

        <div className="flex items-center gap-3">
          {selectedDistrict && (
            <button
              type="button"
              onClick={() => setSelectedDistrict(null)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-rose-500/40 bg-rose-500/10 text-rose-300 text-xs font-mono hover:bg-rose-500/20 transition-colors cursor-pointer"
            >
              <span>focus: {selectedDistrict}</span>
              <X size={12} />
            </button>
          )}

          <button
            type="button"
            onClick={() => setRefreshKey((k) => k + 1)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            <RefreshCw size={12} />
            Sync Geo
          </button>
        </div>
      </div>

      {/* Top Row: Map + Matrix */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <DistrictMap
          districtData={districtData}
          selectedDistrict={selectedDistrict}
          onSelectDistrict={handleSelectDistrict}
        />
        <DistrictCrimeMatrix
          refreshKey={refreshKey}
          selectedDistrict={selectedDistrict}
          onSelectDistrict={handleSelectDistrict}
        />
      </div>

      {/* Bottom Row: Full-Width Migration Chord */}
      <MigrationChord
        refreshKey={refreshKey}
        selectedDistrict={selectedDistrict}
        onSelectDistrict={handleSelectDistrict}
      />
    </div>
  );
};

export default SpatialSection;