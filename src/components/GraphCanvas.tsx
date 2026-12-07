import React, { useEffect, useMemo, useRef, useState } from 'react';
import { History, Layers, Maximize2, Pin, Plug, Plus, Search, ZoomIn, ZoomOut } from 'lucide-react';
import type { GraphEdge, GraphNode, NodeType } from '../types';
import { ALL_NODE_TYPES, NODE_TYPE_META } from '../lib/graphMeta';

interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  activeUserScope: string;
  includeShared: boolean;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onOpenAddNode: () => void;
  onOpenCapture: () => void;
  onOpenMcp: () => void;
  onOpenTemplates: () => void;
  isDark: boolean;
}

interface PositionedNode {
  id: string;
  x: number;
  y: number;
}

const WIDTH = 1320;
const HEIGHT = 760;
const CARD_W = 192;
const CARD_H = 62;

function computeInitialLayout(nodes: GraphNode[], edges: GraphEdge[]): Record<string, PositionedNode> {
  const positions: Record<string, PositionedNode> = {};
  if (nodes.length === 0) return positions;

  const typeOrder: Record<NodeType, number> = {
    architecture: 0,
    decision: 1,
    file: 2,
    bug: 3,
    agent_run: 4,
    command: 5,
  };

  const sorted = [...nodes].sort((a, b) => {
    const tDiff = typeOrder[a.type] - typeOrder[b.type];
    if (tDiff !== 0) return tDiff;
    return a.id.localeCompare(b.id);
  });

  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;

  sorted.forEach((node, index) => {
    const angle = (index / Math.max(1, sorted.length)) * Math.PI * 2 - Math.PI / 2;
    const ring =
      node.type === 'architecture' ? 145 : node.type === 'decision' ? 245 : 335;
    positions[node.id] = {
      id: node.id,
      x: cx + Math.cos(angle) * ring * 1.35,
      y: cy + Math.sin(angle) * ring * 0.88,
    };
  });

  const velocities: Record<string, { vx: number; vy: number }> = {};
  for (const n of nodes) velocities[n.id] = { vx: 0, vy: 0 };

  const nodeIds = nodes.map((n) => n.id);
  const validEdges = edges.filter((e) => positions[e.sourceId] && positions[e.targetId]);

  for (let iter = 0; iter < 150; iter++) {
    for (let i = 0; i < nodeIds.length; i++) {
      for (let j = i + 1; j < nodeIds.length; j++) {
        const a = positions[nodeIds[i]];
        const b = positions[nodeIds[j]];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy + 1;
        const dist = Math.sqrt(distSq);
        const minDist = 240;
        const force = ((minDist * minDist) / distSq) * 0.72;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        velocities[a.id].vx -= fx;
        velocities[a.id].vy -= fy;
        velocities[b.id].vx += fx;
        velocities[b.id].vy += fy;

        // Hard rectangle separation pass so node cards never overlap
        const overlapX = CARD_W + 28 - Math.abs(dx);
        const overlapY = CARD_H + 22 - Math.abs(dy);
        if (overlapX > 0 && overlapY > 0) {
          const pushX = (dx >= 0 ? 1 : -1) * overlapX * 0.14;
          const pushY = (dy >= 0 ? 1 : -1) * overlapY * 0.14;
          velocities[a.id].vx -= pushX;
          velocities[a.id].vy -= pushY;
          velocities[b.id].vx += pushX;
          velocities[b.id].vy += pushY;
        }
      }
    }

    for (const edge of validEdges) {
      const a = positions[edge.sourceId];
      const b = positions[edge.targetId];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const targetLen = 250;
      const pull = (dist - targetLen) * 0.022;
      const fx = (dx / dist) * pull;
      const fy = (dy / dist) * pull;
      velocities[a.id].vx += fx;
      velocities[a.id].vy += fy;
      velocities[b.id].vx -= fx;
      velocities[b.id].vy -= fy;
    }

    for (const id of nodeIds) {
      const p = positions[id];
      const v = velocities[id];
      v.vx = (v.vx + (cx - p.x) * 0.006) * 0.76;
      v.vy = (v.vy + (cy - p.y) * 0.006) * 0.76;
      p.x = Math.max(CARD_W / 2 + 24, Math.min(WIDTH - CARD_W / 2 - 24, p.x + v.vx));
      p.y = Math.max(CARD_H / 2 + 24, Math.min(HEIGHT - CARD_H / 2 - 24, p.y + v.vy));
    }
  }

  return positions;
}

