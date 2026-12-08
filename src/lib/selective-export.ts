/**
 * src/lib/selective-export.ts
 * Filtering, analysis, and packaging engine for selective export, classmate sharing,
 * full backups, and .cnpack archives in Course Noting.
 * Works seamlessly in both static GitHub Pages and Localhost Studio.
 */

import {
  SelectiveExportOptions,
  MergedCourseData,
  Question,
  Concept,
  LectureNote,
  LectureInsight,
  ExportedPackSummary,
  UserQuestionData,
  FullBackupPayload,
  CourseUserState,
  ImportPackKind,
  CourseMeta,
  CourseBasePack,
  CourseLecturePack
} from "./types";
import {
  BACKUP_PREFIX,
  computeBackupStats,
  decodeUtf8Base64,
  encodeUtf8Base64,
  mergeCourseQuestions,
  parseBackupPayload,
  sanitizeCourseId
} from "./backup-format";
import {
  getStaticUserState,
  importStaticBackupPayload,
  saveStaticUserState
} from "./study-storage";
import { getCustomCourseList, importCustomPack, setActiveCourseId } from "./pack-loader";
import { parseWorkspaceTranscripts, saveBrowserTranscripts } from "./transcript-store";

export const PRESET_CLASSMATE = "classmate";
export const PRESET_BLANK = "blank";
export const PRESET_FULL = "full";

export interface ImportAnalysisResult extends ExportedPackSummary {
  kind: ImportPackKind;
  payload: unknown;
}

/**
 * Helper to check whether an item's week matches the selected weeks.
 * 0 represents General / Unassigned.
 */
export function isWeekIncluded(itemWeek: number | undefined, selectedWeeks: "all" | number[]): boolean {
  if (selectedWeeks === "all") return true;
  if (!Array.isArray(selectedWeeks) || selectedWeeks.length === 0) return false;

  const normalizedWeek = !itemWeek || isNaN(itemWeek) || itemWeek <= 0 ? 0 : itemWeek;
  return selectedWeeks.includes(normalizedWeek);
}

export function getPresetOptions(preset: string, courseId: string): SelectiveExportOptions {
  if (preset === PRESET_BLANK) {
    return {
      courseId,
      selectedWeeks: "all",
      includeQuestions: true,
      includeConcepts: true,
      includeLectureNotes: true,
      includeSpokenIntuitions: true,
      includeExamWarnings: true,
      includeWrittenSolutions: false,
      includeCanvasScratchpads: false,
      includeSm2Stats: false,
      includeMasteryStatus: false,
      includeStarredFlags: false,
      includeAiReviewHistory: false
    };
  }

  if (preset === PRESET_FULL) {
    return {
      courseId,
      selectedWeeks: "all",
      includeQuestions: true,
      includeConcepts: true,
      includeLectureNotes: true,
      includeSpokenIntuitions: true,
      includeExamWarnings: true,
      includeWrittenSolutions: true,
      includeCanvasScratchpads: false,
      includeSm2Stats: true,
      includeMasteryStatus: true,
      includeStarredFlags: true,
      includeAiReviewHistory: false
    };
  }

  // Default: Share with Classmates
  return {
    courseId,
    selectedWeeks: "all",
    includeQuestions: true,
    includeConcepts: true,
    includeLectureNotes: true,
    includeSpokenIntuitions: true,
    includeExamWarnings: true,
    includeWrittenSolutions: true,
    includeCanvasScratchpads: false,
    includeSm2Stats: false,
    includeMasteryStatus: false,
    includeStarredFlags: false,
    includeAiReviewHistory: false
  };
}

/**
 * Filter course data and emit JSON, Markdown, and Base64 payloads based on user checkboxes.
 */
