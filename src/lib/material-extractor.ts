import fs from "node:fs/promises";
import path from "node:path";
import { extractText } from "unpdf";

export const INSUFFICIENT_CONTEXT_CHARS = 300;

export interface CourseMaterialContextResult {
  text: string;
  files: string[];
  matchedCount: number;
  totalChars: number;
  isInsufficient: boolean;
}

export interface WeekCoverageInfo {
  chars: number;
  items: number;
  isInsufficient: boolean;
}

export type ExtractionQuality = "clean" | "repaired_type1" | "degraded";

export interface ExtractionDiagnostics {
  quality: ExtractionQuality;
  repairedControlChars: number;
  remainingArtifacts: number;
  warning?: string;
}

export interface ExtractedMaterialResult {
  text: string;
  diagnostics: ExtractionDiagnostics;
}

const LEGACY_TYPE1_CTRL_MAP: Record<number, string> = {
  0x00: "−",
  0x01: "·",
  0x02: "×",
  0x03: "*",
  0x04: "÷",
  0x05: "⋄",
  0x06: "±",
  0x07: "∓",
  0x08: "⊕",
  0x0b: "⊗",
  0x0e: "δ",
  0x0f: "ε",
  0x10: "ζ",
  0x11: "≡",
  0x12: "⊆",
  0x13: "⊇",
  0x14: "≤",
  0x15: "≥",
  0x18: "∼",
  0x19: "π",
  0x1a: "⊂",
  0x1b: "σ",
  0x1c: "τ",
  0x1d: "υ",
  0x1e: "ϕ",
  0x1f: "χ"
};

const MODERN_CMEX_CTRL_MAP: Record<number, string> = {
  0x01: ")",
  0x04: "□",
  0x0f: "ε",
  0x10: "(",
  0x11: ")",
  0x12: "(",
  0x13: ")"
};

function fixLigatures(text: string): string {
  return text
    .replace(/ﬁ/g, "fi")
    .replace(/ﬂ/g, "fl")
    .replace(/ﬀ/g, "ff")
    .replace(/ﬃ/g, "ffi")
    .replace(/ﬄ/g, "ffl");
}

/**
 * Normalizes raw PDF.js / unpdf extracted pages by repairing legacy Computer Modern
 * Type-1 glyph codes (e.g., 0x00 minus, 0x14 <=, 0x1b sigma) and modern pdfLaTeX
 * cmex10 delimiter leaks (0x10-0x13, 0x01, 0x04, 0x0f), ensuring zero ASCII control
 * bytes reach `_extracted/*.txt` and returning extraction quality diagnostics.
 */
