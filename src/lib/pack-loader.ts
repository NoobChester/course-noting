/**
 * src/lib/pack-loader.ts
 * Client-side loader for Blank Slate Course Engine & 3-Layer Save Architecture.
 * Works uniformly in local dev and static GitHub Pages.
 */

import {
  CourseBasePack,
  CourseLecturePack,
  CourseMeta,
  Concept,
  Question,
  LectureNote,
  LectureInsight,
  QuestionHintInsight,
  MergedCourseData
} from "./types";
import { parseTimestampToSeconds } from "./lecture-media";

export interface CourseCatalogItem {
  id: string;
  code: string;
  name: string;
  institution?: string;
  term?: string;
  year?: string;
  logoSymbol?: string;
  description?: string;
  echo360SectionUrl?: string;
  questionCount: number;
  conceptCount: number;
  lectureCount: number;
  hasBasePack: boolean;
  hasLecturePack: boolean;
}

const STORAGE_ACTIVE_COURSE = "math_active_course";
const STORAGE_CUSTOM_PACKS_PREFIX = "cn_custom_pack_";
const STORAGE_CUSTOM_COURSES_LIST = "cn_custom_courses_list";
const STORAGE_COURSE_META_OVERRIDES = "cn_course_meta_overrides";
const STORAGE_LAYER2_ENABLED = "cn_layer2_enabled";

/** Check if a course exists in browser localStorage (imported or created client-side) */
export function isBrowserStoredCourse(courseId: string): boolean {
  if (typeof window === "undefined") return false;
  const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!cleanId) return false;
  if (getCustomCourseList().some((c) => c.id.toLowerCase().replace(/[^a-z0-9]/g, "") === cleanId)) {
    return true;
  }
  return localStorage.getItem(`${STORAGE_CUSTOM_PACKS_PREFIX}${cleanId}_base`) !== null;
}

/** Read per-course metadata overrides saved in browser localStorage */
export function getCourseMetaOverrides(): Record<string, Partial<CourseMeta>> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_COURSE_META_OVERRIDES);
    const parsed = raw ? (JSON.parse(raw) as Record<string, Partial<CourseMeta>>) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** Apply any localStorage metadata overrides to a CourseMeta object */
export function applyCourseMetaOverride(course: CourseMeta): CourseMeta {
  const cleanId = (course.id || course.code || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!cleanId) return course;
  const override = getCourseMetaOverrides()[cleanId];
  if (!override) return course;
  return {
    ...course,
    ...override,
    id: course.id,
    code: course.code
  };
}

/** Get list of user-created custom courses from localStorage */
export function getCustomCourseList(): CourseMeta[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_CUSTOM_COURSES_LIST);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/** Save a user-created custom course and its base pack to localStorage */
export function saveCustomCourse(meta: CourseMeta, basePack: CourseBasePack) {
  if (typeof window === "undefined") return;
  const courseId = meta.id.toLowerCase();
  localStorage.setItem(`${STORAGE_CUSTOM_PACKS_PREFIX}${courseId}_base`, JSON.stringify(basePack));
  const existing = getCustomCourseList().filter((c) => c.id.toLowerCase() !== courseId);
  existing.push(meta);
  localStorage.setItem(STORAGE_CUSTOM_COURSES_LIST, JSON.stringify(existing));
  setActiveCourseId(courseId);
}

/** Delete a course both from localStorage and filesystem (Local Studio) */
export async function deleteCourse(
  courseId: string,
  opts?: { isLocal?: boolean }
): Promise<{ success: boolean; error?: string }> {
  const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (cleanId === "sample1001") {
    return { success: false, error: "The default demo course (SAMPLE1001) is protected and cannot be deleted." };
  }

  // 1. Clean localStorage custom packs and metadata overrides
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem(`${STORAGE_CUSTOM_PACKS_PREFIX}${cleanId}_base`);
      localStorage.removeItem(`${STORAGE_CUSTOM_PACKS_PREFIX}${cleanId}_lectures`);
      const existing = getCustomCourseList().filter((c) => c.id.toLowerCase() !== cleanId);
      localStorage.setItem(STORAGE_CUSTOM_COURSES_LIST, JSON.stringify(existing));

      const overrides = getCourseMetaOverrides();
      if (overrides[cleanId]) {
        delete overrides[cleanId];
        localStorage.setItem(STORAGE_COURSE_META_OVERRIDES, JSON.stringify(overrides));
      }

      if (getActiveCourseId().toLowerCase() === cleanId) {
        setActiveCourseId("sample1001");
      }
    } catch {}
  }

  // 2. Local Studio API call
  const shouldCallLocalApi = opts?.isLocal ?? isLocalStudio();
  if (shouldCallLocalApi) {
    try {
      const res = await fetch(`/api/courses?course=${encodeURIComponent(cleanId)}`, {
        method: "DELETE"
      });
      const data = await res.json();
      if (!res.ok) {
        return { success: false, error: data.error || "Failed to delete course from server" };
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Network error deleting course";
      return { success: false, error: msg };
    }
  }

  return { success: true };
}