export function buildSelectiveExport(
  options: SelectiveExportOptions,
  rawData: MergedCourseData,
  userOverlay?: Record<string, UserQuestionData>
): {
  jsonPayload: Record<string, unknown>;
  markdownText: string;
  base64String: string;
  summary: ExportedPackSummary;
} {
  const course = rawData.course;
  const courseId = sanitizeCourseId(course.id || course.code);
  const resolvedOverlay =
    userOverlay ?? (typeof window !== "undefined" ? getStaticUserState(courseId) : {});

  // 1. Filter Concepts
  let filteredConcepts: Concept[] = [];
  if (options.includeConcepts) {
    filteredConcepts = (rawData.concepts || []).filter((c) =>
      isWeekIncluded(c.week, options.selectedWeeks)
    );
  }

  // 2. Filter Lectures & Insights
  let filteredLectures: LectureNote[] = [];
  let totalInsights = 0;
  if (options.includeLectureNotes || options.includeSpokenIntuitions || options.includeExamWarnings) {
    filteredLectures = (rawData.lectures || [])
      .filter((l) => isWeekIncluded(l.week, options.selectedWeeks))
      .map((lec) => {
        const insights: LectureInsight[] = (lec.insights || []).filter((ins) => {
          if (ins.type === "intuition" && !options.includeSpokenIntuitions) return false;
          if (ins.type === "exam_warning" && !options.includeExamWarnings) return false;
          return true;
        });

        totalInsights += insights.length;

        return {
          ...lec,
          content: options.includeLectureNotes ? lec.content : "",
          insights
        };
      });
  }

  // 3. Filter Questions & Apply Student Work / Privacy Options
  let filteredQuestions: Question[] = [];
  let totalSolutions = 0;
  let hasPrivate = false;

  if (options.includeQuestions) {
    filteredQuestions = (rawData.questions || [])
      .filter((q) => isWeekIncluded(q.week, options.selectedWeeks))
      .map((q) => {
        const u = resolvedOverlay[q.id];
        const solution = u?.solution !== undefined ? u.solution : q.content.solution || "";
        const hints =
          u?.hints !== undefined && u.hints.trim() ? u.hints : q.content.hints || "";
        const status = u?.status ?? q.status;
        const starred = u?.starred !== undefined ? Boolean(u.starred) : Boolean(q.starred);
        const sm2 = u?.sm2 ?? q.sm2;

        if (solution.trim()) totalSolutions++;
        if (sm2 || status !== "Unattempted" || starred) hasPrivate = true;

        return {
          ...q,
          status: options.includeMasteryStatus ? status : "Unattempted",
          starred: options.includeStarredFlags ? starred : false,
          sm2: options.includeSm2Stats ? sm2 : undefined,
          content: {
            ...q.content,
            hints,
            solution: options.includeWrittenSolutions ? solution : ""
          }
        };
      });
  }

  // 4. Build Standardized Shared Pack JSON
  const exportedAt = new Date().toISOString();
  const jsonPayload = {
    version: "1.0",
    layer: "shared_pack",
    exportedAt,
    course,
    options,
    concepts: filteredConcepts,
    lectures: filteredLectures,
    questions: filteredQuestions
  };

  const jsonRaw = JSON.stringify(jsonPayload, null, 2);
  const base64String = encodeUtf8Base64(jsonRaw);

  // 5. Build Human-Readable Markdown Document (.md)
  let md = `# ${course.code}: ${course.name}\n\n`;
  md += `*Study & Solution Pack exported on ${exportedAt.slice(0, 10)}*\n`;
  if (course.institution) md += `*Institution: ${course.institution}*\n`;
  md += `\n---\n\n`;

  if (filteredConcepts.length > 0) {
    md += `## Core Theorems & Concept Summaries (${filteredConcepts.length})\n\n`;
    filteredConcepts.forEach((c) => {
      md += `### ${c.title} (Week ${c.week})\n\n`;
      md += `${c.content}\n\n`;
      md += `---\n\n`;
    });
  }

  if (filteredLectures.length > 0) {
    md += `## Lecture Notes & Spoken Intuitions (${filteredLectures.length})\n\n`;
    filteredLectures.forEach((l) => {
      md += `### Week ${l.week}: ${l.title}\n`;
      if (l.date) md += `*Date: ${l.date}*\n\n`;

      if (l.insights && l.insights.length > 0) {
        md += `#### Key Intuitions & Warnings\n`;
        l.insights.forEach((ins) => {
          const badge = ins.type === "exam_warning" ? "[EXAM WARNING]" : "[INTUITION]";
          const ts = ins.timestamp ? ` (${ins.timestamp})` : "";
          md += `* **${badge} ${ins.title}${ts}:** ${ins.content || ins.text || ""}\n`;
        });
        md += `\n`;
      }

      if (l.content) {
        md += `#### Notes\n${l.content}\n\n`;
      }
      md += `---\n\n`;
    });
  }

  if (filteredQuestions.length > 0) {
    md += `## Practice Problems & Solutions (${filteredQuestions.length})\n\n`;
    filteredQuestions.forEach((q) => {
      md += `### Q${q.number}: ${q.title} (Week ${q.week} • ${q.topic})\n\n`;
      md += `**Problem Statement:**\n\n${q.content.prompt}\n\n`;

      if (q.content.hints) {
        md += `> **Hints & Key Steps:**\n>\n> ${q.content.hints.replace(/\n/g, "\n> ")}\n\n`;
      }

      if (q.content.solution) {
        md += `#### Solution / Written Proof:\n\n${q.content.solution}\n\n`;
      }

      if (q.content.official) {
        md += `*Official Answer:* ${q.content.official}\n\n`;
      }
      md += `---\n\n`;
    });
  }

  const summary: ExportedPackSummary = {
    courseCode: course.code,
    courseName: course.name,
    totalCourses: 1,
    questionCount: filteredQuestions.length,
    conceptCount: filteredConcepts.length,
    lectureCount: filteredLectures.length,
    insightCount: totalInsights,
    writtenSolutionCount: options.includeWrittenSolutions ? totalSolutions : 0,
    hasCanvasDrawings: false,
    hasPrivateMetrics:
      (options.includeSm2Stats || options.includeMasteryStatus || options.includeStarredFlags) &&
      hasPrivate,
    exportedAt,
    formatType: "pack_json",
    kind: "shared_pack"
  };

  return {
    jsonPayload,
    markdownText: md,
    base64String,
    summary
  };
}