export function sanitizeExtractedPdfPages(pages: string[]): {
  pages: string[];
  diagnostics: ExtractionDiagnostics;
} {
  const joined = pages.join("\n");
  let nullCount = 0;
  let legacyCtrlCount = 0;
  for (let i = 0; i < joined.length; i++) {
    const c = joined.charCodeAt(i);
    if (c === 0x00) {
      nullCount++;
    } else if (
      c === 0x02 ||
      c === 0x03 ||
      c === 0x06 ||
      c === 0x08 ||
      c === 0x0e ||
      c === 0x14 ||
      c === 0x15 ||
      c === 0x16 ||
      c === 0x17 ||
      c === 0x18 ||
      c === 0x19 ||
      c === 0x1a ||
      c === 0x1b ||
      c === 0x1c ||
      c === 0x1f
    ) {
      legacyCtrlCount++;
    }
  }

  const unicodeMathCount = (joined.match(/[−∈≤≥→∀∃⊆⊂]/g) || []).length;
  const hasLegacyEllipsis = /;\s*:\s*:\s*:/.test(joined);
  const legacySignal = nullCount + legacyCtrlCount;
  const isLegacyType1 =
    (nullCount >= 1 && unicodeMathCount === 0) ||
    ((legacySignal >= 3 || hasLegacyEllipsis) && unicodeMathCount < Math.max(5, legacySignal * 0.4));

  let repairedControlChars = 0;
  const cleanPages = pages.map((rawPage) => {
    let text = fixLigatures(String(rawPage || ""));

    if (isLegacyType1) {
      // Closure bar (0x16) and interior ring (0x17) precede the letter in Computer Modern
      text = text.replace(/\u0016([A-Za-z])/g, (_, ch: string) => {
        repairedControlChars++;
        return `${ch}\u0304`;
      });
      text = text.replace(/\u0017([A-Za-z])/g, (_, ch: string) => {
        repairedControlChars++;
        return `Int(${ch})`;
      });
    }

    const activeMap = isLegacyType1 ? LEGACY_TYPE1_CTRL_MAP : MODERN_CMEX_CTRL_MAP;
    let out = "";
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) {
        repairedControlChars++;
        const mapped = activeMap[c];
        if (mapped !== undefined) {
          out += mapped;
        }
      } else {
        out += text[i];
      }
    }

    if (isLegacyType1) {
      out = out
        .replace(/;\s*:\s*:\s*:\s*;/g, ", …, ")
        .replace(/;\s*:\s*:\s*:/g, ", …")
        .replace(/ =\)/g, " ⇒")
        .replace(/ \(\) /g, " ⇔ ")
        .replace(/ 8 ([a-zA-Z])/g, " ∀ $1")
        .replace(/ 9 ([a-zA-Z])/g, " ∃ $1")
        .replace(/ 2 ([RCN])(?=\b|[a-z0-9^]|$)/g, (_, sym: string) => {
          const bb: Record<string, string> = { R: "ℝ", C: "ℂ", N: "ℕ" };
          return ` ∈ ${bb[sym] || sym}`;
        });
    }

    return out.trim();
  });

  const cleanJoined = cleanPages.join("\n");
  const replacementChars = (cleanJoined.match(/\uFFFD/g) || []).length;
  const residualLegacyPipe = isLegacyType1 ? (cleanJoined.match(/\bj[a-zA-Z][a-zA-Z0-9]*j\b/g) || []).length : 0;
  const remainingArtifacts = replacementChars + residualLegacyPipe;

  let quality: ExtractionQuality = "clean";
  let warning: string | undefined;

  if (isLegacyType1) {
    quality = "repaired_type1";
    warning = `Legacy Type-1 math fonts detected and repaired (${repairedControlChars} symbols). Complex fractions/subscripts are best verified in the source PDF.`;
  } else if (remainingArtifacts >= 10) {
    quality = "degraded";
    warning = `PDF text layer contained ${remainingArtifacts} unmapped symbol artifacts.`;
  }

  return {
    pages: cleanPages,
    diagnostics: {
      quality,
      repairedControlChars,
      remainingArtifacts,
      ...(warning ? { warning } : {})
    }
  };
}

/**
 * Extracts clean plain/LaTeX/PDF text along with extraction quality diagnostics.
 */
export async function extractMaterialWithDiagnostics(
  buffer: Buffer,
  ext: string
): Promise<ExtractedMaterialResult> {
  const lowerExt = ext.toLowerCase();
  const cleanDiag: ExtractionDiagnostics = {
    quality: "clean",
    repairedControlChars: 0,
    remainingArtifacts: 0
  };

  if ([".md", ".txt", ".tex", ".latex", ".vtt", ".srt", ".csv", ".json", ".py"].includes(lowerExt)) {
    return { text: buffer.toString("utf-8").trim(), diagnostics: cleanDiag };
  }

  if (lowerExt === ".ipynb") {
    try {
      const nb = JSON.parse(buffer.toString("utf-8"));
      const cells = Array.isArray(nb?.cells) ? nb.cells : [];
      const text = cells
        .map((c: any) => (Array.isArray(c?.source) ? c.source.join("") : String(c?.source || "")))
        .filter((s: string) => s.trim().length > 0)
        .join("\n\n")
        .trim();
      return { text, diagnostics: cleanDiag };
    } catch {
      return { text: buffer.toString("utf-8").trim(), diagnostics: cleanDiag };
    }
  }

  if (lowerExt === ".html" || lowerExt === ".htm") {
    const text = buffer
      .toString("utf-8")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return { text, diagnostics: cleanDiag };
  }

  if (lowerExt === ".pdf") {
    try {
      const result = await extractText(new Uint8Array(buffer), { mergePages: false });
      const rawPages = Array.isArray(result.text) ? result.text : [String(result.text || "")];
      const total = result.totalPages || rawPages.length;
      const { pages, diagnostics } = sanitizeExtractedPdfPages(rawPages);
      const formatted = pages
        .map((clean, idx) => (clean ? `--- Page ${idx + 1} / ${total} ---\n${clean}` : ""))
        .filter(Boolean)
        .join("\n\n");
      return { text: formatted.trim(), diagnostics };
    } catch (err) {
      console.warn("unpdf extraction failed:", err);
      return {
        text: "",
        diagnostics: {
          quality: "degraded",
          repairedControlChars: 0,
          remainingArtifacts: 0,
          warning: "PDF text extraction failed."
        }
      };
    }
  }

  return { text: "", diagnostics: cleanDiag };
}

