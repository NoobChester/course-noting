"use client";

import {
  Concept,
  CourseLecturePack,
  CourseMeta,
  CourseUserState,
  FullBackupPayload,
  LectureNote,
  Question,
  QuestionMeta,
  UserQuestionData
} from "./types";
import { sortConcepts } from "./concept-sort";
import {
  applyLectureHintsToQuestion,
  applyLectureInsightsToConcepts,
  fetchBasePack,
  fetchLecturePack,
  getActiveCourseId,
  isLayer2Enabled,
  mergePacks,
  stripLectureHintsBlock
} from "./pack-loader";
import {
  formatBackupString,
  mergeCourseQuestions,
  sanitizeCourseId
} from "./backup-format";

export const STATIC_USER_STATE_PREFIX = "cn_study_state_";
const LEGACY_USER_PREFIXES = ["cn_progress_", "cn_user_q_", "cn_user_", "math_user_"];

/** Read per-question study state for one course from browser localStorage. */
export function getStaticUserState(courseId: string): Record<string, UserQuestionData> {
  if (typeof window === "undefined") return {};
  try {
    const cleanId = sanitizeCourseId(courseId);
    const raw = localStorage.getItem(`${STATIC_USER_STATE_PREFIX}${cleanId}`);
    return raw ? (JSON.parse(raw) as Record<string, UserQuestionData>) : {};
  } catch {
    return {};
  }
}

/** Persist the full per-question study map for one course into browser localStorage. */
export function saveStaticUserState(courseId: string, questions: Record<string, UserQuestionData>): void {
  if (typeof window === "undefined") return;
  const cleanId = sanitizeCourseId(courseId);
  if (!cleanId) return;
  localStorage.setItem(`${STATIC_USER_STATE_PREFIX}${cleanId}`, JSON.stringify(questions));
}

/** Collect all course study states stored in browser localStorage. */
export function getAllStaticUserStates(): Record<string, CourseUserState> {
  const result: Record<string, CourseUserState> = {};
  if (typeof window === "undefined") return result;

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith(STATIC_USER_STATE_PREFIX)) continue;
    const cleanId = sanitizeCourseId(key.slice(STATIC_USER_STATE_PREFIX.length));
    if (!cleanId) continue;

    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const questions = JSON.parse(raw) as Record<string, UserQuestionData>;
      if (!questions || typeof questions !== "object" || Object.keys(questions).length === 0) {
        continue;
      }
      let latest = "";
      for (const q of Object.values(questions)) {
        if (q?.updatedAt && q.updatedAt > latest) latest = q.updatedAt;
      }
      result[cleanId] = {
        courseId: cleanId,
        lastActive: latest || new Date().toISOString(),
        questions
      };
    } catch {
      // Ignore malformed entry
    }
  }

  return result;
}

/** Build a portable FullBackupPayload from browser localStorage study states. */
export function exportStaticBackupPayload(activeCourse?: string): FullBackupPayload {
  return {
    app: "course-noting",
    version: 1,
    exportedAt: new Date().toISOString(),
    activeCourse: activeCourse ? sanitizeCourseId(activeCourse) : undefined,
    courses: getAllStaticUserStates()
  };
}

/** Build a CNBACKUP:v1:... string from browser localStorage study states. */
export function exportStaticBackupString(activeCourse?: string): string {
  return formatBackupString(exportStaticBackupPayload(activeCourse));
}

/** Restore a FullBackupPayload into browser localStorage under cn_study_state_<courseId>. */
export function importStaticBackupPayload(
  payload: FullBackupPayload,
  mode: "merge" | "replace" = "merge"
): { restoredCourses: number; restoredQuestions: number; activeCourse?: string } {
  if (typeof window === "undefined") {
    return { restoredCourses: 0, restoredQuestions: 0 };
  }

  if (mode === "replace") {
    resetStaticUserStates();
  }

  let restoredCourses = 0;
  let restoredQuestions = 0;

  for (const [courseId, courseData] of Object.entries(payload.courses || {})) {
    const cleanId = sanitizeCourseId(courseData?.courseId || courseId);
    if (!cleanId) continue;

    const incoming = courseData?.questions || {};
    const nextQuestions =
      mode === "replace"
        ? incoming
        : mergeCourseQuestions(getStaticUserState(cleanId), incoming);

    saveStaticUserState(cleanId, nextQuestions);
    restoredCourses += 1;
    restoredQuestions += Object.keys(nextQuestions).length;
  }

  return {
    restoredCourses,
    restoredQuestions,
    activeCourse: payload.activeCourse
  };
}