function tryParseRawImportInput(rawInput: string): {
  data: Record<string, unknown>;
  formatType: "pack_json" | "save_string";
} | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith(BACKUP_PREFIX)) {
    const payload = parseBackupPayload(trimmed);
    return {
      data: payload as unknown as Record<string, unknown>,
      formatType: "save_string"
    };
  }

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { data: parsed as Record<string, unknown>, formatType: "pack_json" };
    }
    return null;
  }

  const decoded = decodeUtf8Base64(trimmed);
  const parsed = JSON.parse(decoded);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return { data: parsed as Record<string, unknown>, formatType: "save_string" };
  }
  return null;
}

/**
 * Inspect an incoming backup or pack (CNBACKUP:v1, JSON, Base64, or .cnpack)
 * and return a structured summary for the Import Preview card.
 */
export function analyzeImportPack(rawInput: string): ImportAnalysisResult | null {
  if (!rawInput || !rawInput.trim()) return null;

  try {
    const parsed = tryParseRawImportInput(rawInput);
    if (!parsed) return null;

    const { data, formatType } = parsed;

    // Case 1: Full Multi-Course Backup (CNBACKUP:v1 or FullBackupPayload JSON)
    if (
      (data.app === "course-noting" || data.courses) &&
      typeof data.courses === "object" &&
      data.courses !== null
    ) {
      const payload = parseBackupPayload(
        rawInput.trim().startsWith(BACKUP_PREFIX) ? rawInput : JSON.stringify(data)
      );
      const stats = computeBackupStats(payload);
      const courseCodes = Object.keys(payload.courses).map((c) => c.toUpperCase());

      return {
        kind: "full_backup",
        payload,
        courseCode:
          courseCodes.length === 1
            ? `${courseCodes[0]} Backup`
            : `Full Backup (${stats.totalCourses} courses)`,
        courseName:
          courseCodes.length > 0 ? courseCodes.join(", ") : "Empty Workspace Backup",
        totalCourses: stats.totalCourses,
        questionCount: stats.totalQuestionsWithData,
        conceptCount: 0,
        lectureCount: 0,
        insightCount: 0,
        writtenSolutionCount: stats.totalWithSolutions,
        masteredCount: stats.totalMastered,
        starredCount: stats.totalStarred,
        hasCanvasDrawings: false,
        hasPrivateMetrics: stats.totalMastered > 0 || stats.totalStarred > 0,
        exportedAt: payload.exportedAt,
        formatType
      };
    }

    // Case 2: Portable Course Pack (.cnpack)
    if (data.courseMeta && typeof data.courseMeta === "object" && data.webPacks) {
      const meta = data.courseMeta as CourseMeta;
      const webPacks = data.webPacks as {
        base?: CourseBasePack | null;
        lectures?: CourseLecturePack | null;
      };
      const workspaceFiles =
        (data.workspaceFiles as Record<string, string> | undefined) ||
        (data.rawLatexWorkspace as Record<string, string> | undefined) ||
        {};
      const lecList = webPacks.lectures?.lectures || [];
      let insightCount = webPacks.lectures?.insights?.length || 0;
      if (insightCount === 0) {
        lecList.forEach((l) => {
          insightCount += l.insights?.length || 0;
        });
      }
      const { stats: trStats } = parseWorkspaceTranscripts(workspaceFiles);

      return {
        kind: "cnpack",
        payload: data,
        courseCode: meta.code || "CNPACK",
        courseName: meta.name || "",
        totalCourses: 1,
        questionCount: webPacks.base?.questions?.length || 0,
        conceptCount: webPacks.base?.concepts?.length || 0,
        lectureCount: lecList.length,
        insightCount,
        writtenSolutionCount: 0,
        workspaceFileCount: Object.keys(workspaceFiles).length,
        cleanTranscriptCount: trStats.cleanCount,
        rawTranscriptCount: trStats.rawFallbackCount,
        hasCanvasDrawings: false,
        hasPrivateMetrics: false,
        exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : undefined,
        formatType
      };
    }

    // Case 3: Selective Shared Pack (layer: "shared_pack")
    if (data.layer === "shared_pack" && data.course && typeof data.course === "object") {
      const course = data.course as CourseMeta;
      const questions = Array.isArray(data.questions) ? (data.questions as Question[]) : [];
      const concepts = Array.isArray(data.concepts) ? (data.concepts as Concept[]) : [];
      const lectures = Array.isArray(data.lectures) ? (data.lectures as LectureNote[]) : [];
      let insightCount = 0;
      let solCount = 0;
      let masteredCount = 0;
      let starredCount = 0;
      let hasPrivate = false;

      lectures.forEach((l) => {
        insightCount += l.insights?.length || 0;
      });

      questions.forEach((q) => {
        if (q.content?.solution?.trim()) solCount++;
        if (q.status === "Mastered") masteredCount++;
        if (q.starred) starredCount++;
        if (q.sm2 || (q.status && q.status !== "Unattempted") || q.starred) hasPrivate = true;
      });

      return {
        kind: "shared_pack",
        payload: data,
        courseCode: course.code || "Course",
        courseName: course.name || "",
        totalCourses: 1,
        questionCount: questions.length,
        conceptCount: concepts.length,
        lectureCount: lectures.length,
        insightCount,
        writtenSolutionCount: solCount,
        masteredCount,
        starredCount,
        hasCanvasDrawings: false,
        hasPrivateMetrics: hasPrivate,
        exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : undefined,
        formatType
      };
    }

    // Case 4: Layer 1 Base Pack (layer: "base")
    if (data.layer === "base" && data.course && typeof data.course === "object") {
      const course = data.course as CourseMeta;
      const questions = Array.isArray(data.questions) ? data.questions : [];
      const concepts = Array.isArray(data.concepts) ? data.concepts : [];
      return {
        kind: "base_pack",
        payload: data,
        courseCode: course.code || "Base Pack",
        courseName: course.name || "",
        totalCourses: 1,
        questionCount: questions.length,
        conceptCount: concepts.length,
        lectureCount: 0,
        insightCount: 0,
        writtenSolutionCount: 0,
        hasCanvasDrawings: false,
        hasPrivateMetrics: false,
        formatType
      };
    }

    // Case 5: Layer 2 Lecture Pack (layer: "lectures")
    if (data.layer === "lectures" && typeof data.courseId === "string") {
      const lectures = Array.isArray(data.lectures) ? (data.lectures as LectureNote[]) : [];
      let insightCount = Array.isArray(data.insights) ? data.insights.length : 0;
      if (insightCount === 0) {
        lectures.forEach((l) => {
          insightCount += l.insights?.length || 0;
        });
      }

      return {
        kind: "lecture_pack",
        payload: data,
        courseCode: data.courseId.toUpperCase(),
        courseName: "Lecture Insights Pack",
        totalCourses: 1,
        questionCount: 0,
        conceptCount: 0,
        lectureCount: lectures.length,
        insightCount,
        writtenSolutionCount: 0,
        hasCanvasDrawings: false,
        hasPrivateMetrics: false,
        formatType
      };
    }

    // Case 6: Legacy raw localStorage key-value backup
    const keys = Object.keys(data).filter((k) => k.startsWith("cn_") || k.startsWith("math_"));
    if (keys.length === 0) return null;

    let qCount = 0;
    let solCount = 0;
    let hasPrivate = false;
    const detectedCourses = new Set<string>();

    keys.forEach((k) => {
      if (k.startsWith("cn_study_state_")) {
        const cid = k.slice("cn_study_state_".length);
        if (cid) detectedCourses.add(cid);
        try {
          const val = typeof data[k] === "string" ? JSON.parse(data[k] as string) : data[k];
          if (val && typeof val === "object") {
            Object.values(val as Record<string, UserQuestionData>).forEach((q) => {
              qCount++;
              if (q.solution?.trim()) solCount++;
              if (q.sm2 || (q.status && q.status !== "Unattempted") || q.starred) hasPrivate = true;
            });
          }
        } catch {}
      } else if (k.includes("_q_") || k.includes("_progress_")) {
        qCount++;
        try {
          const val = typeof data[k] === "string" ? JSON.parse(data[k] as string) : data[k];
          if (val?.content?.solution?.trim() || val?.solution?.trim()) solCount++;
          if (val?.sm2 || val?.status) hasPrivate = true;
        } catch {}
      }
    });

    return {
      kind: "legacy_kv",
      payload: data,
      courseCode: "Legacy Backup",
      courseName: "Browser Storage Backup",
      totalCourses: Math.max(1, detectedCourses.size),
      questionCount: qCount,
      conceptCount: 0,
      lectureCount: 0,
      insightCount: 0,
      writtenSolutionCount: solCount,
      hasCanvasDrawings: false,
      hasPrivateMetrics: hasPrivate,
      formatType
    };
  } catch {
    return null;
  }
}