/**
 * Extracts clean plain/LaTeX/PDF text from an uploaded course material buffer.
 */
export async function extractMaterialText(buffer: Buffer, ext: string): Promise<string> {
  const { text } = await extractMaterialWithDiagnostics(buffer, ext);
  return text;
}

/**
 * Persists full extracted material text into `raw_files/_extracted/<itemId>.txt` so manifests stay lightweight.
 */
export async function saveExtractedSidecar(
  courseDir: string,
  itemId: string,
  extractedText: string
): Promise<{ extractedPath?: string; extractedChars: number }> {
  const clean = (extractedText || "").trim();
  if (!clean) {
    return { extractedChars: 0 };
  }

  const extractedDir = path.join(/*turbopackIgnore: true*/ courseDir, "raw_files", "_extracted");
  await fs.mkdir(extractedDir, { recursive: true });
  const safeId = itemId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const outPath = path.join(/*turbopackIgnore: true*/ extractedDir, `${safeId}.txt`);
  await fs.writeFile(/*turbopackIgnore: true*/ outPath, clean, "utf-8");

  return {
    extractedPath: `raw_files/_extracted/${safeId}.txt`,
    extractedChars: clean.length
  };
}

/**
 * Re-extracts existing items in `course_content.json` into `_extracted/*.txt` sidecars.
 * Pass `{ force: true }` to re-extract items even if sidecars already exist.
 */
export async function reindexCourseMaterials(
  courseDir: string,
  options: { force?: boolean } = {}
): Promise<{
  total: number;
  reextracted: number;
  repairedCount: number;
  failed: number;
}> {
  const force = Boolean(options.force);
  const manifestPath = path.join(/*turbopackIgnore: true*/ courseDir, "course_content.json");
  let manifest: { items: any[]; lastUpdated?: string };
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ manifestPath, "utf-8");
    manifest = JSON.parse(raw);
  } catch {
    return { total: 0, reextracted: 0, repairedCount: 0, failed: 0 };
  }

  const items = Array.isArray(manifest.items) ? manifest.items : [];
  let reextracted = 0;
  let repairedCount = 0;
  let failed = 0;

  for (const item of items) {
    if (!item?.relativePath || !item?.id) continue;

    if (!force) {
      // Check if an extracted sidecar already exists on disk
      let hasValidSidecar = false;
      if (item.extractedPath) {
        try {
          const st = await fs.stat(path.join(/*turbopackIgnore: true*/ courseDir, item.extractedPath));
          if (st.size > 0) hasValidSidecar = true;
        } catch {}
      }
      if (hasValidSidecar && typeof item.extractedChars === "number" && item.extractedChars > 0) {
        continue;
      }
    }

    const sourcePath = path.join(/*turbopackIgnore: true*/ courseDir, item.relativePath);
    const ext = path.extname(item.originalName || item.savedFileName || item.relativePath) || "";
    try {
      const buffer = await fs.readFile(/*turbopackIgnore: true*/ sourcePath);
      const { text: extracted, diagnostics } = await extractMaterialWithDiagnostics(buffer, ext);
      if (extracted) {
        const sidecar = await saveExtractedSidecar(courseDir, item.id, extracted);
        item.extractedPath = sidecar.extractedPath;
        item.extractedChars = sidecar.extractedChars;
        item.textSnippet = extracted.slice(0, 2500);
        item.extractionQuality = diagnostics.quality;
        item.repairedControlChars = diagnostics.repairedControlChars;
        if (diagnostics.warning) {
          item.extractionWarning = diagnostics.warning;
        } else {
          delete item.extractionWarning;
        }
        if (diagnostics.repairedControlChars > 0) {
          repairedCount++;
        }
        reextracted++;
      }
    } catch {
      failed++;
    }
  }

  if (reextracted > 0) {
    manifest.lastUpdated = new Date().toISOString();
    await fs.writeFile(/*turbopackIgnore: true*/ manifestPath, JSON.stringify(manifest, null, 2), "utf-8");
  }

  return { total: items.length, reextracted, repairedCount, failed };
}