/** Update course metadata in Local Studio (disk) and/or browser localStorage */
export async function updateCourseMetadata(
  courseId: string,
  updates: Partial<CourseMeta>,
  opts?: { isLocal?: boolean }
): Promise<{ success: boolean; course?: CourseMeta; error?: string }> {
  const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!cleanId) {
    return { success: false, error: "Invalid course ID." };
  }

  const sanitizedUpdates: Partial<CourseMeta> = {
    ...(updates.name !== undefined ? { name: updates.name.trim() } : {}),
    ...(updates.institution !== undefined ? { institution: updates.institution.trim() || undefined } : {}),
    ...(updates.term !== undefined ? { term: updates.term.trim() || undefined } : {}),
    ...(updates.year !== undefined ? { year: updates.year.trim() || undefined } : {}),
    ...(updates.logoSymbol !== undefined ? { logoSymbol: updates.logoSymbol.trim() || "📚" } : {}),
    ...(updates.description !== undefined ? { description: updates.description.trim() || undefined } : {}),
    ...(updates.echo360SectionUrl !== undefined
      ? { echo360SectionUrl: updates.echo360SectionUrl.trim() || undefined }
      : {})
  };

  let updatedCourse: CourseMeta | undefined;
  const shouldCallLocalApi = opts?.isLocal ?? isLocalStudio();

  if (shouldCallLocalApi) {
    try {
      const res = await fetch("/api/courses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: cleanId, ...sanitizedUpdates })
      });
      const data = (await res.json()) as { success?: boolean; course?: CourseMeta; error?: string };
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || "Failed to update course metadata" };
      }
      updatedCourse = data.course;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Network error updating course metadata";
      return { success: false, error: msg };
    }
  }

  if (typeof window !== "undefined") {
    try {
      // Update custom courses list if present
      const customList = getCustomCourseList();
      const idx = customList.findIndex(
        (c) => c.id.toLowerCase().replace(/[^a-z0-9]/g, "") === cleanId
      );
      if (idx >= 0) {
        const merged = { ...customList[idx], ...sanitizedUpdates, ...(updatedCourse || {}) };
        customList[idx] = merged;
        localStorage.setItem(STORAGE_CUSTOM_COURSES_LIST, JSON.stringify(customList));
        updatedCourse = merged;
      }

      // Update custom base pack course metadata if present
      const baseKey = `${STORAGE_CUSTOM_PACKS_PREFIX}${cleanId}_base`;
      const baseRaw = localStorage.getItem(baseKey);
      if (baseRaw) {
        const basePack = JSON.parse(baseRaw) as CourseBasePack;
        basePack.course = {
          ...basePack.course,
          ...sanitizedUpdates,
          ...(updatedCourse || {})
        };
        localStorage.setItem(baseKey, JSON.stringify(basePack));
        updatedCourse = basePack.course;
      }

      // Persist browser-side override so bundled static courses reflect edits too
      if (!shouldCallLocalApi) {
        const overrides = getCourseMetaOverrides();
        overrides[cleanId] = {
          ...(overrides[cleanId] || {}),
          ...sanitizedUpdates
        };
        localStorage.setItem(STORAGE_COURSE_META_OVERRIDES, JSON.stringify(overrides));
      } else {
        const overrides = getCourseMetaOverrides();
        if (overrides[cleanId]) {
          delete overrides[cleanId];
          localStorage.setItem(STORAGE_COURSE_META_OVERRIDES, JSON.stringify(overrides));
        }
      }
    } catch {}
  }

  return { success: true, course: updatedCourse };
}