function registerCustomCourseInStorage(course: CourseMeta) {
  const courseId = sanitizeCourseId(course.id || course.code);
  const existing = getCustomCourseList().filter((c) => sanitizeCourseId(c.id) !== courseId);
  existing.push({ ...course, id: courseId });
  localStorage.setItem("cn_custom_courses_list", JSON.stringify(existing));
}

function extractUserQuestionMap(questions: Question[]): Record<string, UserQuestionData> {
  const map: Record<string, UserQuestionData> = {};
  for (const q of questions) {
    const hasSolution = Boolean(q.content?.solution?.trim());
    const hasHints = Boolean(q.content?.hints?.trim());
    const hasProgress =
      hasSolution ||
      Boolean(q.starred) ||
      Boolean(q.sm2) ||
      (q.status && q.status !== "Unattempted");

    if (!hasProgress) continue;

    map[q.id] = {
      status: q.status || "Unattempted",
      starred: Boolean(q.starred),
      ...(hasSolution ? { solution: q.content.solution } : {}),
      ...(hasHints ? { hints: q.content.hints } : {}),
      ...(q.sm2 ? { sm2: q.sm2 } : {}),
      updatedAt: q.updatedAt || new Date().toISOString()
    };
  }
  return map;
}

async function ensureLocalCourseOnDisk(
  course: CourseMeta,
  basePack: CourseBasePack,
  lecturePack?: CourseLecturePack | null
): Promise<void> {
  try {
    const listRes = await fetch("/api/courses", { cache: "no-store" });
    if (listRes.ok) {
      const existing = (await listRes.json()) as CourseMeta[];
      const targetId = sanitizeCourseId(course.id || course.code);
      if (
        existing.some(
          (c) => sanitizeCourseId(c.id) === targetId || sanitizeCourseId(c.code) === targetId
        )
      ) {
        return;
      }
    }

    // Strip personal solutions from base files written to courses/<CODE>/questions/
    const cleanBase: CourseBasePack = {
      ...basePack,
      questions: (basePack.questions || []).map((q) => ({
        ...q,
        status: "Unattempted",
        starred: false,
        sm2: undefined,
        content: {
          ...q.content,
          solution: ""
        }
      }))
    };

    await fetch("/api/courses/pack", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        formatVersion: "2.1.0",
        courseMeta: course,
        webPacks: {
          base: cleanBase,
          lectures: lecturePack || null
        },
        workspaceFiles: {}
      })
    });
  } catch {
    // Non-fatal; userdata overlay still applies
  }
}

