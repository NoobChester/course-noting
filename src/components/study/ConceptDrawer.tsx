"use client";

import React, { useState } from "react";
import Link from "next/link";
import { X, BookOpen, ExternalLink, Sparkles } from "lucide-react";
import { Concept } from "@/lib/types";
import { MathRenderer } from "./MathRenderer";

interface ConceptDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  concepts: Concept[];
  courseId: string;
  initialSlug?: string;
}

export function ConceptDrawer({
  isOpen,
  onClose,
  concepts,
  courseId,
  initialSlug
}: ConceptDrawerProps) {
  const [selectedSlug, setSelectedSlug] = useState<string>(initialSlug || "");

  if (!isOpen) return null;

  const current =
    concepts.find((c) => c.slug === selectedSlug) ||
    concepts.find((c) => c.slug === initialSlug) ||
    concepts[0];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-zinc-950 border-l border-zinc-800 h-full flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-zinc-900/90">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-600/20 text-indigo-400 flex items-center justify-center border border-indigo-500/30">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-zinc-100">Concept Quick Peek</h2>
              <p className="text-[11px] text-zinc-400">Reference without losing your place</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
            aria-label="Close concept drawer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        {concepts.length > 1 && (
          <div className="flex items-center gap-1.5 px-5 py-2.5 bg-zinc-900/50 border-b border-zinc-800 overflow-x-auto text-xs">
            {concepts.map((c) => (
              <button
                key={c.slug}
                type="button"
                onClick={() => setSelectedSlug(c.slug)}
                className={`px-3 py-1.5 rounded-lg whitespace-nowrap cursor-pointer transition font-medium ${
                  current?.slug === c.slug
                    ? "bg-indigo-600 text-white"
                    : "bg-zinc-800/80 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {c.title}
              </button>
            ))}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {current ? (
            <>
              <div className="flex items-start justify-between gap-3 border-b border-zinc-800 pb-3.5">
                <div>
                  <div className="text-[11px] font-semibold text-indigo-400 uppercase tracking-wider">
                    {current.week > 0 ? `Week ${current.week} • ` : ""}
                    {current.category}
                  </div>
                  <h3 className="text-lg font-bold text-zinc-100 mt-0.5">{current.title}</h3>
                </div>
                <Link
                  href={`/concepts?course=${encodeURIComponent(courseId)}&slug=${encodeURIComponent(current.slug)}`}
                  onClick={onClose}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium flex items-center gap-1 shrink-0 transition"
                >
                  <span>Open Full</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </div>

              {current.summary && (
                <div className="p-3.5 bg-indigo-950/40 border border-indigo-900/60 rounded-xl text-xs text-indigo-200 flex items-start gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold text-indigo-300">Summary: </span>
                    <MathRenderer content={current.summary} className="inline text-xs" />
                  </div>
                </div>
              )}

              <MathRenderer content={current.content} />
            </>
          ) : (
            <div className="py-16 text-center text-sm text-zinc-500">
              No linked concept notes found for this question yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
