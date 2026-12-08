import { extractMediaId, stripTranscriptFrontmatter } from "./lecture-media";

export type TranscriptSourceKind = "clean" | "raw";

export interface TranscriptAvailabilityStats {
  cleanCount: number;
  rawFallbackCount: number;
  totalBytes: number;
  sourceKind: "clean" | "raw" | "mixed" | "none";
}

export interface BrowserStoredTranscript {
  filename: string;
  relPath: string;
  mediaId: string;
  sourceKind: TranscriptSourceKind;
  content: string;
  rawContent: string;
  chars: number;
  cueCount: number;
}

interface StoredCourseTranscriptRecord {
  courseId: string;
  transcripts: BrowserStoredTranscript[];
  updatedAt: string;
}

const DB_NAME = "cn_transcripts_v1";
const DB_VERSION = 1;
const STORE_NAME = "clean_transcripts";

const CLEAN_PREFIX = "raw_files/transcripts_clean/";
const RAW_PREFIX = "raw_files/transcripts/";
const CLEAN_EXTS = new Set([".md", ".txt"]);
const RAW_EXTS = new Set([".txt", ".vtt", ".srt"]);

function countTimestampCues(text: string): number {
  const lines = text.split(/\r?\n/);
  const tsCount = lines.filter((line) => line.includes("[")).length;
  if (tsCount > 0) return tsCount;
  return lines.filter((line) => line.trim().length > 0).length;
}

function getExt(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx >= 0 ? filename.slice(idx).toLowerCase() : "";
}

/**
 * Extract cleaned transcripts (primary) and raw transcripts (fallback) from `.cnpack` `workspaceFiles`.
 */
export function parseWorkspaceTranscripts(
  workspaceFiles: Record<string, unknown> | undefined
): {
  transcripts: BrowserStoredTranscript[];
  stats: TranscriptAvailabilityStats;
} {
  if (!workspaceFiles || typeof workspaceFiles !== "object") {
    return {
      transcripts: [],
      stats: { cleanCount: 0, rawFallbackCount: 0, totalBytes: 0, sourceKind: "none" }
    };
  }

  const cleanEntries: BrowserStoredTranscript[] = [];
  const rawCandidates: BrowserStoredTranscript[] = [];
  const cleanMediaIds = new Set<string>();

  for (const [rawKey, rawVal] of Object.entries(workspaceFiles)) {
    if (typeof rawVal !== "string") continue;
    const rel = rawKey.replace(/\\/g, "/").replace(/^\/+/, "");
    const lower = rel.toLowerCase();

    if (lower.startsWith(CLEAN_PREFIX)) {
      const filename = rel.slice(CLEAN_PREFIX.length);
      if (!filename || filename.includes("/")) continue;
      if (!CLEAN_EXTS.has(getExt(filename))) continue;
      const content = stripTranscriptFrontmatter(rawVal);
      const mediaId = extractMediaId(filename);
      if (mediaId) cleanMediaIds.add(mediaId.toLowerCase());
      cleanEntries.push({
        filename,
        relPath: `${CLEAN_PREFIX}${filename}`,
        mediaId,
        sourceKind: "clean",
        content,
        rawContent: rawVal,
        chars: content.length,
        cueCount: countTimestampCues(content)
      });
    } else if (lower.startsWith(RAW_PREFIX)) {
      const filename = rel.slice(RAW_PREFIX.length);
      if (!filename || filename.includes("/")) continue;
      if (!RAW_EXTS.has(getExt(filename))) continue;
      const mediaId = extractMediaId(filename);
      rawCandidates.push({
        filename,
        relPath: `${RAW_PREFIX}${filename}`,
        mediaId,
        sourceKind: "raw",
        content: rawVal,
        rawContent: rawVal,
        chars: rawVal.length,
        cueCount: countTimestampCues(rawVal)
      });
    }
  }

  const fallbackRawEntries = rawCandidates.filter(
    (entry) => !cleanMediaIds.has(entry.mediaId.toLowerCase())
  );

  const combined = [...cleanEntries, ...fallbackRawEntries].sort((a, b) =>
    a.filename.localeCompare(b.filename)
  );
  const totalBytes = combined.reduce((acc, item) => acc + item.rawContent.length, 0);
  const cleanCount = cleanEntries.length;
  const rawFallbackCount = fallbackRawEntries.length;
  const sourceKind: TranscriptAvailabilityStats["sourceKind"] =
    cleanCount > 0 && rawFallbackCount > 0
      ? "mixed"
      : cleanCount > 0
      ? "clean"
      : rawFallbackCount > 0
      ? "raw"
      : "none";

  return {
    transcripts: combined,
    stats: { cleanCount, rawFallbackCount, totalBytes, sourceKind }
  };
}

export function computeBrowserTranscriptStats(
  transcripts: BrowserStoredTranscript[]
): TranscriptAvailabilityStats {
  let cleanCount = 0;
  let rawFallbackCount = 0;
  let totalBytes = 0;
  for (const t of transcripts) {
    if (t.sourceKind === "clean") cleanCount++;
    else rawFallbackCount++;
    totalBytes += t.rawContent.length;
  }
  const sourceKind: TranscriptAvailabilityStats["sourceKind"] =
    cleanCount > 0 && rawFallbackCount > 0
      ? "mixed"
      : cleanCount > 0
      ? "clean"
      : rawFallbackCount > 0
      ? "raw"
      : "none";
  return { cleanCount, rawFallbackCount, totalBytes, sourceKind };
}

function openTranscriptDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "courseId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveBrowserTranscripts(
  courseId: string,
  transcripts: BrowserStoredTranscript[]
): Promise<void> {
  const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!cleanId) return;
  const db = await openTranscriptDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const record: StoredCourseTranscriptRecord = {
        courseId: cleanId,
        transcripts,
        updatedAt: new Date().toISOString()
      };
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadBrowserTranscripts(
  courseId: string
): Promise<BrowserStoredTranscript[]> {
  const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!cleanId) return [];
  const db = await openTranscriptDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(cleanId);
      req.onsuccess = () => {
        const rec = req.result as StoredCourseTranscriptRecord | undefined;
        db.close();
        resolve(Array.isArray(rec?.transcripts) ? rec.transcripts : []);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function clearBrowserTranscripts(courseId?: string): Promise<void> {
  const db = await openTranscriptDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      if (courseId) {
        const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (cleanId) store.delete(cleanId);
      } else {
        store.clear();
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
