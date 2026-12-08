export interface TranscriptCue {
  id: string;
  timestamp: string;
  seconds: number | null;
  text: string;
}

/**
 * Parse a `MM:SS` or `H:MM:SS` timestamp string into total seconds.
 */
export function parseTimestampToSeconds(ts: string): number | null {
  const cleaned = ts.trim().replace(/^\[|\]$/g, "");
  if (!cleaned) return null;
  const parts = cleaned.split(":").map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return null;
}

/**
 * Format seconds into `MM:SS` or `H:MM:SS`.
 */
export function formatSecondsToTimestamp(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Extract the Echo360 / recording mediaId stem from a transcript or audio path/filename.
 * E.g. `raw_files/transcripts_clean/lecture_5f36419c-...md` -> `5f36419c-...`
 */
export function extractMediaId(fileOrPath: string): string {
  const normalized = fileOrPath.replace(/\\/g, "/").trim();
  const base = normalized.split("/").pop() || normalized;
  const stem = base.replace(/\.[^.]+$/, "");
  const match = stem.match(/^lecture_(.+)$/i);
  return match ? match[1] : stem;
}

/**
 * Strip leading YAML/JSON frontmatter (`--- ... ---`) from cleaned transcript Markdown.
 */
export function stripTranscriptFrontmatter(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n");
  const m = normalized.match(/^---\s*\n[\s\S]*?\n---\s*\n?/);
  if (!m) return normalized.trim();
  return normalized.slice(m[0].length).trim();
}

/**
 * Parse cleaned (paragraph-grouped) or raw (line-by-line) transcript text into timestamped cues.
 */
export function parseTranscriptCues(rawContent: string): TranscriptCue[] {
  const body = stripTranscriptFrontmatter(rawContent);
  if (!body) return [];

  const lines = body.split("\n");
  const cues: TranscriptCue[] = [];
  let current: { timestamp: string; seconds: number | null; parts: string[] } | null = null;
  let orphanIdx = 0;

  const flushCurrent = () => {
    if (!current) return;
    const joined = current.parts.join(" ").replace(/\s+/g, " ").trim();
    if (joined) {
      cues.push({
        id: `cue-${cues.length}`,
        timestamp: current.timestamp,
        seconds: current.seconds,
        text: joined
      });
    }
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushCurrent();
      continue;
    }

    const m = line.match(/^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.*)$/);
    if (m) {
      flushCurrent();
      const ts = m[1];
      const text = m[2].trim();
      current = {
        timestamp: ts,
        seconds: parseTimestampToSeconds(ts),
        parts: text ? [text] : []
      };
    } else if (current) {
      current.parts.push(line);
    } else {
      cues.push({
        id: `note-${orphanIdx++}`,
        timestamp: "",
        seconds: null,
        text: line
      });
    }
  }

  flushCurrent();
  return cues;
}

/**
 * Find the cue matching an audio playback position (nearest preceding cue `<= targetSeconds`).
 */
export function findCueIndexForTime(cues: TranscriptCue[], targetSeconds: number): number {
  let bestIdx = -1;
  for (let i = 0; i < cues.length; i++) {
    const sec = cues[i].seconds;
    if (sec === null) continue;
    if (sec <= targetSeconds) {
      bestIdx = i;
    } else {
      break;
    }
  }
  if (bestIdx !== -1) return bestIdx;
  // Fallback to the first timestamped cue if target precedes the first cue
  return cues.findIndex((c) => c.seconds !== null);
}