/**
 * Apply an analyzed import pack into Local Studio APIs and/or browser storage.
 */
export async function applyImportPack(
  rawInput: string,
  mode: "merge" | "replace",
  opts?: { isLocal?: boolean }
): Promise<{ success: boolean; message: string; courseId: string }> {
  try {
    const analysis = analyzeImportPack(rawInput);
    if (!analysis) {
      return {
        success: false,
        message: "Unrecognized backup or pack format. Paste a CNBACKUP:v1 string, shared pack JSON, or .cnpack file.",
        courseId: ""
      };
    }

    const isLocal = Boolean(opts?.isLocal);

    // 1. Full Multi-Course Backup
    if (analysis.kind === "full_backup") {
      const payload = analysis.payload as FullBackupPayload;
      if (isLocal) {
        const res = await fetch("/api/userdata", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "load", mode, payload })
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
          throw new Error(result.error || "Failed to restore backup to userdata/");
        }
        if (result.activeCourse) setActiveCourseId(result.activeCourse);
        return {
          success: true,
          message:
            result.message ||
            `Restored ${result.restoredQuestions} questions across ${result.restoredCourses} course(s) to userdata/.`,
          courseId: result.activeCourse || ""
        };
      }

      const result = importStaticBackupPayload(payload, mode);
      if (result.activeCourse) setActiveCourseId(result.activeCourse);
      return {
        success: true,
        message: `Restored ${result.restoredQuestions} questions across ${result.restoredCourses} course(s) in browser storage.`,
        courseId: result.activeCourse || ""
      };
    }

    // 2. Portable Course Pack (.cnpack)
    if (analysis.kind === "cnpack") {
      const pack = analysis.payload as {
        courseMeta: CourseMeta;
        webPacks?: { base?: CourseBasePack | null; lectures?: CourseLecturePack | null };
        workspaceFiles?: Record<string, string>;
      };
      const courseId = sanitizeCourseId(pack.courseMeta.id || pack.courseMeta.code);

      if (isLocal) {
        const res = await fetch("/api/courses/pack", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pack)
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
          throw new Error(result.error || "Failed to unpack .cnpack archive on disk.");
        }
        setActiveCourseId(result.courseId || courseId);
        const cleanCnt = Number(result.cleanTranscriptsWritten || 0);
        const rawCnt = Number(result.rawTranscriptsWritten || 0);
        const trNote =
          cleanCnt > 0 || rawCnt > 0
            ? `, ${cleanCnt > 0 ? `${cleanCnt} cleaned` : ""}${
                cleanCnt > 0 && rawCnt > 0 ? " + " : ""
              }${rawCnt > 0 ? `${rawCnt} raw fallback` : ""} transcript(s)`
            : "";
        return {
          success: true,
          message: `Unpacked ${result.code} (${result.questionsImported} questions, ${result.workspaceFilesWritten ?? result.latexFilesWritten ?? 0} workspace files${trNote}).`,
          courseId: result.courseId || courseId
        };
      }

      // Static mode: unpack webPacks into localStorage custom course store
      if (pack.webPacks?.base) {
        localStorage.setItem(
          `cn_custom_pack_${courseId}_base`,
          JSON.stringify(pack.webPacks.base)
        );
      }
      if (pack.webPacks?.lectures) {
        localStorage.setItem(
          `cn_custom_pack_${courseId}_lectures`,
          JSON.stringify(pack.webPacks.lectures)
        );
      }
      const { transcripts: parsedTranscripts, stats: trStats } = parseWorkspaceTranscripts(
        pack.workspaceFiles
      );
      if (parsedTranscripts.length > 0) {
        await saveBrowserTranscripts(courseId, parsedTranscripts);
      }
      registerCustomCourseInStorage(pack.courseMeta);
      setActiveCourseId(courseId);
      const trNote =
        trStats.cleanCount > 0 || trStats.rawFallbackCount > 0
          ? `, ${trStats.cleanCount > 0 ? `${trStats.cleanCount} cleaned` : ""}${
              trStats.cleanCount > 0 && trStats.rawFallbackCount > 0 ? " + " : ""
            }${trStats.rawFallbackCount > 0 ? `${trStats.rawFallbackCount} raw fallback` : ""} transcript(s)`
          : "";
      return {
        success: true,
        message: `Loaded ${pack.courseMeta.code} into browser storage (${pack.webPacks?.base?.questions?.length || 0} questions${trNote}).`,
        courseId
      };
    }

    // 3. Selective Shared Pack (layer: "shared_pack")
    if (analysis.kind === "shared_pack") {
      const data = analysis.payload as {
        course: CourseMeta;
        concepts?: Concept[];
        lectures?: LectureNote[];
        questions?: Question[];
      };
      const courseId = sanitizeCourseId(data.course.id || data.course.code);
      const incomingBase: CourseBasePack = {
        version: "1.0",
        layer: "base",
        course: { ...data.course, id: courseId },
        concepts: data.concepts || [],
        questions: data.questions || []
      };

      const existingBaseRaw = localStorage.getItem(`cn_custom_pack_${courseId}_base`);
      let basePack: CourseBasePack | null = existingBaseRaw ? JSON.parse(existingBaseRaw) : null;

      if (!basePack || mode === "replace") {
        basePack = incomingBase;
      } else {
        const qMap = new Map<string, Question>();
        basePack.questions.forEach((q) => qMap.set(q.id, q));
        incomingBase.questions.forEach((q) => qMap.set(q.id, q));
        basePack.questions = Array.from(qMap.values());

        const cMap = new Map<string, Concept>();
        basePack.concepts.forEach((c) => cMap.set(c.slug, c));
        incomingBase.concepts.forEach((c) => cMap.set(c.slug, c));
        basePack.concepts = Array.from(cMap.values());
      }
      localStorage.setItem(`cn_custom_pack_${courseId}_base`, JSON.stringify(basePack));

      let lecPack: CourseLecturePack | null = null;
      if (data.lectures && data.lectures.length > 0) {
        const existingLecRaw = localStorage.getItem(`cn_custom_pack_${courseId}_lectures`);
        lecPack = existingLecRaw ? JSON.parse(existingLecRaw) : null;

        if (!lecPack || mode === "replace") {
          lecPack = {
            version: "1.0",
            layer: "lectures",
            courseId,
            lectures: data.lectures,
            insights: data.lectures.flatMap((l) => l.insights || []),
            questionHints: data.lectures.flatMap((l) => l.questionHints || [])
          };
        } else {
          const lMap = new Map<string, LectureNote>();
          lecPack.lectures.forEach((l) => lMap.set(l.id, l));
          data.lectures.forEach((l) => lMap.set(l.id, l));
          lecPack.lectures = Array.from(lMap.values());
          lecPack.insights = lecPack.lectures.flatMap((l) => l.insights || []);
          lecPack.questionHints = lecPack.lectures.flatMap((l) => l.questionHints || []);
        }
        localStorage.setItem(`cn_custom_pack_${courseId}_lectures`, JSON.stringify(lecPack));
      }

      registerCustomCourseInStorage(data.course);

      // Persist question progress/solutions into active storage (cn_study_state_*)
      const importedProgress = extractUserQuestionMap(data.questions || []);
      const existingProgress = mode === "replace" ? {} : getStaticUserState(courseId);
      const mergedProgress = mergeCourseQuestions(existingProgress, importedProgress);
      saveStaticUserState(courseId, mergedProgress);

      if (isLocal) {
        await ensureLocalCourseOnDisk(data.course, incomingBase, lecPack);
        if (Object.keys(importedProgress).length > 0) {
          const backupSlice: FullBackupPayload = {
            app: "course-noting",
            version: 1,
            exportedAt: new Date().toISOString(),
            activeCourse: courseId,
            courses: {
              [courseId]: {
                courseId,
                lastActive: new Date().toISOString(),
                questions: mergedProgress
              }
            }
          };
          const res = await fetch("/api/userdata", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "load", mode: "merge", payload: backupSlice })
          });
          if (!res.ok) {
            throw new Error("Shared pack loaded, but failed to sync solutions to userdata/.");
          }
        }
      }

      setActiveCourseId(courseId);
      return {
        success: true,
        message: `Successfully imported shared pack for ${data.course.code}!`,
        courseId
      };
    }

    // 4. Base Pack or Lecture Pack
    if (analysis.kind === "base_pack" || analysis.kind === "lecture_pack") {
      const imported = importCustomPack(JSON.stringify(analysis.payload));
      if (analysis.kind === "base_pack") {
        const base = analysis.payload as CourseBasePack;
        registerCustomCourseInStorage(base.course);
        if (isLocal) {
          await ensureLocalCourseOnDisk(base.course, base, null);
        }
      }
      return {
        success: true,
        message: `Successfully loaded ${imported.layer} pack for ${imported.courseId.toUpperCase()}!`,
        courseId: imported.courseId
      };
    }

    // 5. Legacy Key-Value Backup
    const legacyData = analysis.payload as Record<string, unknown>;
    const normalizedCourses: Record<string, CourseUserState> = {};
    let count = 0;

    for (const [k, v] of Object.entries(legacyData)) {
      if (k.startsWith("cn_study_state_")) {
        const cid = sanitizeCourseId(k.slice("cn_study_state_".length));
        const parsed = typeof v === "string" ? JSON.parse(v) : v;
        if (cid && parsed && typeof parsed === "object") {
          normalizedCourses[cid] = {
            courseId: cid,
            lastActive: new Date().toISOString(),
            questions: parsed as Record<string, UserQuestionData>
          };
          count++;
        }
      } else {
        const match = k.match(/^cn_(?:progress|user_q)_([a-z0-9]+)_(.+)$/i);
        if (match) {
          const cid = sanitizeCourseId(match[1]);
          const qId = match[2];
          const val = typeof v === "string" ? JSON.parse(v) : v;
          if (!normalizedCourses[cid]) {
            normalizedCourses[cid] = {
              courseId: cid,
              lastActive: new Date().toISOString(),
              questions: {}
            };
          }
          normalizedCourses[cid].questions[qId] = {
            status: val.status,
            starred: val.starred,
            solution: val.content?.solution ?? val.solution,
            hints: val.content?.hints ?? val.hints,
            sm2: val.sm2,
            updatedAt: val.updatedAt || new Date().toISOString()
          };
          count++;
        } else {
          if (typeof v === "string") localStorage.setItem(k, v);
          else localStorage.setItem(k, JSON.stringify(v));
          count++;
        }
      }
    }

    if (Object.keys(normalizedCourses).length > 0) {
      const convertedPayload: FullBackupPayload = {
        app: "course-noting",
        version: 1,
        exportedAt: new Date().toISOString(),
        courses: normalizedCourses
      };
      if (isLocal) {
        await fetch("/api/userdata", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "load", mode, payload: convertedPayload })
        });
      } else {
        importStaticBackupPayload(convertedPayload, mode);
      }
    }

    return {
      success: true,
      message: `Restored ${count} legacy backup entries successfully!`,
      courseId: ""
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to process import pack.";
    return {
      success: false,
      message: msg,
      courseId: ""
    };
  }
}
