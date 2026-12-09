import fs from "fs/promises";
import path from "path";
import { CourseUserState, FullBackupPayload, UserQuestionData } from "./types";
import {
  formatBackupString,
  mergeCourseQuestions,
  parseBackupPayload,
  sanitizeCourseId
} from "./backup-format";
import { resolveRuntimeDir } from "./runtime-paths";

const USER_DATA_DIR = resolveRuntimeDir("userdata");

export async function ensureUserDataDir(courseId?: string): Promise<string> {
  await fs.mkdir(USER_DATA_DIR, { recursive: true });
  if (courseId) {
    const courseFolder = path.join(/*turbopackIgnore: true*/ USER_DATA_DIR, courseId.toLowerCase().replace(/[^a-z0-9]/g, ""));
    await fs.mkdir(courseFolder, { recursive: true });
    return courseFolder;
  }
  return USER_DATA_DIR;
}

export function getUserStateFilePath(courseId: string): string {
  const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
  return path.join(/*turbopackIgnore: true*/ USER_DATA_DIR, cleanId, "state.json");
}

export async function getUserCourseState(courseId: string): Promise<CourseUserState> {
  const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
  const filePath = getUserStateFilePath(cleanId);

  try {
    const raw = await fs.readFile(filePath, "utf-8");
    const data: CourseUserState = JSON.parse(raw);
    return {
      courseId: cleanId,
      lastActive: data.lastActive || new Date().toISOString(),
      questions: data.questions || {}
    };
  } catch {
    // Return empty state if file does not exist
    return {
      courseId: cleanId,
      lastActive: new Date().toISOString(),
      questions: {}
    };
  }
}

export async function saveUserCourseState(courseId: string, state: CourseUserState): Promise<boolean> {
  try {
    const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
    await ensureUserDataDir(cleanId);
    const filePath = getUserStateFilePath(cleanId);

    const payload: CourseUserState = {
      courseId: cleanId,
      lastActive: new Date().toISOString(),
      questions: state.questions
    };

    await fs.writeFile(filePath, JSON.stringify(payload, null, 2), "utf-8");
    return true;
  } catch (err) {
    console.error(`Failed to save user state for ${courseId}:`, err);
    return false;
  }
}

export async function saveUserQuestionData(
  courseId: string,
  questionId: string,
  data: UserQuestionData
): Promise<boolean> {
  try {
    const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
    const state = await getUserCourseState(cleanId);

    state.questions[questionId] = {
      ...(state.questions[questionId] || {}),
      ...data,
      updatedAt: new Date().toISOString()
    };

    return await saveUserCourseState(cleanId, state);
  } catch (err) {
    console.error(`Failed to save user question ${questionId} in ${courseId}:`, err);
    return false;
  }
}

export async function getUserQuestionData(
  courseId: string,
  questionId: string
): Promise<UserQuestionData | null> {
  const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");
  const state = await getUserCourseState(cleanId);
  return state.questions[questionId] || null;
}

export async function getAllUserStates(): Promise<Record<string, CourseUserState>> {
  await ensureUserDataDir();
  const result: Record<string, CourseUserState> = {};

  try {
    const entries = await fs.readdir(USER_DATA_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === "uploads") continue;
      const state = await getUserCourseState(entry.name);
      if (Object.keys(state.questions).length > 0) {
        result[entry.name] = state;
      }
    }
  } catch (err) {
    console.error("Error reading all user states:", err);
  }

  return result;
}

export async function exportBackupData(activeCourse?: string): Promise<FullBackupPayload> {
  const courses = await getAllUserStates();
  return {
    app: "course-noting",
    version: 1,
    exportedAt: new Date().toISOString(),
    activeCourse: activeCourse || undefined,
    courses
  };
}

export async function exportBackupString(activeCourse?: string): Promise<string> {
  const payload = await exportBackupData(activeCourse);
  return formatBackupString(payload);
}

export function parseBackupString(raw: string): FullBackupPayload {
  return parseBackupPayload(raw);
}

export async function importBackupPayload(
  payload: FullBackupPayload,
  mode: "merge" | "replace" = "merge"
): Promise<{ restoredCourses: number; restoredQuestions: number; activeCourse?: string }> {
  if (!payload || !payload.courses || typeof payload.courses !== "object") {
    throw new Error("Invalid backup payload structure.");
  }

  if (mode === "replace") {
    await resetAllUserData();
  }

  let restoredCourses = 0;
  let restoredQuestions = 0;

  for (const [courseId, courseData] of Object.entries(payload.courses)) {
    const cleanId = sanitizeCourseId(courseData?.courseId || courseId);
    if (!cleanId) continue;

    let stateToSave: CourseUserState;

    if (mode === "replace") {
      stateToSave = {
        courseId: cleanId,
        lastActive: new Date().toISOString(),
        questions: courseData.questions || {}
      };
    } else {
      const existing = await getUserCourseState(cleanId);
      stateToSave = {
        courseId: cleanId,
        lastActive: new Date().toISOString(),
        questions: mergeCourseQuestions(existing.questions, courseData.questions || {})
      };
    }

    const qCount = Object.keys(stateToSave.questions).length;
    await saveUserCourseState(cleanId, stateToSave);

    restoredCourses += 1;
    restoredQuestions += qCount;
  }

  return { restoredCourses, restoredQuestions, activeCourse: payload.activeCourse };
}

export async function resetAllUserData(courseId?: string): Promise<boolean> {
  try {
    await ensureUserDataDir();
    if (courseId) {
      const cleanId = sanitizeCourseId(courseId);
      if (!cleanId || cleanId === "uploads") return false;
      const targetPath = path.join(/*turbopackIgnore: true*/ USER_DATA_DIR, cleanId);
      await fs.rm(targetPath, { recursive: true, force: true });
      return true;
    }

    const entries = await fs.readdir(USER_DATA_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "README.md" || entry.name === ".gitkeep" || entry.name === "uploads") continue;
      const targetPath = path.join(/*turbopackIgnore: true*/ USER_DATA_DIR, entry.name);
      await fs.rm(targetPath, { recursive: true, force: true });
    }
    return true;
  } catch (err) {
    console.error("Failed to reset user data:", err);
    return false;
  }
}
