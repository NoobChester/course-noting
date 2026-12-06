"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Search, X, Clock } from "lucide-react";
import {
  ALL_EMOJIS,
  EMOJI_CATEGORIES,
  EMOJI_NAME_MAP,
  EmojiItem
} from "@/lib/emoji-catalog";

const RECENT_STORAGE_KEY = "cn_recent_symbols";
const MAX_RECENT_SYMBOLS = 16;

function readRecentSymbols(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is string => typeof s === "string" && s.trim().length > 0).slice(0, MAX_RECENT_SYMBOLS);
  } catch {
    return [];
  }
}

function saveRecentSymbol(symbol: string): string[] {
  const clean = symbol.trim();
  if (!clean || typeof window === "undefined") return [];
  const next = [clean, ...readRecentSymbols().filter((s) => s !== clean)].slice(0, MAX_RECENT_SYMBOLS);
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore localStorage quota/privacy errors
  }
  return next;
}

export interface EmojiSymbolPickerProps {
  value: string;
  onChange: (symbol: string) => void;
  disabled?: boolean;
  align?: "left" | "right";
  placeholder?: string;
  triggerClassName?: string;
  ariaLabel?: string;
}

/**
 * Social-media-style dropdown emoji & course symbol picker with category tabs,
 * live keyword search, recently used history, hover preview, and custom fallback.
 */
