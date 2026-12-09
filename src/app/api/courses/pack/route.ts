import { NextResponse } from "next/server";
import path from "path";
import fs from "fs/promises";
import {
  createOrUpdateConcept,
  createOrUpdateMasterQuestion,
  getAllConcepts,
  getAllLectures,
  getAllQuestionsFull,
  getCourseMeta,
  resolveCourseFolder
} from "@/lib/file-service";
import { sanitizeCourseId } from "@/lib/backup-format";
import { decodeCnpackFileBytes, encodeCnpackZip } from "@/lib/cnpack";
import { extractMediaId } from "@/lib/lecture-media";
import { TranscriptAvailabilityStats } from "@/lib/transcript-store";
import {
  CourseBasePack,
  CourseLecturePack,
  CourseMeta,
  LectureInsight,
  QuestionHintInsight
} from "@/lib/types";
import { resolveRuntimeDir } from "@/lib/runtime-paths";

const ALLOWED_TEXT_EXTS = new Set([".md", ".json", ".tex", ".sty", ".ps1", ".txt"]);
const SKIP_DIRS = new Set(["raw_files", "node_modules", ".git", "uploads", "audio", "slides"]);
const CLEAN_TRANSCRIPT_EXTS = new Set([".md", ".txt"]);
const RAW_TRANSCRIPT_EXTS = new Set([".txt", ".vtt", ".srt"]);
const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;

interface DiscoveredTranscriptFile {
  relPath: string;
  fullPath: string;
  sourceKind: "clean" | "raw";
  size: number;
}

async function scanTranscriptFolder(
  dirPath: string,
  relPrefix: string,
  allowedExts: Set<string>,
  sourceKind: "clean" | "raw"
): Promise<Array<DiscoveredTranscriptFile & { mediaId: string }>> {
  const results: Array<DiscoveredTranscriptFile & { mediaId: string }> = [];
  try {
    const entries = await fs.readdir(/*turbopackIgnore: true*/ dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!allowedExts.has(ext)) continue;
      const fullPath = path.join(/*turbopackIgnore: true*/ dirPath, entry.name);
      try {
        const stat = await fs.stat(/*turbopackIgnore: true*/ fullPath);
        if (stat.size > MAX_TEXT_FILE_BYTES) continue;
        results.push({
          relPath: `${relPrefix}/${entry.name}`,
          fullPath,
          sourceKind,
          size: stat.size,
          mediaId: extractMediaId(entry.name).toLowerCase()
        });
      } catch {
        // Skip unreadable file
      }
    }
  } catch {
    // Directory does not exist
  }
  return results;
}

async function collectCourseTranscripts(courseDir: string): Promise<{
  entries: DiscoveredTranscriptFile[];
  stats: TranscriptAvailabilityStats;
}> {
  const cleanDir = path.join(/*turbopackIgnore: true*/ courseDir, "raw_files", "transcripts_clean");
  const rawDir = path.join(/*turbopackIgnore: true*/ courseDir, "raw_files", "transcripts");

  const [cleanItems, rawItems] = await Promise.all([
    scanTranscriptFolder(cleanDir, "raw_files/transcripts_clean", CLEAN_TRANSCRIPT_EXTS, "clean"),
    scanTranscriptFolder(rawDir, "raw_files/transcripts", RAW_TRANSCRIPT_EXTS, "raw")
  ]);

  const cleanMediaIds = new Set(cleanItems.map((c) => c.mediaId));
  const fallbackRawItems = rawItems.filter((r) => !cleanMediaIds.has(r.mediaId));

  const combined: DiscoveredTranscriptFile[] = [...cleanItems, ...fallbackRawItems].sort((a, b) =>
    a.relPath.localeCompare(b.relPath)
  );
  const totalBytes = combined.reduce((sum, item) => sum + item.size, 0);
  const cleanCount = cleanItems.length;
  const rawFallbackCount = fallbackRawItems.length;
  const sourceKind: TranscriptAvailabilityStats["sourceKind"] =
    cleanCount > 0 && rawFallbackCount > 0
      ? "mixed"
      : cleanCount > 0
      ? "clean"
      : rawFallbackCount > 0
      ? "raw"
      : "none";

  return {
    entries: combined,
    stats: { cleanCount, rawFallbackCount, totalBytes, sourceKind }
  };
}

