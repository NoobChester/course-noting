"use client";

import { Concept, CourseMeta, Question, QuestionMeta, UserQuestionData } from "./types";
import { fetchBasePack, fetchLecturePack, getActiveCourseId, isLayer2Enabled, mergePacks } from "./pack-loader";

const STATIC_USER_STATE_PREFIX = "cn_study_state_";

function getStaticUserState(courseId: string): Record<string, UserQuestionData> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(`${STATIC_USER_STATE_PREFIX}${courseId.toLowerCase()}`);
    return raw ? (JSON.parse(raw) as Record<string, UserQuestionData>) : {};
  } catch {
    return {};
  }
}

function saveStaticUserQuestion(courseId: string, questionId: string, patch: UserQuestionData) {
  if (typeof window === "undefined") return;
  try {
    const cleanId = courseId.toLowerCase();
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
  fullQuestionsMap: Record<string, Question>;
  source: "local-api" | "static-pack";
}

export async function fetchStudyCourseBundle(
  courseId: string,
  preferLocalApi: boolean
): Promise<StudyCourseBundle> {
  const cleanId = courseId.toLowerCase();

  if (preferLocalApi) {
    try {
      const [coursesRes, conceptsRes, questionsRes] = await Promise.all([
        fetch("/api/courses", { cache: "no-store" }),
        fetch(`/api/concepts?course=${encodeURIComponent(cleanId)}`, { cache: "no-store" }),
        fetch(`/api/questions?course=${encodeURIComponent(cleanId)}`, { cache: "no-store" })
      ]);

      if (conceptsRes.ok && questionsRes.ok) {
        const [coursesData, concepts, questions] = await Promise.all([
          coursesRes.ok ? (coursesRes.json() as Promise<CourseMeta[]>) : Promise.resolve([]),
          conceptsRes.json() as Promise<Concept[]>,
          questionsRes.json() as Promise<QuestionMeta[]>
        ]);
        const courseMeta =
          coursesData.find(
            (c) => c.id.toLowerCase() === cleanId || c.code.toLowerCase() === cleanId
          ) || null;

        return {
          courseId: cleanId,
          courseMeta,
          concepts: Array.isArray(concepts) ? concepts : [],
          questions: Array.isArray(questions) ? questions : [],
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
    concepts: conceptsWithLinks,
    questions: metaList,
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
      const res = await fetch(
        `/api/questions/${encodeURIComponent(questionId)}?course=${encodeURIComponent(cleanId)}`,
        { cache: "no-store" }
      );
      if (res.ok) {
        return (await res.json()) as Question;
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
              hints: question.content.hints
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
    hints: question.content.hints,
    sm2: question.sm2
  });
  return { saved: true, mode: "local-storage" };
}