export function EmojiSymbolPicker({
  value,
  onChange,
  disabled = false,
  align = "right",
  placeholder = "📚",
  triggerClassName = "",
  ariaLabel = "Choose course symbol"
}: EmojiSymbolPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<string>(EMOJI_CATEGORIES[0].id);
  const [recentSymbols, setRecentSymbols] = useState<string[]>([]);
  const [hoveredItem, setHoveredItem] = useState<EmojiItem | null>(null);
  const [customDraft, setCustomDraft] = useState(value);

  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const displaySymbol = value.trim() || placeholder;

  const filteredEmojis = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return ALL_EMOJIS.filter(
      (item) =>
        item.symbol.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.toLowerCase().includes(q))
    );
  }, [query]);

  // Close on outside click or Escape key
  useEffect(() => {
    if (!isOpen) return;

    const handleMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen]);

  const toggleOpen = () => {
    if (disabled) return;
    if (!isOpen) {
      const recent = readRecentSymbols();
      setRecentSymbols(recent);
      setQuery("");
      setHoveredItem(null);
      setCustomDraft(value);
      setActiveTab(recent.length > 0 ? "recent" : EMOJI_CATEGORIES[0].id);
      setIsOpen(true);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    } else {
      setIsOpen(false);
    }
  };

  const handleSelect = (symbol: string) => {
    const clean = symbol.trim();
    if (!clean) return;
    onChange(clean);
    setCustomDraft(clean);
    setRecentSymbols(saveRecentSymbol(clean));
    setIsOpen(false);
  };

  const handleTabClick = (tabId: string) => {
    setActiveTab(tabId);
    const jumpToSection = () => {
      const targetEl = sectionRefs.current[tabId];
      const container = scrollContainerRef.current;
      if (targetEl && container) {
        container.scrollTop = targetEl.offsetTop - 8;
      }
    };

    if (query) {
      setQuery("");
      requestAnimationFrame(jumpToSection);
    } else {
      jumpToSection();
    }
  };

  const handleGridScroll = () => {
    const container = scrollContainerRef.current;
    if (!container || query.trim()) return;
    const scrollTop = container.scrollTop + 24;
    const orderedIds = [
      ...(recentSymbols.length > 0 ? ["recent"] : []),
      ...EMOJI_CATEGORIES.map((c) => c.id)
    ];

    let current = orderedIds[0];
    for (const id of orderedIds) {
      const el = sectionRefs.current[id];
      if (el && el.offsetTop <= scrollTop) {
        current = id;
      }
    }
    if (current && current !== activeTab) {
      setActiveTab(current);
    }
  };

  const handleApplyCustom = () => {
    const clean = customDraft.trim();
    if (!clean) return;
    handleSelect(clean);
  };

  const previewSymbol = hoveredItem ? hoveredItem.symbol : displaySymbol;
  const previewLabel = hoveredItem
    ? hoveredItem.name
    : EMOJI_NAME_MAP[displaySymbol] || "Custom Symbol";

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={toggleOpen}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        className={`w-full h-[42px] px-3 bg-zinc-900 border rounded-xl text-sm text-zinc-100 flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          isOpen
            ? "border-indigo-500 ring-2 ring-indigo-500/20"
            : "border-zinc-800 hover:border-zinc-700 focus:outline-none focus:border-indigo-500"
        } ${triggerClassName}`}
      >
        <span className="text-lg leading-none select-none truncate max-w-[3.25rem]">
          {displaySymbol}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform duration-150 ${
            isOpen ? "rotate-180 text-indigo-400" : ""
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Emoji picker"
          className={`absolute top-full mt-2 w-72 sm:w-80 rounded-2xl bg-zinc-900 border border-zinc-700/90 shadow-2xl z-50 overflow-hidden animate-in fade-in duration-150 ${
            align === "right" ? "left-0 sm:left-auto sm:right-0" : "left-0"
          }`}
        >
          {/* Search Bar */}
          <div className="p-2.5 border-b border-zinc-800 bg-zinc-950/60">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (filteredEmojis && filteredEmojis.length > 0) {
                      handleSelect(filteredEmojis[0].symbol);
                    }
                  }
                }}
                placeholder="Search emojis (e.g. book, math, rocket)..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear emoji search"
                  className="absolute right-2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Category Tabs */}
          <div className="flex items-center gap-0.5 px-2 py-1.5 border-b border-zinc-800 bg-zinc-900/95 overflow-x-auto">
            {recentSymbols.length > 0 && (
              <button
                type="button"
                onClick={() => handleTabClick("recent")}
                title="Recently Used"
                className={`p-1.5 rounded-lg text-sm leading-none transition cursor-pointer shrink-0 flex items-center justify-center ${
                  activeTab === "recent" && !query
                    ? "bg-indigo-600/25 text-indigo-300 ring-1 ring-indigo-500/40"
                    : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                }`}
              >
                <Clock className="w-4 h-4" />
              </button>
            )}
            {EMOJI_CATEGORIES.map((cat) => {
              const isSelected = activeTab === cat.id && !query;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => handleTabClick(cat.id)}
                  title={cat.label}
                  className={`px-2 py-1.5 rounded-lg text-sm leading-none transition cursor-pointer shrink-0 ${
                    isSelected
                      ? "bg-indigo-600/25 text-white ring-1 ring-indigo-500/40"
                      : "text-zinc-300 hover:bg-zinc-800"
                  }`}
                >
                  {cat.icon}
                </button>
              );
            })}
          </div>

          {/* Emoji Grid */}
          <div
            ref={scrollContainerRef}
            onScroll={handleGridScroll}
            className="relative max-h-56 overflow-y-auto p-2.5 space-y-3 bg-zinc-900"
          >
            {filteredEmojis ? (
              filteredEmojis.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-500">
                  No emojis match &ldquo;{query.trim()}&rdquo;.
                  <div className="text-[11px] text-zinc-600 mt-1">
                    Try another keyword or enter a custom symbol below.
                  </div>
                </div>
              ) : (
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5 px-1">
                    Results ({filteredEmojis.length})
                  </div>
                  <div className="grid grid-cols-8 gap-1">
                    {filteredEmojis.map((item) => {
                      const active = value === item.symbol;
                      return (
                        <button
                          key={`${item.name}-${item.symbol}`}
                          type="button"
                          onClick={() => handleSelect(item.symbol)}
                          onMouseEnter={() => setHoveredItem(item)}
                          onMouseLeave={() => setHoveredItem(null)}
                          title={item.name}
                          className={`h-8 w-full rounded-lg flex items-center justify-center text-base transition cursor-pointer ${
                            active
                              ? "bg-indigo-600/30 ring-1 ring-indigo-500"
                              : "hover:bg-zinc-800 hover:scale-110"
                          }`}
                        >
                          {item.symbol}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )
            ) : (
              <>
                {recentSymbols.length > 0 && (
                  <div
                    ref={(el) => {
                      sectionRefs.current["recent"] = el;
                    }}
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5 px-1">
                      Recently Used
                    </div>
                    <div className="grid grid-cols-8 gap-1">
                      {recentSymbols.map((sym) => {
                        const active = value === sym;
                        const label = EMOJI_NAME_MAP[sym] || "Recent Symbol";
                        return (
                          <button
                            key={`recent-${sym}`}
                            type="button"
                            onClick={() => handleSelect(sym)}
                            onMouseEnter={() =>
                              setHoveredItem({ symbol: sym, name: label, keywords: [] })
                            }
                            onMouseLeave={() => setHoveredItem(null)}
                            title={label}
                            className={`h-8 w-full rounded-lg flex items-center justify-center text-base transition cursor-pointer ${
                              active
                                ? "bg-indigo-600/30 ring-1 ring-indigo-500"
                                : "hover:bg-zinc-800 hover:scale-110"
                            }`}
                          >
                            {sym}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {EMOJI_CATEGORIES.map((cat) => (
                  <div
                    key={cat.id}
                    ref={(el) => {
                      sectionRefs.current[cat.id] = el;
                    }}
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5 px-1">
                      {cat.label}
                    </div>
                    <div className="grid grid-cols-8 gap-1">
                      {cat.items.map((item) => {
                        const active = value === item.symbol;
                        return (
                          <button
                            key={`${cat.id}-${item.name}-${item.symbol}`}
                            type="button"
                            onClick={() => handleSelect(item.symbol)}
                            onMouseEnter={() => setHoveredItem(item)}
                            onMouseLeave={() => setHoveredItem(null)}
                            title={item.name}
                            className={`h-8 w-full rounded-lg flex items-center justify-center text-base transition cursor-pointer ${
                              active
                                ? "bg-indigo-600/30 ring-1 ring-indigo-500"
                                : "hover:bg-zinc-800 hover:scale-110"
                            }`}
                          >
                            {item.symbol}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>

          {/* Preview & Custom Symbol Footer */}
          <div className="px-3 py-2 border-t border-zinc-800 bg-zinc-950/75 space-y-2">
            <div className="flex items-center gap-2.5 min-h-[24px]">
              <span className="text-xl leading-none w-7 text-center shrink-0">
                {previewSymbol}
              </span>
              <span className="text-xs font-medium text-zinc-200 truncate">
                {previewLabel}
              </span>
            </div>

            <div className="flex items-center gap-1.5 pt-1 border-t border-zinc-800/80">
              <span className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wide shrink-0">
                Custom
              </span>
              <input
                type="text"
                maxLength={12}
                value={customDraft}
                onChange={(e) => setCustomDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleApplyCustom();
                  }
                }}
                placeholder="e.g. λ or χ(S)"
                className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 font-mono text-center focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={handleApplyCustom}
                disabled={!customDraft.trim()}
                className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-[11px] font-semibold text-zinc-200 transition cursor-pointer disabled:cursor-not-allowed shrink-0"
              >
                Use
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