async function readManifest(courseDir: string): Promise<any[]> {
  try {
    const raw = await fs.readFile(
      path.join(/*turbopackIgnore: true*/ courseDir, "course_content.json"),
      "utf-8"
    );
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.items) ? parsed.items : [];
  } catch {
    return [];
  }
}

async function readItemText(courseDir: string, item: any): Promise<string> {
  if (item?.extractedPath) {
    try {
      const full = await fs.readFile(
        path.join(/*turbopackIgnore: true*/ courseDir, item.extractedPath),
        "utf-8"
      );
      if (full.trim().length > 0) return full.trim();
    } catch {}
  }
  return String(item?.textSnippet || "").trim();
}

/**
 * Loads full matched course slides, notes, and problem sheets for a given week up to `maxChars`.
 */
export async function loadCourseMaterialContext(
  courseDir: string,
  week: number,
  maxChars: number = 45000
): Promise<CourseMaterialContextResult> {
  const items = await readManifest(courseDir);
  if (items.length === 0) {
    return {
      text: "",
      files: [],
      matchedCount: 0,
      totalChars: 0,
      isInsufficient: true
    };
  }

  const weekNum = Number(week);
  // Put week-exact materials before course-wide ("all" / unassigned) materials
  const weekSpecific = items.filter((item) => Number(item?.week) === weekNum);
  const globalItems = items.filter((item) => item?.week === "all" || !item?.week);
  const ordered = [...weekSpecific, ...globalItems];

  const blocks: string[] = [];
  const files: string[] = [];
  let usedChars = 0;

  for (const item of ordered) {
    const text = await readItemText(courseDir, item);
    if (!text) continue;

    if (item.extractedPath) files.push(item.extractedPath);
    else if (item.relativePath) files.push(item.relativePath);

    const header = `[${item.categoryName || item.category || "material"} - ${item.originalName || item.savedFileName} (${item.week && item.week !== "all" ? `Week ${item.week}` : "Course-wide"})]:\n`;
    const remaining = maxChars - usedChars;
    if (remaining <= header.length + 100) {
      // Still include filename index so workspace-aware agents can view_file the rest
      blocks.push(`${header}(Truncated in prompt; full text stored in ${item.extractedPath || item.relativePath})`);
      continue;
    }

    const sliceLen = remaining - header.length;
    const body = text.length > sliceLen ? `${text.slice(0, sliceLen)}\n...[continued in ${item.extractedPath || item.relativePath}]` : text;
    blocks.push(`${header}${body}`);
    usedChars += header.length + body.length + 2;
  }

  const combined = blocks.join("\n\n");
  return {
    text: combined,
    files,
    matchedCount: blocks.length,
    totalChars: combined.length,
    isInsufficient: combined.trim().length < INSUFFICIENT_CONTEXT_CHARS
  };
}

/**
 * Computes per-week material character counts so UI warns before batch distillation when slides/notes are missing.
 */
export async function checkCourseMaterialCoverage(
  courseDir: string,
  weeks: number[]
): Promise<{
  totalCourseItems: number;
  globalChars: number;
  byWeek: Record<number, WeekCoverageInfo>;
  insufficientWeeks: number[];
}> {
  const items = await readManifest(courseDir);
  let globalChars = 0;
  let globalCount = 0;
  const weekCharsMap = new Map<number, { chars: number; items: number }>();

  for (const item of items) {
    const len = typeof item?.extractedChars === "number" ? item.extractedChars : String(item?.textSnippet || "").length;
    if (item?.week === "all" || !item?.week) {
      globalChars += len;
      globalCount++;
    } else {
      const w = Number(item.week);
      if (!Number.isNaN(w)) {
        const cur = weekCharsMap.get(w) || { chars: 0, items: 0 };
        cur.chars += len;
        cur.items += 1;
        weekCharsMap.set(w, cur);
      }
    }
  }

  const byWeek: Record<number, WeekCoverageInfo> = {};
  const insufficientWeeks: number[] = [];

  for (const w of Array.from(new Set(weeks))) {
    const wk = weekCharsMap.get(w) || { chars: 0, items: 0 };
    const totalCharsForWeek = wk.chars + globalChars;
    const isInsufficient = totalCharsForWeek < INSUFFICIENT_CONTEXT_CHARS;
    byWeek[w] = {
      chars: totalCharsForWeek,
      items: wk.items + globalCount,
      isInsufficient
    };
    if (isInsufficient) insufficientWeeks.push(w);
  }

  return {
    totalCourseItems: items.length,
    globalChars,
    byWeek,
    insufficientWeeks
  };
}
