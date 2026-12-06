"use client";

import React, { useMemo } from "react";
import katex from "katex";

interface MathRendererProps {
  content: string;
  className?: string;
}

type CalloutKind = "IMPORTANT" | "WARNING" | "NOTE" | "TIP" | "CAUTION";

const CALLOUT_STYLES: Record<CalloutKind, { box: string; label: string; title: string }> = {
  IMPORTANT: {
    box: "bg-indigo-950/40 border-indigo-500/40 text-indigo-100",
    label: "text-indigo-300",
    title: "Important"
  },
  WARNING: {
    box: "bg-amber-950/35 border-amber-500/40 text-amber-100",
    label: "text-amber-300",
    title: "Watch Out"
  },
  CAUTION: {
    box: "bg-rose-950/35 border-rose-500/40 text-rose-100",
    label: "text-rose-300",
    title: "Caution"
  },
  NOTE: {
    box: "bg-sky-950/35 border-sky-500/35 text-sky-100",
    label: "text-sky-300",
    title: "Note"
  },
  TIP: {
    box: "bg-emerald-950/35 border-emerald-500/35 text-emerald-100",
    label: "text-emerald-300",
    title: "Tip"
  }
};

export function MathRenderer({ content, className = "" }: MathRendererProps) {
  const renderedElements = useMemo(() => {
    if (!content) return null;
    return parseBlocks(content, "root");
  }, [content]);

  return (
    <div className={`math-content font-sans text-sm md:text-[15px] leading-relaxed ${className}`}>
      {renderedElements}
    </div>
  );
}

