import { BackupStats, CourseUserState, FullBackupPayload, UserQuestionData } from "./types";

export const BACKUP_PREFIX = "CNBACKUP:v1:";

/** Normalize a course identifier to lowercase alphanumeric. */
export function sanitizeCourseId(courseId: string): string {
  return courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Encode a UTF-8 string into Base64 safely in both Node and browser environments. */
export function encodeUtf8Base64(input: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(input, "utf-8").toString("base64");
  }
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Decode a Base64 string back into UTF-8 safely in both Node and browser environments. */
export function decodeUtf8Base64(b64: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(b64, "base64").toString("utf-8");
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/** Format a FullBackupPayload as a portable CNBACKUP:v1:... string. */
export function formatBackupString(payload: FullBackupPayload): string {
  return `${BACKUP_PREFIX}${encodeUtf8Base64(JSON.stringify(payload))}`;
}

/** Compute aggregated progress statistics for a FullBackupPayload. */
export function computeBackupStats(payload: FullBackupPayload): BackupStats {
  let totalQuestionsWithData = 0;
  let totalMastered = 0;
  let totalStarred = 0;
  let totalWithSolutions = 0;

  const courses = payload?.courses || {};
  for (const course of Object.values(courses)) {
    for (const q of Object.values(course?.questions || {})) {
      totalQuestionsWithData += 1;
      if (q?.status === "Mastered") totalMastered += 1;
      if (q?.starred) totalStarred += 1;
      if (q?.solution && q.solution.trim()) totalWithSolutions += 1;
    }
  }

  return {
    totalCourses: Object.keys(courses).length,
    totalQuestionsWithData,
    totalMastered,
    totalStarred,
    totalWithSolutions
  };
}

/** Merge two per-course UserQuestionData maps without losing partial fields. */
export function mergeCourseQuestions(
  existing: Record<string, UserQuestionData>,
  incoming: Record<string, UserQuestionData>
): Record<string, UserQuestionData> {
  const merged: Record<string, UserQuestionData> = { ...existing };
  for (const [qId, qData] of Object.entries(incoming || {})) {
    merged[qId] = {
      ...(merged[qId] || {}),
      ...qData
    };
  }
  return merged;
}

/** Parse a CNBACKUP:v1 string, raw JSON, or generic Base64 backup into a FullBackupPayload. */
export function parseBackupPayload(raw: string): FullBackupPayload {
  const trimmed = raw.trim();
  let parsed: unknown;

  if (trimmed.startsWith(BACKUP_PREFIX)) {
    const b64 = trimmed.slice(BACKUP_PREFIX.length);
    parsed = JSON.parse(decodeUtf8Base64(b64));
  } else if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    parsed = JSON.parse(trimmed);
  } else {
    try {
      const decoded = decodeUtf8Base64(trimmed);
      if (decoded.trim().startsWith("{")) {
        parsed = JSON.parse(decoded);
      }
    } catch {
      // Fall through to error
    }
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("courses" in parsed) ||
    typeof (parsed as { courses?: unknown }).courses !== "object" ||
    (parsed as { courses?: unknown }).courses === null
  ) {
    throw new Error(
      "Invalid save string format. Must be a CNBACKUP:v1 string or valid JSON FullBackupPayload."
    );
  }

  const candidate = parsed as FullBackupPayload;
  const normalizedCourses: Record<string, CourseUserState> = {};
  for (const [key, value] of Object.entries(candidate.courses)) {
    const cleanId = sanitizeCourseId(value?.courseId || key);
    if (!cleanId) continue;
    normalizedCourses[cleanId] = {
      courseId: cleanId,
      lastActive: value?.lastActive || candidate.exportedAt || new Date().toISOString(),
      questions: value?.questions && typeof value.questions === "object" ? value.questions : {}
    };
  }

  return {
    app: "course-noting",
    version: typeof candidate.version === "number" ? candidate.version : 1,
    exportedAt: candidate.exportedAt || new Date().toISOString(),
    activeCourse: candidate.activeCourse ? sanitizeCourseId(candidate.activeCourse) : undefined,
    courses: normalizedCourses
  };
}