/** Append or update a single question in a custom course's base pack in localStorage */
export function saveQuestionToCustomCourse(courseId: string, question: Question) {
  if (typeof window === "undefined") return;
  const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
  const packRaw = localStorage.getItem(`${STORAGE_CUSTOM_PACKS_PREFIX}${cleanId}_base`);
  let pack: CourseBasePack;
  if (packRaw) {
    try {
      pack = JSON.parse(packRaw);
    } catch {
      pack = {
        version: "1.0",
        layer: "base",
        course: { id: cleanId, code: cleanId.toUpperCase(), name: cleanId.toUpperCase() },
        questions: [],
        concepts: []
      };
    }
  } else {
    pack = {
      version: "1.0",
      layer: "base",
      course: { id: cleanId, code: cleanId.toUpperCase(), name: cleanId.toUpperCase() },
      questions: [],
      concepts: []
    };
  }

  const existingIdx = pack.questions.findIndex((q) => q.id === question.id);
  if (existingIdx >= 0) {
    pack.questions[existingIdx] = question;
  } else {
    pack.questions.push(question);
  }

  localStorage.setItem(`${STORAGE_CUSTOM_PACKS_PREFIX}${cleanId}_base`, JSON.stringify(pack));
}

/** Detect if running in local Node dev mode vs static GitHub Pages */
export function isLocalStudio(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local")
  );
}

/** Get basePath for GitHub Pages hosting (e.g. /course-noting) */
export function getBasePath(): string {
  if (typeof window === "undefined") return "";
  if (window.location.pathname.startsWith("/course-noting")) {
    return "/course-noting";
  }
  return "";
}

/** Fetch the pre-bundled course catalog */
export async function getCourseCatalog(): Promise<CourseCatalogItem[]> {
    const customItems: CourseCatalogItem[] = getCustomCourseList().map((c) => {
    let qCount = 0;
    try {
      const packRaw = localStorage.getItem(`${STORAGE_CUSTOM_PACKS_PREFIX}${c.id.toLowerCase()}_base`);
      if (packRaw) {
        const parsed = JSON.parse(packRaw);
        qCount = parsed.questions?.length || 0;
      }
    } catch {}
    return {
      id: c.id,
      code: c.code,
      name: c.name,
      institution: c.institution,
      term: c.term,
      year: c.year,
      logoSymbol: c.logoSymbol || "📚",
      description: c.description || "",
      echo360SectionUrl: c.echo360SectionUrl,
      questionCount: qCount,
      conceptCount: 0,
      lectureCount: 0,
      hasBasePack: true,
      hasLecturePack: false
    };
  });

  try {
    let staticCatalog: CourseCatalogItem[] = [];

    // In Localhost Studio, attempt to load the full local catalog (protected from Git)
    if (isLocalStudio()) {
      try {
        const localRes = await fetch(`${getBasePath()}/data/catalog.local.json`, { cache: "no-cache" });
        if (localRes.ok) {
          staticCatalog = await localRes.json();
        }
      } catch {}
    }

    // Fallback or Production/GitHub Pages: Load public repository catalog (demo only)
    if (!staticCatalog || staticCatalog.length === 0) {
      const res = await fetch(`${getBasePath()}/data/catalog.json`, { cache: "no-cache" });
      if (!res.ok) throw new Error("Catalog fetch failed");
      staticCatalog = await res.json();
    }

    const seen = new Set<string>();
    const merged: CourseCatalogItem[] = [];
    for (const item of [...customItems, ...staticCatalog]) {
      const cleanId = item.id.toLowerCase();
      if (!seen.has(cleanId)) {
        seen.add(cleanId);
        const overridden = applyCourseMetaOverride(item);
        merged.push({ ...item, ...overridden });
      }
    }
    return merged;
  } catch (err) {
    console.warn("Failed to fetch /data/catalog.json, falling back to defaults:", err);
    return [
      ...customItems,
      {
        id: "sample1001",
        code: "SAMPLE1001",
        name: "Linear Algebra & Multivariable Calculus",
        institution: "Open Demo",
        term: "Showcase",
        logoSymbol: "λ",
        description: "An open-source demo course introducing core linear algebra transformations, vector calculus theorems, and practice problems.",
        questionCount: 2,
        conceptCount: 2,
        lectureCount: 1,
        hasBasePack: true,
        hasLecturePack: true
      }
    ].map((item) => ({ ...item, ...applyCourseMetaOverride(item) }));
  }
}