/** Clear static browser study states for either one course or all courses. */
export function resetStaticUserStates(courseId?: string): void {
  if (typeof window === "undefined") return;
  const cleanId = courseId ? sanitizeCourseId(courseId) : "";
  const toRemove: string[] = [];

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;

    if (cleanId) {
      if (
        key === `${STATIC_USER_STATE_PREFIX}${cleanId}` ||
        key.startsWith(`cn_progress_${cleanId}_`) ||
        key.startsWith(`cn_user_q_${cleanId}_`)
      ) {
        toRemove.push(key);
      }
    } else if (
      key.startsWith(STATIC_USER_STATE_PREFIX) ||
      LEGACY_USER_PREFIXES.some((prefix) => key.startsWith(prefix))
    ) {
      toRemove.push(key);
    }
  }

  toRemove.forEach((key) => localStorage.removeItem(key));
}

/** Save or patch a single question's study state in browser localStorage. */
export function saveStaticUserQuestion(courseId: string, questionId: string, patch: UserQuestionData) {
  if (typeof window === "undefined") return;
  try {
    const cleanId = sanitizeCourseId(courseId);
    const existing = getStaticUserState(cleanId);
    existing[questionId] = {
      ...(existing[questionId] || {}),
      ...patch,
      updatedAt: new Date().toISOString()
    };
    localStorage.setItem(`${STATIC_USER_STATE_PREFIX}${cleanId}`, JSON.stringify(existing));
  } catch (err) {
    console.warn("Failed to persist study state to localStorage:", err);
  }
}

function overlayUserMeta(q: QuestionMeta, user?: UserQuestionData): QuestionMeta {
  if (!user) return q;
  return {
    ...q,
    status: user.status ?? q.status,
    starred: user.starred !== undefined ? Boolean(user.starred) : q.starred,
    sm2: user.sm2 ?? q.sm2,
    updatedAt: user.updatedAt ?? q.updatedAt
  };
}

function overlayUserFull(q: Question, user?: UserQuestionData): Question {
  if (!user) return q;
  return {
    ...overlayUserMeta(q, user),
    content: {
      ...q.content,
      solution: user.solution !== undefined ? user.solution : q.content.solution,
      hints: user.hints !== undefined && user.hints.trim() ? user.hints : q.content.hints
    },
    rawBody: q.rawBody
  };
}

export function resolveCourseId(queryCourse?: string | null): string {
  const fromQuery = queryCourse?.trim().toLowerCase();
  if (fromQuery) return fromQuery;
  const fromStorage = getActiveCourseId()?.trim().toLowerCase();
  return fromStorage || "sample1001";
}

export interface StudyCourseBundle {
  courseId: string;
  courseMeta: CourseMeta | null;
  concepts: Concept[];
  questions: QuestionMeta[];
  lectures: LectureNote[];
  fullQuestionsMap: Record<string, Question>;
  source: "local-api" | "static-pack";
}

const localLecturePackCache = new Map<string, CourseLecturePack | null>();

async function fetchLocalLecturePack(
  courseId: string,
  forceRefresh = false
): Promise<CourseLecturePack | null> {
  const cleanId = courseId.toLowerCase();
  if (!forceRefresh && localLecturePackCache.has(cleanId)) {
    return localLecturePackCache.get(cleanId) ?? null;
  }
  try {
    const res = await fetch(`/api/lectures?course=${encodeURIComponent(cleanId)}`, {
      cache: "no-store"
    });
    if (!res.ok) {
      localLecturePackCache.set(cleanId, null);
      return null;
    }
    const pack = (await res.json()) as CourseLecturePack;
    localLecturePackCache.set(cleanId, pack);
    return pack;
  } catch {
    return null;
  }
}

