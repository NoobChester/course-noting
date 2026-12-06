"use client";

import React, { useRef, useState } from "react";
import { Columns, Eye, Edit3, Sigma } from "lucide-react";
import { COURSE_CONFIG } from "@/course.config";
import { MathRenderer } from "./MathRenderer";

interface SplitEditorProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minHeight?: string;
  defaultShowMathToolbar?: boolean;
}

export function SplitEditor({
  value,
  onChange,
  placeholder = "Draft your answer, notes, or STAR response (Markdown + optional LaTeX $...$)...",
  minHeight = "280px",
  defaultShowMathToolbar = false
}: SplitEditorProps) {
  const [viewMode, setViewMode] = useState<"edit" | "split" | "preview">("split");
  const [showMathToolbar, setShowMathToolbar] = useState(defaultShowMathToolbar);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleInsert = (textToInsert: string) => {
    const textarea = textareaRef.current;
    if (!textarea) {
      onChange(value ? `${value}\n${textToInsert}` : textToInsert);
      return;
    }

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const next = value.substring(0, start) + textToInsert + value.substring(end);
    onChange(next);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + textToInsert.length, start + textToInsert.length);
    }, 0);
  };

  return (
    <div className="flex flex-col border border-zinc-800 rounded-xl overflow-hidden bg-zinc-950">
      {/* Editor Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-zinc-900/90 border-b border-zinc-800 text-xs">
        <div className="flex items-center gap-1 bg-zinc-950 p-0.5 rounded-lg border border-zinc-800">
          <button
            type="button"
            onClick={() => setViewMode("edit")}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md transition cursor-pointer ${
              viewMode === "edit"
                ? "bg-indigo-600 text-white font-semibold"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>Write</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("split")}
            className={`hidden sm:flex items-center gap-1 px-2.5 py-1 rounded-md transition cursor-pointer ${
              viewMode === "split"
                ? "bg-indigo-600 text-white font-semibold"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Columns className="w-3.5 h-3.5" />
            <span>Split</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("preview")}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md transition cursor-pointer ${
              viewMode === "preview"
                ? "bg-indigo-600 text-white font-semibold"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowMathToolbar((v) => !v)}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition cursor-pointer ${
            showMathToolbar
              ? "bg-indigo-950/80 border-indigo-500/50 text-indigo-200"
              : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <Sigma className="w-3.5 h-3.5" />
          <span>{showMathToolbar ? "Hide LaTeX Bar" : "LaTeX Snippets"}</span>
        </button>
      </div>

      {/* Collapsible LaTeX Snippet Toolbar */}
      {showMathToolbar && viewMode !== "preview" && (
        <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 bg-zinc-900/60 border-b border-zinc-800 text-xs">
          {COURSE_CONFIG.customSnippets.map((snippet) => (
            <button
              key={snippet.label}
              type="button"
              onClick={() => handleInsert(`$${snippet.template}$`)}
              title={`Insert ${snippet.template}`}
              className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-indigo-600 text-zinc-200 hover:text-white transition font-mono border border-zinc-700/60 cursor-pointer"
            >
              {snippet.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => handleInsert("$$\n\n$$")}
            className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-indigo-600 text-indigo-300 hover:text-white transition font-mono border border-zinc-700/60 cursor-pointer font-semibold"
            title="Insert Display Math Block"
          >
            $$ Block $$
          </button>
        </div>
      )}

      {/* Editor Body */}
      <div
        className={`grid ${viewMode === "split" ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"} divide-y sm:divide-y-0 sm:divide-x divide-zinc-800`}
        style={{ minHeight }}
      >
        {(viewMode === "edit" || viewMode === "split") && (
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className="w-full h-full min-h-[260px] p-4 bg-transparent text-zinc-100 font-mono text-xs sm:text-sm focus:outline-none resize-y leading-relaxed"
          />
        )}

        {(viewMode === "preview" || viewMode === "split") && (
          <div className="p-4 overflow-y-auto bg-zinc-950/60 max-h-[520px]">
            {value.trim() ? (
              <MathRenderer content={value} />
            ) : (
              <div className="h-full min-h-[180px] flex items-center justify-center text-xs text-zinc-500 italic">
                Live preview will appear here...
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
