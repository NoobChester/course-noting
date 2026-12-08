"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  GitBranch,
  Maximize2,
  Network,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut
} from "lucide-react";
import { Concept, QuestionMeta } from "@/lib/types";
import {
  ConceptChainNode,
  ConceptSortMode,
  extractConceptChapter
} from "@/lib/concept-sort";

interface ConceptGraphModalProps {
  onClose: () => void;
  concepts: Concept[];
  questions: QuestionMeta[];
  chainIndex: Map<string, ConceptChainNode>;
  initialSlug: string;
  courseCode: string;
  sortMode: ConceptSortMode;
  onSelectConcept: (slug: string) => void;
}

const NODE_W = 228;
const NODE_H = 86;
const COL_GAP = 72;
const ROW_GAP = 20;
const PAD_X = 32;
const PAD_Y = 28;

function wrapTitle(title: string, maxChars = 27): string[] {
  const words = title.trim().split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (word.length > maxChars) {
        current = `${word.slice(0, maxChars - 1)}…`;
      } else {
        current = word;
      }
      if (lines.length === 1 && current) {
        // Reserve second line; remaining words get truncated below
        continue;
      }
    }
  }
  if (current) lines.push(current);

  if (lines.length > 2) {
    const second = lines[1];
    lines[1] = second.length >= maxChars ? `${second.slice(0, maxChars - 1)}…` : `${second}…`;
    return lines.slice(0, 2);
  }
  return lines;
}