export async function fetchStudyCourseBundle(
  courseId: string,
  preferLocalApi: boolean
): Promise<StudyCourseBundle> {
  const cleanId = courseId.toLowerCase();

  if (preferLocalApi) {
    try {
      const layer2Active = isLayer2Enabled();
      const [coursesRes, conceptsRes, questionsRes, lecturePack] = await Promise.all([
        fetch("/api/courses", { cache: "no-store" }),
        fetch(`/api/concepts?course=${encodeURIComponent(cleanId)}`, { cache: "no-store" }),
        fetch(`/api/questions?course=${encodeURIComponent(cleanId)}`, { cache: "no-store" }),
        layer2Active ? fetchLocalLecturePack(cleanId, true) : Promise.resolve(null)
      ]);

      if (conceptsRes.ok && questionsRes.ok) {
        const [coursesData, rawConcepts, questions] = await Promise.all([
          coursesRes.ok ? (coursesRes.json() as Promise<CourseMeta[]>) : Promise.resolve([]),
          conceptsRes.json() as Promise<Concept[]>,
          questionsRes.json() as Promise<QuestionMeta[]>
        ]);
        const courseMeta =
          coursesData.find(
            (c) => c.id.toLowerCase() === cleanId || c.code.toLowerCase() === cleanId
          ) || null;

        const baseConcepts = Array.isArray(rawConcepts) ? rawConcepts : [];
        const safeQuestions = Array.isArray(questions) ? questions : [];
        const lectures = lecturePack?.lectures || [];
        const enrichedConcepts =
          layer2Active && lecturePack
            ? applyLectureInsightsToConcepts(baseConcepts, lecturePack.insights || [], {
                courseId: cleanId,
                lectures
              })
            : baseConcepts;

        return {
          courseId: cleanId,
          courseMeta,
          concepts: sortConcepts(enrichedConcepts, "chapter", {
            questions: safeQuestions,
            lectures
          }),
          questions: safeQuestions,
          lectures,
          fullQuestionsMap: {},
          source: "local-api"
        };
      }
    } catch {
      // Fall back to static packs
    }
  }

  // Static pack fallback (GitHub Pages or offline)
  const [basePack, lecturePack] = await Promise.all([
    fetchBasePack(cleanId),
    fetchLecturePack(cleanId)
  ]);

  if (!basePack) {
    return {
      courseId: cleanId,
      courseMeta: null,
      concepts: [],
      questions: [],
      lectures: [],
      fullQuestionsMap: {},
      source: "static-pack"
    };
  }

  const merged = mergePacks(basePack, lecturePack, isLayer2Enabled());
  const userOverlay = getStaticUserState(cleanId);
  const fullMap: Record<string, Question> = {};
  const metaList: QuestionMeta[] = merged.questions.map((q) => {
    const withUser = overlayUserFull(q, userOverlay[q.id]);
    fullMap[q.id] = withUser;
    return withUser;
  });

  // Ensure linkedQuestionIds are populated on concepts
  const conceptsWithLinks = merged.concepts.map((c) => ({
    ...c,
    linkedQuestionIds:
      c.linkedQuestionIds && c.linkedQuestionIds.length > 0
        ? c.linkedQuestionIds
        : metaList.filter((q) => q.concepts?.includes(c.slug)).map((q) => q.id)
  }));

  return {
    courseId: cleanId,
    courseMeta: merged.course,
    concepts: sortConcepts(conceptsWithLinks, "chapter", {
      questions: metaList,
      lectures: merged.lectures
    }),
    questions: metaList,
    lectures: merged.lectures,
    fullQuestionsMap: fullMap,
    source: "static-pack"
  };
}

export async function fetchQuestionDetail(
  courseId: string,
  questionId: string,
  preferLocalApi: boolean,
  staticCache?: Record<string, Question>
): Promise<Question | null> {
  const cleanId = courseId.toLowerCase();

  if (preferLocalApi) {
    try {
      const layer2Active = isLayer2Enabled();
      const [res, lecturePack] = await Promise.all([
        fetch(
          `/api/questions/${encodeURIComponent(questionId)}?course=${encodeURIComponent(cleanId)}`,
          { cache: "no-store" }
        ),
        layer2Active ? fetchLocalLecturePack(cleanId) : Promise.resolve(null)
      ]);
      if (res.ok) {
        const question = (await res.json()) as Question;
        return layer2Active && lecturePack
          ? applyLectureHintsToQuestion(question, lecturePack.questionHints || [], {
              courseId: cleanId,
              lectures: lecturePack.lectures || []
            })
          : question;
      }
    } catch {
      // Fall through to static cache
    }
  }

  if (staticCache && staticCache[questionId]) {
    const userOverlay = getStaticUserState(cleanId);
    return overlayUserFull(staticCache[questionId], userOverlay[questionId]);
  }

  return null;
}

export async function persistQuestionProgress(
  courseId: string,
  question: Question,
  preferLocalApi: boolean
): Promise<{ saved: boolean; mode: "local-api" | "local-storage" }> {
  const cleanId = courseId.toLowerCase();

  const cleanHints = stripLectureHintsBlock(question.content.hints);

  if (preferLocalApi) {
    try {
      const res = await fetch(
        `/api/questions/${encodeURIComponent(question.id)}?course=${encodeURIComponent(cleanId)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: question.status,
            starred: question.starred,
            sm2: question.sm2,
            content: {
              solution: question.content.solution,
              hints: cleanHints
            }
          })
        }
      );
      if (res.ok) {
        return { saved: true, mode: "local-api" };
      }
    } catch {
      // Fall through to localStorage fallback
    }
  }

  saveStaticUserQuestion(cleanId, question.id, {
    status: question.status,
    starred: Boolean(question.starred),
    solution: question.content.solution,
    hints: cleanHints,
    sm2: question.sm2
  });
  return { saved: true, mode: "local-storage" };
}