export const GraphCanvas: React.FC<GraphCanvasProps> = ({
  nodes,
  edges,
  activeUserScope,
  includeShared,
  selectedNodeId,
  onSelectNode,
  onOpenAddNode,
  onOpenCapture,
  onOpenMcp,
  onOpenTemplates,
  isDark,
}) => {
  const [search, setSearch] = useState('');
  const [activeType, setActiveType] = useState<NodeType | 'all'>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [showSuperseded, setShowSuperseded] = useState(true);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const [positions, setPositions] = useState<Record<string, PositionedNode>>({});
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });

  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragStateRef = useRef<{
    kind: 'none' | 'pan' | 'node';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({ kind: 'none', startClientX: 0, startClientY: 0, originX: 0, originY: 0, moved: false });

  const nodeSignature = useMemo(
    () => nodes.map((n) => n.id).sort().join(','),
    [nodes]
  );

  useEffect(() => {
    setPositions((prev) => {
      const computed = computeInitialLayout(nodes, edges);
      const merged: Record<string, PositionedNode> = {};
      for (const n of nodes) {
        merged[n.id] = prev[n.id] ?? computed[n.id];
      }
      return merged;
    });
  }, [nodeSignature, nodes, edges]);

  const scopedNodes = useMemo(() => {
    return nodes.filter((n) => {
      if (activeUserScope !== 'all') {
        const matchesUser = n.userId === activeUserScope;
        const matchesShared = includeShared && n.userId === 'org-shared';
        if (!matchesUser && !matchesShared) return false;
      }
      if (!showSuperseded && n.status !== 'current') return false;
      return true;
    });
  }, [nodes, activeUserScope, includeShared, showSuperseded]);

  const visibleNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedNodes.filter((n) => {
      if (activeType !== 'all' && n.type !== activeType) return false;
      if (pinnedOnly && !n.pinned) return false;
      if (q) {
        const hay = `${n.label} ${n.summary} ${n.filePath ?? ''} ${n.agentSource} ${n.userId} ${n.sessionId} ${n.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedNodes, activeType, pinnedOnly, search]);

  const visibleNodeIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const visibleEdges = useMemo(
    () => edges.filter((e) => visibleNodeIds.has(e.sourceId) && visibleNodeIds.has(e.targetId)),
    [edges, visibleNodeIds]
  );

  const currentCount = useMemo(
    () => nodes.filter((n) => n.status === 'current').length,
    [nodes]
  );
  const supersededTotal = useMemo(
    () => nodes.filter((n) => n.status !== 'current').length,
    [nodes]
  );

  const hoveredNode = useMemo(
    () => (hoveredNodeId ? visibleNodes.find((n) => n.id === hoveredNodeId) ?? null : null),
    [hoveredNodeId, visibleNodes]
  );

  const focusNodeId = hoveredNodeId ?? selectedNodeId;
  const connectedIds = useMemo(() => {
    if (!focusNodeId) return null;
    const set = new Set<string>([focusNodeId]);
    for (const e of visibleEdges) {
      if (e.sourceId === focusNodeId) set.add(e.targetId);
      if (e.targetId === focusNodeId) set.add(e.sourceId);
    }
    return set;
  }, [focusNodeId, visibleEdges]);

  const degreeMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of visibleEdges) {
      map[e.sourceId] = (map[e.sourceId] ?? 0) + 1;
      map[e.targetId] = (map[e.targetId] ?? 0) + 1;
    }
    return map;
  }, [visibleEdges]);

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement).closest('[data-graph-node="true"]')) return;
    dragStateRef.current = {
      kind: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: transform.x,
      originY: transform.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleNodePointerDown = (e: React.PointerEvent<SVGGElement>, nodeId: string) => {
    e.stopPropagation();
    const pos = positions[nodeId];
    if (!pos) return;
    dragStateRef.current = {
      kind: 'node',
      nodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: pos.x,
      originY: pos.y,
      moved: false,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const state = dragStateRef.current;
    if (state.kind === 'none') return;
    const dx = e.clientX - state.startClientX;
    const dy = e.clientY - state.startClientY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) state.moved = true;

    if (state.kind === 'pan') {
      setTransform((prev) => ({
        ...prev,
        x: state.originX + dx,
        y: state.originY + dy,
      }));
    } else if (state.kind === 'node' && state.nodeId) {
      const svg = svgRef.current;
      const rect = svg?.getBoundingClientRect();
      const ratioX = rect ? WIDTH / rect.width : 1;
      const ratioY = rect ? HEIGHT / rect.height : 1;
      const nextX = state.originX + (dx * ratioX) / transform.scale;
      const nextY = state.originY + (dy * ratioY) / transform.scale;
      const targetId = state.nodeId;
      setPositions((prev) => ({
        ...prev,
        [targetId]: { id: targetId, x: nextX, y: nextY },
      }));
    }
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const state = dragStateRef.current;
    if (state.kind === 'node' && state.nodeId && !state.moved) {
      onSelectNode(state.nodeId);
    } else if (state.kind === 'pan' && !state.moved) {
      onSelectNode(null);
    }
    dragStateRef.current = {
      kind: 'none',
      startClientX: 0,
      startClientY: 0,
      originX: 0,
      originY: 0,
      moved: false,
    };
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.08 : 0.92;
    setTransform((prev) => ({
      ...prev,
      scale: Math.max(0.45, Math.min(2.2, Number((prev.scale * factor).toFixed(3)))),
    }));
  };

  const resetView = () => {
    setTransform({ x: 0, y: 0, scale: 1 });
    setPositions(computeInitialLayout(nodes, edges));
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Compact Workspace Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter nodes, users, files..."
              aria-label="Filter graph nodes"
              className="w-52 pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
            />
          </div>

          <div
            className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800/80 rounded-md overflow-x-auto"
            role="tablist"
            aria-label="Filter by node type"
          >
            <button
              type="button"
              onClick={() => setActiveType('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                activeType === 'all'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              All ({scopedNodes.length})
            </button>
            {ALL_NODE_TYPES.map((type) => {
              const count = scopedNodes.filter((n) => n.type === type).length;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => setActiveType(type)}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    activeType === type
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {NODE_TYPE_META[type].label} <span className="tabular-nums opacity-70">{count}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowSuperseded((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              showSuperseded
                ? 'border-amber-500/70 bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Superseded ({supersededTotal})
          </button>

          <button
            type="button"
            onClick={() => setPinnedOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              pinnedOnly
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-500'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
            Invariants
          </button>

          <button
            type="button"
            onClick={onOpenAddNode}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Node
          </button>
        </div>
      </div>

      {/* Interactive SVG Graph Viewport */}
      <div className="relative flex-1 min-h-[440px] bg-slate-50 dark:bg-slate-950 overflow-hidden select-none">
        {visibleNodes.length === 0 ? (
          nodes.length === 0 ? (
            <div className="absolute inset-0 flex items-center justify-center p-6">
              <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-7 text-left">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Clean Memory Workspace Ready
                </h2>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Your knowledge graph starts empty with zero dummy data. Issue a scoped Bearer token to connect Claude Code, Cursor, Windsurf, or Cline via MCP, or record your first interaction with diff review.
                </p>

                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenCapture}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Record First Interaction
                  </button>
                  <button
                    type="button"
                    onClick={onOpenMcp}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Plug className="w-3.5 h-3.5" />
                    Connect Agent (MCP)
                  </button>
                  <button
                    type="button"
                    onClick={onOpenAddNode}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    Add Memory Node
                  </button>
                </div>

                <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Want to explore an optional sample workspace first?
                  </span>
                  <button
                    type="button"
                    onClick={onOpenTemplates}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Browse Sample Templates
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No graph nodes visible in this identity scope or filter.
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                Reset canvas filters or check whether org-shared invariants are included.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setActiveType('all');
                  setPinnedOnly(false);
                  setShowSuperseded(true);
                }}
                className="mt-4 px-4 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
              >
                Reset Canvas Filters
              </button>
            </div>
          )
        ) : (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            className="w-full h-full cursor-grab active:cursor-grabbing"
            onPointerDown={handleSvgPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onWheel={handleWheel}
            role="img"
            aria-label="Project knowledge graph visualization"
          >
            <defs>
              <pattern id="anchor-grid" width="32" height="32" patternUnits="userSpaceOnUse">
                <circle cx="1" cy="1" r="1" fill={isDark ? '#1E293B' : '#CBD5E1'} opacity="0.7" />
              </pattern>
              <marker
                id="arrow-default"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={isDark ? '#475569' : '#94A3B8'} />
              </marker>
              <marker
                id="arrow-active"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#2563EB" />
              </marker>
              <marker
                id="arrow-supersedes"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#D97706" />
              </marker>
            </defs>

            <rect width={WIDTH} height={HEIGHT} fill="url(#anchor-grid)" />

            <g transform={`translate(${transform.x}, ${transform.y}) scale(${transform.scale})`}>
              {/* Directed Edges */}
              {visibleEdges.map((edge) => {
                const src = positions[edge.sourceId];
                const tgt = positions[edge.targetId];
                if (!src || !tgt) return null;

                const isSupersedes = edge.relation === 'SUPERSEDES';
                const isHighlighted =
                  focusNodeId !== null &&
                  (edge.sourceId === focusNodeId || edge.targetId === focusNodeId);
                const isDimmed = focusNodeId !== null && !isHighlighted;

                const dx = tgt.x - src.x;
                const dy = tgt.y - src.y;
                const dist = Math.sqrt(dx * dx + dy * dy) || 1;
                const padStart = 54;
                const padEnd = 62;
                const x1 = src.x + (dx / dist) * Math.min(padStart, dist * 0.32);
                const y1 = src.y + (dy / dist) * Math.min(padStart, dist * 0.32);
                const x2 = tgt.x - (dx / dist) * Math.min(padEnd, dist * 0.38);
                const y2 = tgt.y - (dy / dist) * Math.min(padEnd, dist * 0.38);
                const midX = (x1 + x2) / 2;
                const midY = (y1 + y2) / 2;

                return (
                  <g key={edge.id} style={{ opacity: isDimmed ? 0.16 : 1, transition: 'opacity 150ms ease' }}>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={
                        isSupersedes
                          ? '#D97706'
                          : isHighlighted
                            ? '#2563EB'
                            : isDark
                              ? '#334155'
                              : '#CBD5E1'
                      }
                      strokeWidth={isHighlighted || isSupersedes ? 1.9 : 1.35}
                      strokeDasharray={isSupersedes ? '5 4' : undefined}
                      markerEnd={
                        isSupersedes
                          ? 'url(#arrow-supersedes)'
                          : isHighlighted
                            ? 'url(#arrow-active)'
                            : 'url(#arrow-default)'
                      }
                    />
                    {(isHighlighted || isSupersedes) && (
                      <g transform={`translate(${midX}, ${midY})`}>
                        <rect
                          x={-44}
                          y={-9}
                          width={88}
                          height={18}
                          rx={4}
                          fill={isDark ? '#0F172A' : '#FFFFFF'}
                          stroke={isSupersedes ? '#D97706' : '#2563EB'}
                          strokeWidth={0.85}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize="8.5"
                          fontFamily="JetBrains Mono, monospace"
                          fontWeight="600"
                          fill={isSupersedes ? '#D97706' : isDark ? '#93C5FD' : '#1D4ED8'}
                        >
                          {edge.relation}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Graph Nodes */}
              {visibleNodes.map((node) => {
                const pos = positions[node.id];
                if (!pos) return null;

                const meta = NODE_TYPE_META[node.type];
                const isSelected = selectedNodeId === node.id;
                const isConnected = !connectedIds || connectedIds.has(node.id);
                const isStale = node.status !== 'current';
                const deg = degreeMap[node.id] ?? 0;
                const labelText =
                  node.label.length > 26 ? `${node.label.slice(0, 25)}…` : node.label;
                const syncTag =
                  node.type === 'file' && node.fileSyncStatus && node.fileSyncStatus !== 'untracked'
                    ? ` · ${node.fileSyncStatus.toUpperCase()}`
                    : '';
                const subline = `${node.userId === 'org-shared' ? 'shared' : node.userId.split('@')[0]} · ${node.agentSource}`;

                return (
                  <g
                    key={node.id}
                    data-graph-node="true"
                    transform={`translate(${pos.x - CARD_W / 2}, ${pos.y - CARD_H / 2})`}
                    style={{
                      opacity: !isConnected ? 0.22 : isStale ? 0.68 : 1,
                      cursor: 'pointer',
                      transition: 'opacity 150ms ease',
                    }}
                    onPointerDown={(e) => handleNodePointerDown(e, node.id)}
                    onMouseEnter={() => setHoveredNodeId(node.id)}
                    onMouseLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
                  >
                    {isSelected && (
                      <rect
                        x={-4}
                        y={-4}
                        width={CARD_W + 8}
                        height={CARD_H + 8}
                        rx={10}
                        fill="none"
                        stroke="#2563EB"
                        strokeWidth={2}
                      />
                    )}

                    <rect
                      width={CARD_W}
                      height={CARD_H}
                      rx={7}
                      fill={isStale ? (isDark ? '#18181B' : '#F8FAFC') : isDark ? meta.fillDark : meta.fillLight}
                      stroke={isSelected ? '#2563EB' : isStale ? '#D97706' : meta.stroke}
                      strokeWidth={isSelected ? 1.8 : 1.15}
                      strokeDasharray={isStale ? '4 3' : undefined}
                    />

                    <text
                      x={10}
                      y={16}
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                      fontWeight="600"
                      fill={isStale ? '#D97706' : meta.stroke}
                    >
                      {isStale ? `${meta.short} · EXCLUDED` : `${meta.short}${syncTag}`}
                    </text>

                    <text
                      x={CARD_W - 10}
                      y={16}
                      textAnchor="end"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                      fill={isDark ? '#94A3B8' : '#64748B'}
                    >
                      {node.pinned ? `PIN · ${deg}L` : `${deg}L`}
                    </text>

                    <text
                      x={10}
                      y={37}
                      fontSize="11.5"
                      fontFamily="Public Sans, sans-serif"
                      fontWeight="600"
                      textDecoration={isStale ? 'line-through' : undefined}
                      fill={isDark ? '#F1F5F9' : '#0F172A'}
                    >
                      {labelText}
                    </text>

                    <text
                      x={10}
                      y={52}
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                      fill={isDark ? '#94A3B8' : '#64748B'}
                    >
                      {subline.slice(0, 30)}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {/* Full Untruncated Hover Preview Card */}
        {hoveredNode && (
          <div className="pointer-events-none absolute top-3 left-4 max-w-md px-3.5 py-2.5 rounded-md bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-sm text-xs">
            <div className="flex items-center gap-2 font-mono text-[10px] text-slate-500 dark:text-slate-400">
              <span className={`font-semibold ${NODE_TYPE_META[hoveredNode.type].textClass}`}>
                {NODE_TYPE_META[hoveredNode.type].short}
              </span>
              <span>{hoveredNode.id}</span>
              <span>·</span>
              <span>{hoveredNode.userId}</span>
              {hoveredNode.status !== 'current' && (
                <>
                  <span>·</span>
                  <span className="text-amber-600 dark:text-amber-400 font-semibold">
                    SUPERSEDED (EXCLUDED)
                  </span>
                </>
              )}
            </div>
            <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100 leading-snug">
              {hoveredNode.label}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
              {hoveredNode.summary}
            </div>
            {hoveredNode.filePath && (
              <div className="mt-1 font-mono text-[10px] text-teal-700 dark:text-teal-400">
                {hoveredNode.filePath} ({hoveredNode.fileSyncStatus ?? 'untracked'})
              </div>
            )}
          </div>
        )}

        {/* Bottom-Left Scope & Visual Legend Bar */}
        <div className="absolute bottom-3 left-4 flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 rounded-md bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 backdrop-blur-xs">
          <span className="tabular-nums font-mono text-slate-800 dark:text-slate-200">
            {visibleNodes.length} shown ({currentCount} current + {supersededTotal} stale) · {visibleEdges.length} edges
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>
          <span className="font-mono">
            Scope: {activeUserScope === 'all' ? 'Admin Cross-Scope Audit' : activeUserScope}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>
          <span>Solid = active · Dashed amber = superseded (excluded from assembly)</span>
        </div>

        {/* Bottom-Right Zoom Controls */}
        <div className="absolute bottom-3 right-4 flex items-center gap-1 p-1 rounded-md bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() =>
              setTransform((p) => ({ ...p, scale: Math.min(2.2, Number((p.scale * 1.15).toFixed(2))) }))
            }
            title="Zoom in"
            aria-label="Zoom in"
            className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <span className="px-1.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
            {Math.round(transform.scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() =>
              setTransform((p) => ({ ...p, scale: Math.max(0.45, Number((p.scale * 0.87).toFixed(2))) }))
            }
            title="Zoom out"
            aria-label="Zoom out"
            className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={resetView}
            title="Reset layout and zoom"
            aria-label="Reset layout and zoom"
            className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
