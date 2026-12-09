import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import { stripTranscriptFrontmatter } from "@/lib/lecture-media";
import { resolveRuntimeDir } from "@/lib/runtime-paths";

const COURSES_DIR = resolveRuntimeDir("courses");
const RAW_TRANSCRIPT_EXTS = new Set([".txt", ".vtt", ".srt"]);
const CLEAN_TRANSCRIPT_EXTS = new Set([".md", ".txt"]);
const AUDIO_EXTS = new Set([".m4a", ".mp3", ".wav", ".aac", ".ogg"]);

interface TranscriptEntrySummary {
  filename: string;
  mediaId: string;
  size: number;
  chars: number;
  cueCount: number;
  modifiedAt: string;
  preview: string;
}

function extractMediaIdFromFilename(filename: string): string {
  const match = filename.match(/^lecture_(.+)\.[^.]+$/i);
  if (match) return match[1];
  return path.basename(filename, path.extname(filename));
}

function countTimestampCues(text: string): number {
  const lines = text.split(/\r?\n/);
  const tsCount = lines.filter((line) => line.includes("[")).length;
  if (tsCount > 0) return tsCount;
  return lines.filter((line) => line.trim().length > 0).length;
}

async function scanTranscriptDirectory(
  dirPath: string,
  allowedExts: Set<string>,
  stripFrontmatter: boolean
): Promise<TranscriptEntrySummary[]> {
  const results: TranscriptEntrySummary[] = [];
  try {
    const entries = await fs.readdir(/*turbopackIgnore: true*/ dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!allowedExts.has(ext)) continue;

      const fullPath = path.join(/*turbopackIgnore: true*/ dirPath, entry.name);
      const [stat, rawContent] = await Promise.all([
        fs.stat(/*turbopackIgnore: true*/ fullPath),
        fs.readFile(/*turbopackIgnore: true*/ fullPath, "utf-8")
      ]);
      const content = stripFrontmatter ? stripTranscriptFrontmatter(rawContent) : rawContent;
      const preview = content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 4)
        .join("\n");

      results.push({
        filename: entry.name,
        mediaId: extractMediaIdFromFilename(entry.name),
        size: stat.size,
        chars: content.length,
        cueCount: countTimestampCues(content),
        modifiedAt: stat.mtime.toISOString(),
        preview
      });
    }
  } catch {
    // Directory does not exist yet
  }
  results.sort((a, b) => a.filename.localeCompare(b.filename));
  return results;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const rawCourse = searchParams.get("course") || "sample1001";
    const cleanCourse = rawCourse.toUpperCase().replace(/[^A-Z0-9]/g, "") || "SAMPLE1001";
    const fileParam = searchParams.get("file");
    const cleanParam = searchParams.get("clean");
    const extractedParam = searchParams.get("extracted");

    const rawDir = path.join(/*turbopackIgnore: true*/ COURSES_DIR, cleanCourse, "raw_files");

    if (cleanParam) {
      const safeFile = path.basename(cleanParam);
      if (!safeFile || safeFile === "." || safeFile === "..") {
        return NextResponse.json({ error: "Invalid clean transcript file name" }, { status: 400 });
      }
      const targetPath = path.join(/*turbopackIgnore: true*/ rawDir, "transcripts_clean", safeFile);
      try {
        const rawContent = await fs.readFile(/*turbopackIgnore: true*/ targetPath, "utf-8");
        const content = stripTranscriptFrontmatter(rawContent);
        return NextResponse.json({
          success: true,
          courseId: cleanCourse,
          filename: safeFile,
          sourceKind: "clean",
          content,
          chars: content.length,
          cueCount: countTimestampCues(content)
        });
      } catch {
        return NextResponse.json(
          { error: `Clean transcript '${safeFile}' not found in courses/${cleanCourse}/raw_files/transcripts_clean/` },
          { status: 404 }
        );
      }
    }

    if (fileParam) {
      const safeFile = path.basename(fileParam);
      if (!safeFile || safeFile === "." || safeFile === "..") {
        return NextResponse.json({ error: "Invalid file name" }, { status: 400 });
      }
      const targetPath = path.join(/*turbopackIgnore: true*/ rawDir, "transcripts", safeFile);
      try {
        const content = await fs.readFile(/*turbopackIgnore: true*/ targetPath, "utf-8");
        return NextResponse.json({
          success: true,
          courseId: cleanCourse,
          filename: safeFile,
          sourceKind: "raw",
          content,
          chars: content.length,
          cueCount: countTimestampCues(content)
        });
      } catch {
        return NextResponse.json(
          { error: `Transcript '${safeFile}' not found in courses/${cleanCourse}/raw_files/transcripts/` },
          { status: 404 }
        );
      }
    }

    if (extractedParam) {
      const safeFile = path.basename(extractedParam);
      if (!safeFile || safeFile === "." || safeFile === "..") {
        return NextResponse.json({ error: "Invalid extracted file name" }, { status: 400 });
      }
      const targetPath = path.join(/*turbopackIgnore: true*/ rawDir, "_extracted", safeFile);
      try {
        const content = await fs.readFile(/*turbopackIgnore: true*/ targetPath, "utf-8");
        return NextResponse.json({
          success: true,
          courseId: cleanCourse,
          filename: safeFile,
          content,
          chars: content.length
        });
      } catch {
        return NextResponse.json(
          { error: `Extracted text '${safeFile}' not found in courses/${cleanCourse}/raw_files/_extracted/` },
          { status: 404 }
        );
      }
    }

    const transcriptsDir = path.join(/*turbopackIgnore: true*/ rawDir, "transcripts");
    const cleanTranscriptsDir = path.join(/*turbopackIgnore: true*/ rawDir, "transcripts_clean");
    const audioDir = path.join(/*turbopackIgnore: true*/ rawDir, "audio");

    const [transcripts, cleanTranscripts] = await Promise.all([
      scanTranscriptDirectory(transcriptsDir, RAW_TRANSCRIPT_EXTS, false),
      scanTranscriptDirectory(cleanTranscriptsDir, CLEAN_TRANSCRIPT_EXTS, true)
    ]);

    const audioFiles: Array<{
      filename: string;
      mediaId: string;
      size: number;
      modifiedAt: string;
      audioUrl: string;
    }> = [];

    try {
      const entries = await fs.readdir(/*turbopackIgnore: true*/ audioDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        if (entry.name.endsWith(".tmp") || entry.name.endsWith(".tmp.m4a")) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!AUDIO_EXTS.has(ext)) continue;

        const fullPath = path.join(/*turbopackIgnore: true*/ audioDir, entry.name);
        const stat = await fs.stat(/*turbopackIgnore: true*/ fullPath);

        audioFiles.push({
          filename: entry.name,
          mediaId: extractMediaIdFromFilename(entry.name),
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          audioUrl: `/api/audio?course=${encodeURIComponent(cleanCourse)}&file=${encodeURIComponent(entry.name)}`
        });
      }
    } catch {
      // Directory does not exist yet
    }

    audioFiles.sort((a, b) => a.filename.localeCompare(b.filename));

    return NextResponse.json({
      success: true,
      courseId: cleanCourse,
      cleanTranscripts,
      transcripts,
      audioFiles
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to inspect raw lecture files";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