function safeTargetPath(baseDir: string, relPath: string): string | null {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.split("/").some((seg) => seg === ".." || seg === ".")) {
    return null;
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, normalized);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

async function collectWorkspaceTextFiles(
  courseDir: string,
  options?: { includeCleanTranscripts?: boolean }
): Promise<{ files: Record<string, string>; transcriptStats: TranscriptAvailabilityStats }> {
  const files: Record<string, string> = {};

  async function walk(currentDir: string, relPrefix: string) {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const fullPath = path.join(/*turbopackIgnore: true*/ currentDir, entry.name);

      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        // Collect structured directories and root files only
        if (!relPrefix) {
          const allowedRootDirs = new Set([
            "concepts",
            "questions",
            "lectures",
            "dossiers",
            "exam_guide",
            "textbook"
          ]);
          if (!allowedRootDirs.has(entry.name)) continue;
        }
        await walk(fullPath, rel);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!ALLOWED_TEXT_EXTS.has(ext)) continue;
        // concepts/*.md and questions/*.md are already included in webPacks.base
        // and materialized on import by POST /api/courses/pack.
        if (
          ext === ".md" &&
          (rel.startsWith("concepts/") || rel.startsWith("questions/"))
        ) {
          continue;
        }
        // Skip bulky scraped/extra caches if huge (> 2 MB)
        try {
          const stat = await fs.stat(fullPath);
          if (stat.size > MAX_TEXT_FILE_BYTES) continue;
          files[rel] = await fs.readFile(fullPath, "utf-8");
        } catch {
          // Skip unreadable file
        }
      }
    }
  }

  await walk(courseDir, "");

  const { entries: transcriptEntries, stats: transcriptStats } = await collectCourseTranscripts(courseDir);
  if (options?.includeCleanTranscripts) {
    for (const item of transcriptEntries) {
      try {
        files[item.relPath] = await fs.readFile(item.fullPath, "utf-8");
      } catch {
        // Skip unreadable transcript
      }
    }
  }

  return { files, transcriptStats };
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const courseId = searchParams.get("course") || "sample1001";
    const webOnly = searchParams.get("webOnly") === "1" || searchParams.get("webOnly") === "true";
    const includeParam = searchParams.get("includeCleanTranscripts");
    const includeCleanTranscripts = includeParam !== "0" && includeParam !== "false";
    const cleanId = sanitizeCourseId(courseId) || "sample1001";

    const [courseMetaDisk, concepts, questions, lectures, wsDir] = await Promise.all([
      getCourseMeta(cleanId),
      getAllConcepts(cleanId),
      getAllQuestionsFull(cleanId, { includeUserOverlay: false }),
      getAllLectures(cleanId),
      resolveCourseFolder(cleanId)
    ]);

    const cleanCode = (courseMetaDisk?.code || cleanId).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const courseMeta: CourseMeta = courseMetaDisk || {
      id: cleanId,
      code: cleanCode,
      name: cleanCode
    };

    const basePack: CourseBasePack = {
      version: "1.0",
      layer: "base",
      course: courseMeta,
      concepts,
      questions
    };

    const allInsights: LectureInsight[] = [];
    const allQuestionHints: QuestionHintInsight[] = [];
    for (const lec of lectures) {
      if (Array.isArray(lec.insights)) allInsights.push(...lec.insights);
      if (Array.isArray(lec.questionHints)) allQuestionHints.push(...lec.questionHints);
    }

    const lecturesPack: CourseLecturePack = {
      version: "1.0",
      layer: "lectures",
      courseId: cleanId,
      lectures,
      insights: allInsights,
      questionHints: allQuestionHints
    };

    if (webOnly) {
      const { stats: transcriptStats } = await collectCourseTranscripts(wsDir);
      return NextResponse.json({
        success: true,
        courseMeta,
        transcriptStats,
        webPacks: {
          base: basePack,
          lectures: lecturesPack
        }
      });
    }

    const { files: workspaceFiles } = await collectWorkspaceTextFiles(wsDir, {
      includeCleanTranscripts
    });

    const cnpack = {
      formatVersion: "2.1.0",
      exportedAt: new Date().toISOString(),
      courseMeta,
      webPacks: {
        base: basePack,
        lectures: lecturesPack
      },
      workspaceFiles
    };

    const zipBuffer = await encodeCnpackZip(cnpack);
    return new NextResponse(zipBuffer, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${cleanCode}_coursebook.cnpack"`
      }
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to export cnpack";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const rawBuffer = await req.arrayBuffer();
    const decodedText = await decodeCnpackFileBytes(rawBuffer);
    const pack = JSON.parse(decodedText);
    if (!pack || !pack.courseMeta || !pack.courseMeta.code) {
      return NextResponse.json({ error: "Invalid cnpack format: missing courseMeta.code" }, { status: 400 });
    }

    const cleanCode = String(pack.courseMeta.code).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const courseId = sanitizeCourseId(pack.courseMeta.id || cleanCode);
    if (!cleanCode || !courseId) {
      return NextResponse.json({ error: "Invalid course identifier in cnpack" }, { status: 400 });
    }

    const targetDir = path.join(/*turbopackIgnore: true*/ resolveRuntimeDir("courses"), cleanCode);
    await fs.mkdir(path.join(/*turbopackIgnore: true*/ targetDir, "concepts"), { recursive: true });
    await fs.mkdir(path.join(/*turbopackIgnore: true*/ targetDir, "questions"), { recursive: true });
    await fs.mkdir(path.join(/*turbopackIgnore: true*/ targetDir, "lectures"), { recursive: true });

    let workspaceFilesWritten = 0;
    let cleanTranscriptsWritten = 0;
    let rawTranscriptsWritten = 0;

    // 1. Unpack v2.1 workspaceFiles directly under courses/<CODE>/
    if (pack.workspaceFiles && typeof pack.workspaceFiles === "object") {
      for (const [relPath, content] of Object.entries(pack.workspaceFiles)) {
        if (typeof content !== "string") continue;
        const fullDest = safeTargetPath(targetDir, relPath);
        if (!fullDest) continue;
        await fs.mkdir(path.dirname(fullDest), { recursive: true });
        await fs.writeFile(fullDest, content, "utf-8");
        workspaceFilesWritten++;
        const normRel = relPath.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
        if (normRel.startsWith("raw_files/transcripts_clean/")) {
          cleanTranscriptsWritten++;
        } else if (normRel.startsWith("raw_files/transcripts/")) {
          rawTranscriptsWritten++;
        }
      }
    }

    // 2. Backwards-compatibility: unpack v2.0 rawLatexWorkspace
    if (pack.rawLatexWorkspace && typeof pack.rawLatexWorkspace === "object") {
      const textbookDir = path.join(/*turbopackIgnore: true*/ targetDir, "textbook");
      for (const [relPath, content] of Object.entries(pack.rawLatexWorkspace)) {
        if (typeof content !== "string") continue;
        const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
        const baseTarget = normalized.startsWith("dossiers/") ? targetDir : textbookDir;
        const fullDest = safeTargetPath(baseTarget, normalized);
        if (!fullDest) continue;
        await fs.mkdir(path.dirname(fullDest), { recursive: true });
        await fs.writeFile(fullDest, content, "utf-8");
        workspaceFilesWritten++;
      }
    }

    // 3. Ensure course.json is present
    const courseJsonPath = path.join(/*turbopackIgnore: true*/ targetDir, "course.json");
    const courseMeta: CourseMeta = {
      ...pack.courseMeta,
      id: courseId,
      code: cleanCode
    };
    try {
      await fs.access(courseJsonPath);
    } catch {
      await fs.writeFile(courseJsonPath, JSON.stringify(courseMeta, null, 2), "utf-8");
      workspaceFilesWritten++;
    }

    // 4. Materialize concepts/*.md & questions/*.md if not already written from workspaceFiles
    const basePack = pack.webPacks?.base as CourseBasePack | undefined;
    if (basePack) {
      for (const concept of basePack.concepts || []) {
        const safeSlug = concept.slug.replace(/[^a-zA-Z0-9_-]/g, "") || "concept";
        const cPath = path.join(/*turbopackIgnore: true*/ targetDir, "concepts", `${safeSlug}.md`);
        try {
          await fs.access(cPath);
        } catch {
          await createOrUpdateConcept(concept, courseId);
        }
      }

      for (const q of basePack.questions || []) {
        const safeQId = q.id.replace(/[^a-zA-Z0-9_-]/g, "") || `q-${q.number}`;
        const qPath = path.join(/*turbopackIgnore: true*/ targetDir, "questions", `${safeQId}.md`);
        try {
          await fs.access(qPath);
        } catch {
          await createOrUpdateMasterQuestion(q, courseId);
        }
      }
    }

    // 5. Write Web Packs to public/data/
    const publicDataDir = resolveRuntimeDir("public", "data");
    await fs.mkdir(publicDataDir, { recursive: true });

    if (basePack) {
      await fs.writeFile(
        path.join(/*turbopackIgnore: true*/ publicDataDir, `${courseId}_base.json`),
        JSON.stringify(basePack, null, 2),
        "utf-8"
      );
    }

    const lecturesPack = pack.webPacks?.lectures as CourseLecturePack | undefined;
    if (lecturesPack) {
      await fs.writeFile(
        path.join(/*turbopackIgnore: true*/ publicDataDir, `${courseId}_lectures.json`),
        JSON.stringify(lecturesPack, null, 2),
        "utf-8"
      );
    }

    // 6. Update catalog.local.json
    const catalogFile = path.join(/*turbopackIgnore: true*/ publicDataDir, "catalog.local.json");
    let catalog: Array<Record<string, unknown>> = [];
    try {
      const catRaw = await fs.readFile(catalogFile, "utf-8");
      const parsed = JSON.parse(catRaw);
      if (Array.isArray(parsed)) catalog = parsed;
    } catch {
      catalog = [];
    }

    catalog = catalog.filter(
      (c) => String(c.id || "").toLowerCase() !== courseId
    );
    catalog.push({
      id: courseId,
      code: cleanCode,
      name: courseMeta.name || cleanCode,
      institution: courseMeta.institution || "University",
      term: courseMeta.term || "Current Term",
      logoSymbol: courseMeta.logoSymbol || "📚",
      description: courseMeta.description || `${courseMeta.name || cleanCode} (${cleanCode})`,
      questionCount: basePack?.questions?.length || 0,
      conceptCount: basePack?.concepts?.length || 0,
      lectureCount: lecturesPack?.lectures?.length || 0,
      hasBasePack: Boolean(basePack),
      hasLecturePack: Boolean(lecturesPack && (lecturesPack.lectures?.length || 0) > 0)
    });

    await fs.writeFile(catalogFile, JSON.stringify(catalog, null, 2), "utf-8");

    return NextResponse.json({
      success: true,
      courseId,
      code: cleanCode,
      questionsImported: basePack?.questions?.length || 0,
      conceptsImported: basePack?.concepts?.length || 0,
      workspaceFilesWritten,
      cleanTranscriptsWritten,
      rawTranscriptsWritten,
      latexFilesWritten: workspaceFilesWritten
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to import cnpack";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