export function ConceptGraphModal({
  onClose,
  concepts,
  questions,
  chainIndex,
  initialSlug,
  courseCode,
  sortMode,
  onSelectConcept
}: ConceptGraphModalProps) {
  const [focusedSlug, setFocusedSlug] = useState<string>(
    initialSlug || concepts[0]?.slug || ""
  );
  const [hoveredSlug, setHoveredSlug] = useState<string | null>(null);
  const [scope, setScope] = useState<"full" | "chain">("full");
  const [zoom, setZoom] = useState<number>(1);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const conceptMap = useMemo(() => {
    const map = new Map<string, Concept>();
    for (const c of concepts) map.set(c.slug, c);
    return map;
  }, [concepts]);

  const questionsBySlug = useMemo(() => {
    const map = new Map<string, QuestionMeta[]>();
    for (const q of questions) {
      for (const slug of q.concepts || []) {
        const list = map.get(slug);
        if (list) list.push(q);
        else map.set(slug, [q]);
      }
    }
    return map;
  }, [questions]);

  const activeHighlightSlug = hoveredSlug || focusedSlug;
  const activeNode = chainIndex.get(activeHighlightSlug);
  const focusedConcept = conceptMap.get(focusedSlug) || concepts[0] || null;
  const focusedChain = focusedConcept ? chainIndex.get(focusedConcept.slug) : undefined;

  const visibleConcepts = useMemo(() => {
    if (scope === "full" || !focusedChain) return concepts;
    const keep = new Set<string>([
      focusedChain.slug,
      ...focusedChain.ancestors,
      ...focusedChain.descendants
    ]);
    return concepts.filter((c) => keep.has(c.slug));
  }, [concepts, scope, focusedChain]);

  const layout = useMemo(() => {
    const visibleSet = new Set(visibleConcepts.map((c) => c.slug));
    const layerValues = Array.from(
      new Set(visibleConcepts.map((c) => chainIndex.get(c.slug)?.layer ?? 0))
    ).sort((a, b) => a - b);

    const colIndexByLayer = new Map<number, number>();
    layerValues.forEach((layer, idx) => colIndexByLayer.set(layer, idx));

    const columns = new Map<number, Concept[]>();
    for (const c of visibleConcepts) {
      const col = colIndexByLayer.get(chainIndex.get(c.slug)?.layer ?? 0) ?? 0;
      const list = columns.get(col);
      if (list) list.push(c);
      else columns.set(col, [c]);
    }

    const numCols = Math.max(1, layerValues.length);
    let maxRows = 1;
    for (const list of columns.values()) {
      if (list.length > maxRows) maxRows = list.length;
    }

    const contentHeight = maxRows * NODE_H + (maxRows - 1) * ROW_GAP;
    const width = PAD_X * 2 + numCols * NODE_W + (numCols - 1) * COL_GAP;
    const height = PAD_Y * 2 + contentHeight;

    const positions = new Map<string, { x: number; y: number }>();
    for (const [colIdx, list] of columns.entries()) {
      const colHeight = list.length * NODE_H + (list.length - 1) * ROW_GAP;
      const startY = PAD_Y + Math.max(0, (contentHeight - colHeight) / 2);
      const x = PAD_X + colIdx * (NODE_W + COL_GAP);
      list.forEach((c, rowIdx) => {
        positions.set(c.slug, {
          x,
          y: startY + rowIdx * (NODE_H + ROW_GAP)
        });
      });
    }

    const edges: Array<{ from: string; to: string }> = [];
    for (const c of visibleConcepts) {
      const node = chainIndex.get(c.slug);
      for (const pre of node?.directPrereqs || []) {
        if (visibleSet.has(pre)) {
          edges.push({ from: pre, to: c.slug });
        }
      }
    }

    return { width, height, positions, edges, numCols };
  }, [visibleConcepts, chainIndex]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${courseCode} Concept Dependency Graph`}
    >
      <div
        className="w-full max-w-6xl h-[88vh] bg-zinc-950 border border-zinc-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-zinc-900/90 border-b border-zinc-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600/20 border border-indigo-500/30 text-indigo-400 flex items-center justify-center shrink-0">
              <Network className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                {courseCode} Concept Dependency Graph
              </h2>
              <p className="text-[11px] text-zinc-400 truncate">
                Ordered by {sortMode === "chapter" ? "Chapter" : "Chronological"} progression •{" "}
                {visibleConcepts.length} concept{visibleConcepts.length === 1 ? "" : "s"} •{" "}
                {layout.edges.length} prerequisite link{layout.edges.length === 1 ? "" : "s"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Scope Toggle */}
            <div className="inline-flex p-0.5 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setScope("full")}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                  scope === "full"
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Full Graph ({concepts.length})
              </button>
              <button
                type="button"
                onClick={() => setScope("chain")}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                  scope === "chain"
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Focused Chain
              </button>
            </div>

            {/* Zoom Controls */}
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-300">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))}
                className="p-1.5 rounded hover:bg-zinc-800 transition cursor-pointer"
                title="Zoom out"
                aria-label="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 text-[11px] font-mono text-zinc-400 min-w-[44px] text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.15).toFixed(2))))}
                className="p-1.5 rounded hover:bg-zinc-800 transition cursor-pointer"
                title="Zoom in"
                aria-label="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="p-1.5 rounded hover:bg-zinc-800 transition cursor-pointer"
                title="Reset zoom"
                aria-label="Reset zoom"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
              aria-label="Close dependency graph"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Legend Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2 bg-zinc-900/40 border-b border-zinc-800/80 text-[11px] text-zinc-400">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
              <span>Prerequisite Chain (Upstream)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-indigo-400" />
              <span>Selected Concept</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
              <span>Unlocked Next (Downstream)</span>
            </span>
          </div>
          <span className="text-zinc-500 hidden sm:inline">
            Click a node to inspect its chain • Arrows point prerequisite → dependent
          </span>
        </div>

        {/* Scrollable SVG Canvas */}
        <div className="flex-1 overflow-auto bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:20px_20px] p-2">
          <svg
            width={Math.round(layout.width * zoom)}
            height={Math.round(layout.height * zoom)}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="block select-none"
          >
            <defs>
              <marker
                id="arrow-muted"
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#52525b" />
              </marker>
              <marker
                id="arrow-prereq"
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#f59e0b" />
              </marker>
              <marker
                id="arrow-unlock"
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#10b981" />
              </marker>
            </defs>

            {/* Edges */}
            <g>
              {layout.edges.map(({ from, to }) => {
                const src = layout.positions.get(from);
                const dst = layout.positions.get(to);
                if (!src || !dst) return null;

                const x1 = src.x + NODE_W;
                const y1 = src.y + NODE_H / 2;
                const x2 = dst.x;
                const y2 = dst.y + NODE_H / 2;
                const dx = Math.max(36, Math.abs(x2 - x1) * 0.5);
                const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

                const isUpstreamEdge =
                  activeNode &&
                  (to === activeNode.slug || activeNode.ancestors.has(to)) &&
                  activeNode.ancestors.has(from);
                const isDownstreamEdge =
                  activeNode &&
                  (from === activeNode.slug || activeNode.descendants.has(from)) &&
                  activeNode.descendants.has(to);

                let stroke = "#3f3f46";
                let strokeWidth = 1.5;
                let opacity = activeNode ? 0.3 : 0.7;
                let marker = "url(#arrow-muted)";

                if (isUpstreamEdge) {
                  stroke = "#f59e0b";
                  strokeWidth = 2.4;
                  opacity = 0.95;
                  marker = "url(#arrow-prereq)";
                } else if (isDownstreamEdge) {
                  stroke = "#10b981";
                  strokeWidth = 2.4;
                  opacity = 0.95;
                  marker = "url(#arrow-unlock)";
                }

                return (
                  <path
                    key={`${from}->${to}`}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={strokeWidth}
                    opacity={opacity}
                    markerEnd={marker}
                  />
                );
              })}
            </g>

            {/* Nodes */}
            <g>
              {visibleConcepts.map((c) => {
                const pos = layout.positions.get(c.slug);
                if (!pos) return null;

                const nodeInfo = chainIndex.get(c.slug);
                const isFocused = c.slug === activeHighlightSlug;
                const isAncestor = activeNode?.ancestors.has(c.slug) ?? false;
                const isDescendant = activeNode?.descendants.has(c.slug) ?? false;
                const isRelated = isFocused || isAncestor || isDescendant;

                let fill = "#18181b";
                let stroke = "#3f3f46";
                let badgeColor = "#a1a1aa";
                let opacity = activeNode && !isRelated ? 0.35 : 1;

                if (isFocused) {
                  fill = "#1e1b4b";
                  stroke = "#818cf8";
                  badgeColor = "#a5b4fc";
                  opacity = 1;
                } else if (isAncestor) {
                  fill = "#271b0c";
                  stroke = "#f59e0b";
                  badgeColor = "#fcd34d";
                  opacity = 1;
                } else if (isDescendant) {
                  fill = "#07261c";
                  stroke = "#10b981";
                  badgeColor = "#6ee7b7";
                  opacity = 1;
                }

                const derivedCh = extractConceptChapter(c, questionsBySlug.get(c.slug));
                const metaParts: string[] = [];
                if (derivedCh !== undefined) metaParts.push(`Ch ${derivedCh}`);
                if (c.week > 0) metaParts.push(`W${c.week}`);
                const metaLabel =
                  metaParts.length > 0 ? metaParts.join(" • ") : c.category || "Concept";
                const qCount = c.linkedQuestionIds?.length || 0;
                const titleLines = wrapTitle(c.title, 26);

                const prereqCount = nodeInfo?.directPrereqs.length || 0;
                const unlockCount = nodeInfo?.directDependents.length || 0;

                return (
                  <g
                    key={c.slug}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    opacity={opacity}
                    onClick={() => setFocusedSlug(c.slug)}
                    onDoubleClick={() => {
                      onSelectConcept(c.slug);
                      onClose();
                    }}
                    onMouseEnter={() => setHoveredSlug(c.slug)}
                    onMouseLeave={() => setHoveredSlug(null)}
                    className="cursor-pointer"
                  >
                    <title>{`${c.title}\n${c.summary || ""}`}</title>
                    <rect
                      width={NODE_W}
                      height={NODE_H}
                      rx={12}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={isFocused ? 2.2 : 1.4}
                    />
                    <text
                      x={12}
                      y={20}
                      fontSize={10}
                      fontWeight={700}
                      fill={badgeColor}
                      fontFamily="ui-sans-serif, system-ui, sans-serif"
                    >
                      {metaLabel}
                    </text>
                    {qCount > 0 && (
                      <text
                        x={NODE_W - 12}
                        y={20}
                        textAnchor="end"
                        fontSize={10}
                        fontWeight={600}
                        fill="#a1a1aa"
                        fontFamily="ui-monospace, monospace"
                      >
                        {qCount} Q
                      </text>
                    )}

                    <text
                      x={12}
                      y={38}
                      fontSize={12}
                      fontWeight={700}
                      fill="#f4f4f5"
                      fontFamily="ui-sans-serif, system-ui, sans-serif"
                    >
                      {titleLines.map((line, i) => (
                        <tspan key={i} x={12} dy={i === 0 ? 0 : 15}>
                          {line}
                        </tspan>
                      ))}
                    </text>

                    <text
                      x={12}
                      y={NODE_H - 10}
                      fontSize={9.5}
                      fill="#a1a1aa"
                      fontFamily="ui-sans-serif, system-ui, sans-serif"
                    >
                      {prereqCount > 0 || unlockCount > 0
                        ? `← ${prereqCount} prereq  •  ${unlockCount} unlock${unlockCount === 1 ? "" : "s"} →`
                        : "Foundational (no prerequisites)"}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>

        {/* Selected Node Inspector Footer */}
        {focusedConcept && (
          <div className="px-5 py-3.5 bg-zinc-900/90 border-t border-zinc-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded bg-indigo-950 text-indigo-300 border border-indigo-800/70">
                  <GitBranch className="w-3 h-3" />
                  Depth {(focusedChain?.layer ?? 0) + 1}
                </span>
                <span className="text-xs sm:text-sm font-bold text-white truncate">
                  {focusedConcept.title}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="text-amber-300/90 font-semibold">
                  Prereqs ({focusedChain?.directPrereqs.length || 0}):
                </span>
                {focusedChain && focusedChain.directPrereqs.length > 0 ? (
                  focusedChain.directPrereqs.map((pre) => (
                    <button
                      key={pre}
                      type="button"
                      onClick={() => setFocusedSlug(pre)}
                      className="px-2 py-0.5 rounded bg-amber-950/50 border border-amber-800/60 text-amber-200 hover:border-amber-500 transition cursor-pointer"
                    >
                      {conceptMap.get(pre)?.title || pre}
                    </button>
                  ))
                ) : (
                  <span className="text-zinc-500">None</span>
                )}

                <span className="text-zinc-700">|</span>

                <span className="text-emerald-300/90 font-semibold">
                  Unlocks ({focusedChain?.directDependents.length || 0}):
                </span>
                {focusedChain && focusedChain.directDependents.length > 0 ? (
                  focusedChain.directDependents.map((dep) => (
                    <button
                      key={dep}
                      type="button"
                      onClick={() => setFocusedSlug(dep)}
                      className="px-2 py-0.5 rounded bg-emerald-950/50 border border-emerald-800/60 text-emerald-200 hover:border-emerald-500 transition cursor-pointer"
                    >
                      {conceptMap.get(dep)?.title || dep}
                    </button>
                  ))
                ) : (
                  <span className="text-zinc-500">Capstone</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {scope === "chain" && (
                <button
                  type="button"
                  onClick={() => setScope("full")}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 transition cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Show All</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onSelectConcept(focusedConcept.slug);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition cursor-pointer"
              >
                <span>Open in Reader</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