function parseBlocks(markdown: string, keyPrefix: string): React.ReactNode[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const elements: React.ReactNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Empty line
    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      elements.push(<hr key={`${keyPrefix}-hr-${i}`} className="my-4 border-zinc-800" />);
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      const startIdx = i;
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      elements.push(
        <pre
          key={`${keyPrefix}-code-${startIdx}`}
          className="my-3 p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 overflow-x-auto text-xs font-mono text-zinc-200"
        >
          <code>{codeLines.join("\n")}</code>
        </pre>
      );
      continue;
    }

    // Display math $$ ... $$
    if (trimmed.startsWith("$$")) {
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        elements.push(renderDisplayMath(trimmed.slice(2, -2), `${keyPrefix}-math-${i}`));
        i++;
        continue;
      }
      const startIdx = i;
      const acc: string[] = [trimmed.slice(2)];
      i++;
      while (i < lines.length && !lines[i].trim().endsWith("$$")) {
        acc.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        acc.push(lines[i].trim().slice(0, -2));
        i++;
      }
      elements.push(renderDisplayMath(acc.join("\n"), `${keyPrefix}-math-${startIdx}`));
      continue;
    }

    // Blockquote / GitHub Alert (> [!IMPORTANT], > [!WARNING], etc.)
    if (trimmed.startsWith(">")) {
      const startIdx = i;
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }

      const alertMatch = quoteLines[0]?.match(/^\[!(IMPORTANT|WARNING|NOTE|TIP|CAUTION)\]$/i);
      if (alertMatch) {
        const kind = alertMatch[1].toUpperCase() as CalloutKind;
        const style = CALLOUT_STYLES[kind];
        const innerMd = quoteLines.slice(1).join("\n");
        elements.push(
          <div
            key={`${keyPrefix}-callout-${startIdx}`}
            className={`my-4 p-4 rounded-xl border ${style.box} space-y-1.5`}
          >
            <div className={`text-[11px] font-bold uppercase tracking-wider ${style.label}`}>
              {style.title}
            </div>
            <div className="space-y-1 text-sm">{parseBlocks(innerMd, `${keyPrefix}-cb-${startIdx}`)}</div>
          </div>
        );
      } else {
        elements.push(
          <blockquote
            key={`${keyPrefix}-quote-${startIdx}`}
            className="my-3 pl-4 border-l-2 border-indigo-500/60 text-zinc-300 space-y-1"
          >
            {parseBlocks(quoteLines.join("\n"), `${keyPrefix}-qb-${startIdx}`)}
          </blockquote>
        );
      }
      continue;
    }

    // Collapsible <details><summary>...</summary>...</details>
    if (trimmed.toLowerCase().startsWith("<details>")) {
      const startIdx = i;
      const blockLines: string[] = [];
      while (i < lines.length) {
        blockLines.push(lines[i]);
        if (lines[i].toLowerCase().includes("</details>")) {
          i++;
          break;
        }
        i++;
      }
      const joined = blockLines.join("\n");
      const summaryMatch = joined.match(/<summary>([\s\S]*?)<\/summary>/i);
      const summaryText = summaryMatch ? summaryMatch[1].trim() : "Details";
      const bodyText = joined
        .replace(/<details>/i, "")
        .replace(/<\/details>/i, "")
        .replace(/<summary>[\s\S]*?<\/summary>/i, "")
        .trim();

      elements.push(
        <details
          key={`${keyPrefix}-details-${startIdx}`}
          className="my-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5"
        >
          <summary className="cursor-pointer text-xs font-semibold text-indigo-300 select-none">
            {renderInlineMarkdownAndMath(summaryText)}
          </summary>
          <div className="mt-3 pt-3 border-t border-zinc-800/80">
            {parseBlocks(bodyText, `${keyPrefix}-det-${startIdx}`)}
          </div>
        </details>
      );
      continue;
    }

    // Markdown Table
    if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const startIdx = i;
      const headerCells = splitTableRow(lines[i]);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      elements.push(
        <div
          key={`${keyPrefix}-table-${startIdx}`}
          className="my-4 overflow-x-auto rounded-xl border border-zinc-800"
        >
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-zinc-900/90 text-zinc-200 border-b border-zinc-800">
              <tr>
                {headerCells.map((cell, ci) => (
                  <th key={ci} className="px-3.5 py-2.5 font-semibold">
                    {renderInlineMarkdownAndMath(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70 bg-zinc-950/40">
              {rows.map((row, ri) => (
                <tr key={ri} className="hover:bg-zinc-900/40">
                  {headerCells.map((_, ci) => (
                    <td key={ci} className="px-3.5 py-2 text-zinc-300 align-top">
                      {renderInlineMarkdownAndMath(row[ci] || "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    if (trimmed.startsWith("#### ")) {
      elements.push(
        <h4 key={`${keyPrefix}-h4-${i}`} className="text-sm font-bold text-zinc-100 mt-4 mb-1.5">
          {renderInlineMarkdownAndMath(trimmed.slice(5))}
        </h4>
      );
      i++;
      continue;
    }
    if (trimmed.startsWith("### ")) {
      elements.push(
        <h3 key={`${keyPrefix}-h3-${i}`} className="text-base font-bold text-indigo-300 mt-5 mb-2">
          {renderInlineMarkdownAndMath(trimmed.slice(4))}
        </h3>
      );
      i++;
      continue;
    }
    if (trimmed.startsWith("## ")) {
      elements.push(
        <h2
          key={`${keyPrefix}-h2-${i}`}
          className="text-lg font-bold text-zinc-100 mt-6 mb-2.5 border-b border-zinc-800/80 pb-1.5"
        >
          {renderInlineMarkdownAndMath(trimmed.slice(3))}
        </h2>
      );
      i++;
      continue;
    }
    if (trimmed.startsWith("# ")) {
      elements.push(
        <h1 key={`${keyPrefix}-h1-${i}`} className="text-xl font-black text-white mt-5 mb-3">
          {renderInlineMarkdownAndMath(trimmed.slice(2))}
        </h1>
      );
      i++;
      continue;
    }

    // Unordered list block
    if (/^(\*|-)\s+/.test(trimmed)) {
      const startIdx = i;
      const items: { indent: number; text: string }[] = [];
      while (i < lines.length && /^\s*(\*|-)\s+/.test(lines[i])) {
        const leadingSpaces = lines[i].match(/^(\s*)/)?.[1].length ?? 0;
        const text = lines[i].trim().replace(/^(\*|-)\s+/, "");
        items.push({ indent: leadingSpaces, text });
        i++;
      }
      elements.push(
        <ul key={`${keyPrefix}-ul-${startIdx}`} className="my-2 space-y-1.5">
          {items.map((item, idx) => (
            <li
              key={idx}
              style={{ marginLeft: `${Math.min(item.indent, 6) * 8 + 18}px` }}
              className="list-disc text-zinc-300 pl-1"
            >
              {renderInlineMarkdownAndMath(item.text)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list block
    if (/^\d+\.\s+/.test(trimmed)) {
      const startIdx = i;
      const items: { indent: number; text: string }[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const leadingSpaces = lines[i].match(/^(\s*)/)?.[1].length ?? 0;
        const text = lines[i].trim().replace(/^\d+\.\s+/, "");
        items.push({ indent: leadingSpaces, text });
        i++;
      }
      elements.push(
        <ol key={`${keyPrefix}-ol-${startIdx}`} className="my-2 space-y-1.5">
          {items.map((item, idx) => (
            <li
              key={idx}
              style={{ marginLeft: `${Math.min(item.indent, 6) * 8 + 18}px` }}
              className="list-decimal text-zinc-300 pl-1"
            >
              {renderInlineMarkdownAndMath(item.text)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Standalone image ![alt](src)
    const imgMatch = trimmed.match(/^!\[(.*?)\]\((.*?)\)$/);
    if (imgMatch) {
      elements.push(
        <div
          key={`${keyPrefix}-img-${i}`}
          className="my-3 rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950 p-2"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imgMatch[2]}
            alt={imgMatch[1] || "Attachment"}
            className="max-h-96 mx-auto rounded object-contain"
          />
          {imgMatch[1] && (
            <p className="text-center text-xs text-zinc-500 mt-1">{imgMatch[1]}</p>
          )}
        </div>
      );
      i++;
      continue;
    }

    // Regular paragraph
    elements.push(
      <p key={`${keyPrefix}-p-${i}`} className="text-zinc-200 my-1.5">
        {renderInlineMarkdownAndMath(line)}
      </p>
    );
    i++;
  }

  return elements;
}

function splitTableRow(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function renderDisplayMath(formula: string, key: string) {
  try {
    const html = katex.renderToString(formula.trim(), {
      displayMode: true,
      throwOnError: false
    });
    return (
      <div
        key={key}
        className="my-3 p-3 overflow-x-auto rounded-xl bg-zinc-900/70 border border-zinc-800/80 text-center"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  } catch {
    return (
      <div
        key={key}
        className="my-2 p-2 bg-red-950/40 text-red-400 font-mono text-xs rounded border border-red-800"
      >
        $${formula}$$
      </div>
    );
  }
}

function renderInlineMarkdownAndMath(text: string): React.ReactNode {
  // Tokenize inline code, inline math ($...$), bold (**...**), italic (*...*), and links [a](b)
  const regex = /(`[^`]+`|\$[^$\n]+?\$|\*\*[^*\n]+?\*\*|\*[^*\n]+?\*|\[[^\]]+\]\([^)]+\))/g;
  const parts = text.split(regex);

  return parts.map((token, idx) => {
    if (!token) return null;

    // Inline code
    if (token.startsWith("`") && token.endsWith("`") && token.length >= 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-zinc-800/90 border border-zinc-700/60 text-indigo-200 font-mono text-[0.85em]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }

    // Inline math
    if (token.startsWith("$") && token.endsWith("$") && token.length > 2) {
      const math = token.slice(1, -1);
      try {
        const html = katex.renderToString(math, {
          displayMode: false,
          throwOnError: false
        });
        return (
          <span
            key={idx}
            dangerouslySetInnerHTML={{ __html: html }}
            className="inline-block px-0.5"
          />
        );
      } catch {
        return (
          <span key={idx} className="font-mono text-red-400 text-xs">
            {token}
          </span>
        );
      }
    }

    // Bold
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-zinc-100">
          {renderInlineMarkdownAndMath(token.slice(2, -2))}
        </strong>
      );
    }

    // Italic
    if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
      return (
        <em key={idx} className="italic text-zinc-200">
          {renderInlineMarkdownAndMath(token.slice(1, -1))}
        </em>
      );
    }

    // Link
    const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const isExternal = /^https?:\/\//i.test(linkMatch[2]);
      return (
        <a
          key={idx}
          href={linkMatch[2]}
          target={isExternal ? "_blank" : undefined}
          rel={isExternal ? "noreferrer" : undefined}
          className="text-indigo-400 hover:text-indigo-300 underline underline-offset-2"
        >
          {linkMatch[1]}
        </a>
      );
    }

    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}