/** Get the currently selected course ID */
export function getActiveCourseId(): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem(STORAGE_ACTIVE_COURSE) || "";
}

/** Set the active course ID */
export function setActiveCourseId(courseId: string) {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_ACTIVE_COURSE, courseId.toLowerCase());
}

/** Check if Layer 2 (Lecture Overlay) is enabled in UI */
export function isLayer2Enabled(): boolean {
  if (typeof window === "undefined") return true;
  const val = localStorage.getItem(STORAGE_LAYER2_ENABLED);
  return val === null ? true : val === "true";
}

/** Toggle Layer 2 (Lecture Overlay) on/off */
export function setLayer2Enabled(enabled: boolean) {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_LAYER2_ENABLED, String(enabled));
}

/** Fetch Layer 1 (Base Course Pack) */
export async function fetchBasePack(courseId: string): Promise<CourseBasePack | null> {
  const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");

  // 1. Check custom user-loaded packs in localStorage first
  if (typeof window !== "undefined") {
    const custom = localStorage.getItem(`${STORAGE_CUSTOM_PACKS_PREFIX}${cleanId}_base`);
    if (custom) {
      try {
        const parsed = JSON.parse(custom) as CourseBasePack;
        return { ...parsed, course: applyCourseMetaOverride(parsed.course) };
      } catch (e) {
        console.error("Failed to parse custom base pack:", e);
      }
    }
  }

  // 2. Fetch from static public/data/<cleanId>_base.json
  try {
    const res = await fetch(`${getBasePath()}/data/${cleanId}_base.json`, { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = (await res.json()) as CourseBasePack;
    return { ...parsed, course: applyCourseMetaOverride(parsed.course) };
  } catch (err) {
    console.error(`Failed to load base pack for ${courseId}:`, err);
    return null;
  }
}

/** Fetch Layer 2 (Lecture Insights Pack) */
export async function fetchLecturePack(courseId: string): Promise<CourseLecturePack | null> {
  const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");

  // 1. Check custom user-loaded packs in localStorage first
  if (typeof window !== "undefined") {
    const custom = localStorage.getItem(`${STORAGE_CUSTOM_PACKS_PREFIX}${cleanId}_lectures`);
    if (custom) {
      try {
        return JSON.parse(custom) as CourseLecturePack;
      } catch (e) {
        console.error("Failed to parse custom lecture pack:", e);
      }
    }
  }

  // 2. Fetch from static public/data/<cleanId>_lectures.json
  try {
    const res = await fetch(`${getBasePath()}/data/${cleanId}_lectures.json`, { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch {
    // Empty default if no lecture pack exists yet
    return {
      version: "1.0",
      layer: "lectures",
      courseId: cleanId,
      lectures: [],
      insights: [],
      questionHints: []
    };
  }
}

/** Load a custom external Base or Lecture Pack from a JSON string */
export function importCustomPack(jsonString: string): { success: boolean; layer: string; courseId: string } {
  try {
    const data = JSON.parse(jsonString);
    if (!data.version || !data.layer) {
      throw new Error("Invalid pack format: missing version or layer tag.");
    }

    if (data.layer === "base") {
      const courseId = data.course?.id?.toLowerCase();
      if (!courseId) throw new Error("Base pack missing course.id");
      localStorage.setItem(`${STORAGE_CUSTOM_PACKS_PREFIX}${courseId}_base`, JSON.stringify(data));
      setActiveCourseId(courseId);
      return { success: true, layer: "base", courseId };
    } else if (data.layer === "lectures") {
      const courseId = data.courseId?.toLowerCase();
      if (!courseId) throw new Error("Lecture pack missing courseId");
      localStorage.setItem(`${STORAGE_CUSTOM_PACKS_PREFIX}${courseId}_lectures`, JSON.stringify(data));
      return { success: true, layer: "lectures", courseId };
    } else {
      throw new Error(`Unknown pack layer: ${data.layer}`);
    }
  } catch (err: unknown) {
    console.error("Import error:", err);
    throw err;
  }
}

export const SPOKEN_INTUITION_HEADING = "### 🎙️ Spoken Intuition (Lecture Layer)";
export const LECTURER_WARNINGS_HEADING = "### ⚠️ Lecturer Exam Warnings";
export const SPOKEN_HINTS_HEADING = "### 🎙️ Spoken Hints (Lecture Layer)";

/** Strip any appended Layer 2 spoken hints section before persisting personal user hints */
export function stripLectureHintsBlock(hints: string): string {
  if (!hints) return "";
  const idx = hints.indexOf(SPOKEN_HINTS_HEADING);
  if (idx === -1) return hints;
  return hints.slice(0, idx).trimEnd();
}

export interface LectureLinkContext {
  courseId?: string;
  lectures?: LectureNote[];
}

function resolveInsightLectureMap(lectures?: LectureNote[]): Map<string, string> {
  const map = new Map<string, string>();
  if (!lectures) return map;
  for (const lec of lectures) {
    for (const ins of lec.insights || []) {
      if (ins.id) map.set(`id:${ins.id}`, lec.id);
      map.set(`k:${ins.conceptSlug || ""}:${ins.timestamp || ""}:${ins.title || ""}`, lec.id);
    }
  }
  return map;
}

function resolveHintLectureMap(lectures?: LectureNote[]): Map<string, string> {
  const map = new Map<string, string>();
  if (!lectures) return map;
  for (const lec of lectures) {
    for (const qh of lec.questionHints || []) {
      map.set(`${qh.questionId}:${qh.timestamp || ""}:${qh.hint}`, lec.id);
    }
  }
  return map;
}

function buildListenMarkdownLink(
  courseId: string | undefined,
  lectureId: string | undefined,
  timestamp: string | undefined,
  explicitSeconds?: number
): string {
  if (!courseId || !lectureId) return "";
  const secs =
    typeof explicitSeconds === "number" && Number.isFinite(explicitSeconds)
      ? Math.max(0, Math.floor(explicitSeconds))
      : timestamp
      ? parseTimestampToSeconds(timestamp)
      : null;
  if (secs === null) return "";
  const label = timestamp ? `Listen ${timestamp}` : "Listen";
  const href = `/lectures?course=${encodeURIComponent(courseId)}&lecture=${encodeURIComponent(lectureId)}&t=${secs}`;
  return ` ([▶ ${label}](${href}))`;
}

/** Enrich concepts with matching Layer 2 lecture insights (idempotent) */
export function applyLectureInsightsToConcepts(
  concepts: Concept[],
  insights: LectureInsight[],
  context?: LectureLinkContext
): Concept[] {
  if (!insights || insights.length === 0) return concepts;

  const lectureMap = resolveInsightLectureMap(context?.lectures);
  const insightsByConcept: Record<string, LectureInsight[]> = {};
  for (const ins of insights) {
    if (ins.conceptSlug) {
      if (!insightsByConcept[ins.conceptSlug]) {
        insightsByConcept[ins.conceptSlug] = [];
      }
      insightsByConcept[ins.conceptSlug].push(ins);
    }
  }

  return concepts.map((concept) => {
    const matchingInsights = insightsByConcept[concept.slug];
    if (!matchingInsights || matchingInsights.length === 0) {
      return concept;
    }

    const formatInsight = (i: LectureInsight) => {
      const body = i.content || i.text || "";
      const heading = i.title || (i.type === "exam_warning" ? "Exam Warning" : "Spoken Intuition");
      const lecId =
        i.lectureId ||
        (i.id ? lectureMap.get(`id:${i.id}`) : undefined) ||
        lectureMap.get(`k:${i.conceptSlug || ""}:${i.timestamp || ""}:${i.title || ""}`);
      const listenLink = buildListenMarkdownLink(context?.courseId, lecId, i.timestamp, i.seconds);
      return `* **${heading}${i.timestamp ? ` [${i.timestamp}]` : ""}:** ${body}${listenLink}`;
    };

    const intuitionBlocks = matchingInsights
      .filter((i) => i.type === "intuition")
      .map(formatInsight)
      .join("\n\n");

    const warningBlocks = matchingInsights
      .filter((i) => i.type === "exam_warning")
      .map(formatInsight)
      .join("\n\n");

    let enrichedContent = concept.content;

    if (intuitionBlocks && !enrichedContent.includes(SPOKEN_INTUITION_HEADING)) {
      enrichedContent += `\n\n${SPOKEN_INTUITION_HEADING}\n${intuitionBlocks}`;
    }
    if (warningBlocks && !enrichedContent.includes(LECTURER_WARNINGS_HEADING)) {
      enrichedContent += `\n\n${LECTURER_WARNINGS_HEADING}\n${warningBlocks}`;
    }

    return {
      ...concept,
      content: enrichedContent
    };
  });
}

/** Enrich a single question with matching Layer 2 spoken hints (idempotent) */
export function applyLectureHintsToQuestion(
  question: Question,
  questionHints: QuestionHintInsight[],
  context?: LectureLinkContext
): Question {
  if (!questionHints || questionHints.length === 0) return question;
  const matchingHints = questionHints.filter((qh) => qh.questionId === question.id);
  if (matchingHints.length === 0) return question;

  const hintLectureMap = resolveHintLectureMap(context?.lectures);
  const baseHints = stripLectureHintsBlock(question.content.hints || "");
  const extraHintsText = matchingHints
    .map((h) => {
      const lecId =
        h.lectureId || hintLectureMap.get(`${h.questionId}:${h.timestamp || ""}:${h.hint}`);
      const listenLink = buildListenMarkdownLink(context?.courseId, lecId, h.timestamp);
      return `* *Lecturer Hint${h.timestamp ? ` [${h.timestamp}]` : ""}:* ${h.hint}${listenLink}`;
    })
    .join("\n\n");

  return {
    ...question,
    content: {
      ...question.content,
      hints: baseHints
        ? `${baseHints}\n\n${SPOKEN_HINTS_HEADING}\n${extraHintsText}`
        : `${SPOKEN_HINTS_HEADING}\n${extraHintsText}`
    }
  };
}

/**
 * Merges Layer 1 (Base Pack) and Layer 2 (Lecture Insights) dynamically
 */
export function mergePacks(
  basePack: CourseBasePack,
  lecturePack: CourseLecturePack | null,
  layer2Active: boolean
): MergedCourseData {
  const course = basePack.course;
  const rawConcepts = basePack.concepts;
  const rawQuestions = basePack.questions;
  const lectures = lecturePack?.lectures || [];

  if (!lecturePack || !layer2Active) {
    return {
      course,
      concepts: rawConcepts,
      questions: rawQuestions,
      lectures,
      layer2Active: false
    };
  }

  const linkContext: LectureLinkContext = { courseId: course.id, lectures };

  const enrichedConcepts = applyLectureInsightsToConcepts(
    rawConcepts,
    lecturePack.insights || [],
    linkContext
  );

  // Group hints by questionId for O(1) lookup across all questions
  const hintsByQuestion: Record<string, QuestionHintInsight[]> = {};
  for (const qh of lecturePack.questionHints || []) {
    if (qh.questionId) {
      if (!hintsByQuestion[qh.questionId]) {
        hintsByQuestion[qh.questionId] = [];
      }
      hintsByQuestion[qh.questionId].push(qh);
    }
  }

  const enrichedQuestions: Question[] = rawQuestions.map((q) => {
    const matchingHints = hintsByQuestion[q.id];
    if (!matchingHints || matchingHints.length === 0) {
      return q;
    }
    return applyLectureHintsToQuestion(q, matchingHints, linkContext);
  });

  return {
    course,
    concepts: enrichedConcepts,
    questions: enrichedQuestions,
    lectures,
    layer2Active: true
  };
}

/** Full Loader: Fetches Base + Lectures + Merges */
export async function loadActiveCourseData(): Promise<MergedCourseData | null> {
  const activeCourseId = getActiveCourseId();
  const layer2Active = isLayer2Enabled();

  const [basePack, lecturePack] = await Promise.all([
    fetchBasePack(activeCourseId),
    fetchLecturePack(activeCourseId)
  ]);

  if (!basePack) return null;

  return mergePacks(basePack, lecturePack, layer2Active);
}
