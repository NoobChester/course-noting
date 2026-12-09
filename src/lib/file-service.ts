import fs from "fs/promises";
import path from "path";
import matter from "gray-matter";
import {
  Question,
  QuestionContent,
  QuestionMeta,
  Concept,
  CourseMeta,
  CourseUserState,
  CourseLecturePack,
  LectureNote
} from "./types";
import { getUserCourseState, saveUserQuestionData } from "./user-service";
import { sortConcepts } from "./concept-sort";
import { resolveRuntimeDir } from "./runtime-paths";

const COURSES_BASE_DIR = resolveRuntimeDir("courses");

export async function getAllRegisteredCourses(): Promise<CourseMeta[]> {
  try {
    const entries = await fs.readdir(/*turbopackIgnore: true*/ COURSES_BASE_DIR, { withFileTypes: true });
    const courses: CourseMeta[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const courseFolder = path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, entry.name);
      const configPath = path.join(/*turbopackIgnore: true*/ courseFolder, "course.json");

      try {
        const configRaw = await fs.readFile(configPath, "utf-8");
        const configData: CourseMeta = JSON.parse(configRaw);
        courses.push({
          ...configData,
          id: configData.id || entry.name.toLowerCase()
        });
      } catch {
        // Fallback if course.json not present
        courses.push({
          id: entry.name.toLowerCase(),
          code: entry.name.toUpperCase(),
          name: entry.name.toUpperCase(),
          logoSymbol: "📚"
        });
      }
    }

    return courses.sort((a, b) => a.code.localeCompare(b.code));
  } catch (err) {
    console.error("Error loading courses from courses/ directory:", err);
    // Check courses.example
    try {
      const exampleDir = path.join(process.cwd(), "courses.example");
      const entries = await fs.readdir(exampleDir, { withFileTypes: true });
      const courses: CourseMeta[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const configPath = path.join(exampleDir, entry.name, "course.json");
        try {
          const configRaw = await fs.readFile(configPath, "utf-8");
          courses.push(JSON.parse(configRaw));
        } catch {
          courses.push({
            id: entry.name.toLowerCase(),
            code: entry.name.toUpperCase(),
            name: entry.name.toUpperCase(),
            logoSymbol: "📚"
          });
        }
      }
      if (courses.length > 0) return courses;
    } catch {}

    return [
      {
        id: "sample1001",
        code: "SAMPLE1001",
        name: "Linear Algebra & Multivariable Calculus (Demo)",
        institution: "Open Demo",
        term: "Showcase",
        logoSymbol: "λ",
        preset: "general"
      }
    ];
  }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function findMatchingFolder(baseDir: string, targetId: string): Promise<string | null> {
  try {
    const entries = await fs.readdir(baseDir);
    for (const entry of entries) {
      if (entry.toLowerCase().replace(/[^a-z0-9]/g, "") === targetId) {
        return path.join(/*turbopackIgnore: true*/ baseDir, entry);
      }
    }
  } catch {}
  return null;
}

export async function resolveCourseFolder(courseId?: string): Promise<string> {
  const targetId = (courseId || "sample1001").toLowerCase().replace(/[^a-z0-9]/g, "");
  const exampleDir = path.join(process.cwd(), "courses.example");

  const localMatch = await findMatchingFolder(COURSES_BASE_DIR, targetId);
  if (localMatch && (await pathExists(path.join(/*turbopackIgnore: true*/ localMatch, "course.json")))) {
    return localMatch;
  }

  const exampleMatch = await findMatchingFolder(exampleDir, targetId);
  if (exampleMatch) {
    return exampleMatch;
  }

  if (localMatch) {
    return localMatch;
  }

  return path.join(exampleDir, "SAMPLE1001");
}

async function resolveCourseSubdir(courseId: string | undefined, subdir: string): Promise<string> {
  const targetId = (courseId || "sample1001").toLowerCase().replace(/[^a-z0-9]/g, "");
  const localMatch = await findMatchingFolder(COURSES_BASE_DIR, targetId);
  if (localMatch && (await pathExists(path.join(/*turbopackIgnore: true*/ localMatch, subdir)))) {
    return path.join(/*turbopackIgnore: true*/ localMatch, subdir);
  }

  const exampleMatch = await findMatchingFolder(path.join(process.cwd(), "courses.example"), targetId);
  if (exampleMatch && (await pathExists(path.join(/*turbopackIgnore: true*/ exampleMatch, subdir)))) {
    return path.join(/*turbopackIgnore: true*/ exampleMatch, subdir);
  }

  const courseFolder = await resolveCourseFolder(courseId);
  return path.join(/*turbopackIgnore: true*/ courseFolder, subdir);
}

export async function resolveQuestionsDir(courseId?: string): Promise<string> {
  return resolveCourseSubdir(courseId, "questions");
}

export async function resolveConceptsDir(courseId?: string): Promise<string> {
  return resolveCourseSubdir(courseId, "concepts");
}

export async function resolveLecturesDir(courseId?: string): Promise<string> {
  return resolveCourseSubdir(courseId, "lectures");
}

export async function getCourseMeta(courseId?: string): Promise<CourseMeta | null> {
  const cleanId = (courseId || "sample1001").toLowerCase().replace(/[^a-z0-9]/g, "");
  try {
    const folder = await resolveCourseFolder(cleanId);
    const raw = await fs.readFile(path.join(/*turbopackIgnore: true*/ folder, "course.json"), "utf-8");
    const data = JSON.parse(raw) as CourseMeta;
    return { ...data, id: data.id || cleanId };
  } catch {
    return null;
  }
}

export function parseQuestionSections(body: string): QuestionContent {
  const sections: QuestionContent = {
    prompt: "",
    hints: "",
    solution: "",
    official: ""
  };

  const parts = body.split(/<!--\s*split:(\w+)\s*-->/);
  const initial = parts[0] || "";
  sections.prompt = initial.replace(/^###\s*Prompt\s*/m, "").trim();

  for (let i = 1; i < parts.length; i += 2) {
    const key = parts[i];
    const text = parts[i + 1] || "";
    if (key === "hints") {
      sections.hints = text.replace(/^###\s*Hints\s*(&\s*Key\s*Steps)?\s*/m, "").trim();
    } else if (key === "solution") {
      sections.solution = text.replace(/^###\s*My\s*Solution\s*/m, "").trim();
    } else if (key === "official") {
      sections.official = text.replace(/^###\s*(Official\s*Answer|Model\s*(\/\s*Official)?\s*Solution(\s*Notes)?)\s*/m, "").trim();
    }
  }

  return sections;
}

export function serializeQuestionSections(content: QuestionContent): string {
  return `### Prompt
${content.prompt.trim()}

<!-- split:hints -->
### Hints & Key Steps
${content.hints.trim()}

<!-- split:solution -->
### My Solution
${content.solution.trim()}

<!-- split:official -->
### Official Answer / Solution Notes
${content.official.trim()}
`;
}

function buildQuestionMeta(
  data: Record<string, unknown>,
  fallbackId: string,
  userState?: CourseUserState
): QuestionMeta {
  const qId = (typeof data.id === "string" && data.id) || fallbackId;
  const userData = userState?.questions[qId];

  return {
    id: qId,
    number: typeof data.number === "number" ? data.number : 0,
    title: typeof data.title === "string" ? data.title : "Untitled Question",
    week: typeof data.week === "number" ? data.week : 0,
    topic: typeof data.topic === "string" ? data.topic : "General",
    difficulty: typeof data.difficulty === "number" ? data.difficulty : 2,
    isDifficult: Boolean(data.isDifficult),
    isNonExaminable: Boolean(data.isNonExaminable),
    status: (userData?.status || data.status || "Unattempted") as QuestionMeta["status"],
    concepts: Array.isArray(data.concepts) ? (data.concepts as string[]) : [],
    source: typeof data.source === "string" ? data.source : "",
    snipUrl: userData?.snipUrl || (typeof data.snipUrl === "string" ? data.snipUrl : ""),
    starred: userData?.starred !== undefined ? Boolean(userData.starred) : Boolean(data.starred),
    sm2: userData?.sm2,
    createdAt: typeof data.createdAt === "string" ? data.createdAt : new Date().toISOString(),
    updatedAt:
      userData?.updatedAt ||
      (typeof data.updatedAt === "string" ? data.updatedAt : new Date().toISOString())
  };
}

function buildFullQuestion(
  data: Record<string, unknown>,
  content: string,
  fallbackId: string,
  userState?: CourseUserState
): Question {
  const meta = buildQuestionMeta(data, fallbackId, userState);
  const parsedContent = parseQuestionSections(content);
  const userData = userState?.questions[meta.id];

  if (userData) {
    if (userData.solution !== undefined) {
      parsedContent.solution = userData.solution;
    }
    if (userData.hints !== undefined && userData.hints.trim()) {
      parsedContent.hints = userData.hints;
    }
  }

  return {
    ...meta,
    canvasData: userData?.canvasData,
    lastProofReview: userData?.lastProofReview,
    content: parsedContent,
    rawBody: content
  };
}

export async function getAllQuestions(courseId?: string): Promise<QuestionMeta[]> {
  try {
    const cleanCourseId = (courseId || "sample1001").toLowerCase().replace(/[^a-z0-9]/g, "");
    const dir = await resolveQuestionsDir(cleanCourseId);
    const files = await fs.readdir(dir);
    const questions: QuestionMeta[] = [];

    const userState = await getUserCourseState(cleanCourseId);

    for (const file of files) {
      if (!file.endsWith(".md")) continue;
      const filePath = path.join(/*turbopackIgnore: true*/ dir, file);
      const fileContent = await fs.readFile(filePath, "utf-8");
      const { data } = matter(fileContent);
      questions.push(buildQuestionMeta(data, file.replace(/\.md$/, ""), userState));
    }

    return questions.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
  } catch (err) {
    console.error("Error reading questions:", err);
    return [];
  }
}

export async function getAllQuestionsFull(
  courseId?: string,
  options?: { includeUserOverlay?: boolean }
): Promise<Question[]> {
  try {
    const cleanCourseId = (courseId || "sample1001").toLowerCase().replace(/[^a-z0-9]/g, "");
    const dir = await resolveQuestionsDir(cleanCourseId);
    const files = await fs.readdir(dir);
    const questions: Question[] = [];

    const includeOverlay = options?.includeUserOverlay !== false;
    const userState = includeOverlay ? await getUserCourseState(cleanCourseId) : undefined;

    for (const file of files) {
      if (!file.endsWith(".md")) continue;
      const filePath = path.join(/*turbopackIgnore: true*/ dir, file);
      const fileContent = await fs.readFile(filePath, "utf-8");
      const { data, content } = matter(fileContent);
      questions.push(buildFullQuestion(data, content, file.replace(/\.md$/, ""), userState));
    }

    return questions.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
  } catch (err) {
    console.error("Error reading full questions:", err);
    return [];
  }
}

export async function getQuestionById(id: string, courseId?: string): Promise<Question | null> {
  try {
    const cleanCourseId = (courseId || "sample1001").toLowerCase().replace(/[^a-z0-9]/g, "");
    const dir = await resolveQuestionsDir(cleanCourseId);
    const filePath = path.join(/*turbopackIgnore: true*/ dir, `${id}.md`);
    const fileContent = await fs.readFile(filePath, "utf-8");
    const { data, content } = matter(fileContent);
    const userState = await getUserCourseState(cleanCourseId);
    return buildFullQuestion(data, content, id, userState);
  } catch (err) {
    console.error(`Error reading question ${id}:`, err);
    return null;
  }
}

export async function saveQuestion(question: Question, courseId?: string): Promise<boolean> {
  try {
    const cleanCourseId = (courseId || "sample1001").toLowerCase().replace(/[^a-z0-9]/g, "");

    // Dedicate user modifications to userdata/
    const success = await saveUserQuestionData(cleanCourseId, question.id, {
      status: question.status,
      starred: Boolean(question.starred),
      solution: question.content.solution,
      hints: question.content.hints,
      snipUrl: question.snipUrl || "",
      canvasData: question.canvasData,
      sm2: question.sm2,
      lastProofReview: question.lastProofReview
    });

    return success;
  } catch (err) {
    console.error(`Error saving user question ${question.id}:`, err);
    return false;
  }
}

export async function createOrUpdateMasterQuestion(question: Question, courseId?: string): Promise<boolean> {
  try {
    const dir = await resolveQuestionsDir(courseId);
    await fs.mkdir(dir, { recursive: true });
    const filePath = path.join(/*turbopackIgnore: true*/ dir, `${question.id}.md`);
    const serializedBody = serializeQuestionSections(question.content);

    const frontmatterData = {
      id: question.id,
      number: question.number,
      title: question.title,
      week: question.week,
      topic: question.topic,
      difficulty: question.difficulty,
      isDifficult: Boolean(question.isDifficult),
      isNonExaminable: Boolean(question.isNonExaminable),
      status: question.status,
      concepts: question.concepts,
      source: question.source || "",
      snipUrl: question.snipUrl || "",
      starred: Boolean(question.starred),
      createdAt: question.createdAt,
      updatedAt: new Date().toISOString()
    };

    const fileContent = matter.stringify(serializedBody, frontmatterData);
    await fs.writeFile(filePath, fileContent, "utf-8");
    return true;
  } catch (err) {
    console.error(`Error creating master question ${question.id}:`, err);
    return false;
  }
}

export async function getAllConcepts(courseId?: string): Promise<Concept[]> {
  try {
    const dir = await resolveConceptsDir(courseId);
    const files = await fs.readdir(/*turbopackIgnore: true*/ dir);
    const concepts: Concept[] = [];
    const allQuestions = await getAllQuestions(courseId);

    for (const file of files) {
      if (!file.endsWith(".md")) continue;
      const filePath = path.join(/*turbopackIgnore: true*/ dir, file);
      const fileContent = await fs.readFile(filePath, "utf-8");
      const { data, content } = matter(fileContent);

      const slug = data.slug || file.replace(/\.md$/, "");
      const linked = allQuestions
        .filter((q) => q.concepts.includes(slug))
        .map((q) => q.id);

      concepts.push({
        slug,
        title: data.title || "Untitled Concept",
        week: typeof data.week === "number" ? data.week : 0,
        ...(typeof data.chapter === "number" ? { chapter: data.chapter } : {}),
        ...(typeof data.order === "number" ? { order: data.order } : {}),
        category: data.category || "General",
        summary: data.summary || "",
        prerequisites: Array.isArray(data.prerequisites) ? data.prerequisites : [],
        content,
        linkedQuestionIds: linked
      });
    }

    return sortConcepts(concepts, "chapter", { questions: allQuestions });
  } catch (err) {
    console.error("Error reading concepts:", err);
    return [];
  }
}

export async function getConceptBySlug(slug: string, courseId?: string): Promise<Concept | null> {
  try {
    const dir = await resolveConceptsDir(courseId);
    const filePath = path.join(/*turbopackIgnore: true*/ dir, `${slug}.md`);
    const fileContent = await fs.readFile(filePath, "utf-8");
    const { data, content } = matter(fileContent);

    const allQuestions = await getAllQuestions(courseId);
    const linked = allQuestions
      .filter((q) => q.concepts.includes(slug))
      .map((q) => q.id);

    return {
      slug: data.slug || slug,
      title: data.title || "Untitled Concept",
      week: typeof data.week === "number" ? data.week : 0,
      ...(typeof data.chapter === "number" ? { chapter: data.chapter } : {}),
      ...(typeof data.order === "number" ? { order: data.order } : {}),
      category: data.category || "General",
      summary: data.summary || "",
      prerequisites: Array.isArray(data.prerequisites) ? data.prerequisites : [],
      content,
      linkedQuestionIds: linked
    };
  } catch (err) {
    console.error(`Error reading concept ${slug}:`, err);
    return null;
  }
}

export async function createOrUpdateConcept(concept: Concept, courseId?: string): Promise<boolean> {
  try {
    const dir = await resolveConceptsDir(courseId);
    await fs.mkdir(dir, { recursive: true });
    const safeSlug = concept.slug.replace(/[^a-zA-Z0-9_-]/g, "") || "concept";
    const filePath = path.join(/*turbopackIgnore: true*/ dir, `${safeSlug}.md`);
    const frontmatterData = {
      slug: safeSlug,
      title: concept.title,
      week: concept.week,
      ...(typeof concept.chapter === "number" ? { chapter: concept.chapter } : {}),
      ...(typeof concept.order === "number" ? { order: concept.order } : {}),
      category: concept.category || "General",
      summary: concept.summary || "",
      prerequisites: Array.isArray(concept.prerequisites) ? concept.prerequisites : []
    };
    const fileContent = matter.stringify(concept.content || "", frontmatterData);
    await fs.writeFile(filePath, fileContent, "utf-8");
    return true;
  } catch (err) {
    console.error(`Error writing concept ${concept.slug}:`, err);
    return false;
  }
}

export async function getAllLectures(courseId?: string): Promise<LectureNote[]> {
  const cleanId = (courseId || "sample1001").toLowerCase().replace(/[^a-z0-9]/g, "");
  try {
    const dir = await resolveLecturesDir(cleanId);
    const files = await fs.readdir(dir);
    const lectures: LectureNote[] = [];

    for (const file of files) {
      if (!file.endsWith(".md")) continue;
      const filePath = path.join(/*turbopackIgnore: true*/ dir, file);
      const raw = await fs.readFile(filePath, "utf-8");
      const { data, content } = matter(raw);
      const lecId = (typeof data.id === "string" && data.id) || file.replace(/\.md$/, "");

      lectures.push({
        id: lecId,
        week: typeof data.week === "number" ? data.week : 0,
        lectureNumber: typeof data.lectureNumber === "number" ? data.lectureNumber : undefined,
        title: typeof data.title === "string" ? data.title : lecId,
        date: typeof data.date === "string" ? data.date : "",
        echo360Url: typeof data.echo360Url === "string" ? data.echo360Url : "",
        topics: Array.isArray(data.topics) ? data.topics : [],
        sourceSlides: typeof data.sourceSlides === "string" ? data.sourceSlides : "",
        sourceTranscript: typeof data.sourceTranscript === "string" ? data.sourceTranscript : "",
        sourceAudio: typeof data.sourceAudio === "string" ? data.sourceAudio : "",
        linkedConcepts: Array.isArray(data.linkedConcepts) ? data.linkedConcepts : [],
        linkedQuestions: Array.isArray(data.linkedQuestions) ? data.linkedQuestions : [],
        insights: Array.isArray(data.insights) ? data.insights : [],
        questionHints: Array.isArray(data.questionHints) ? data.questionHints : [],
        createdAt: typeof data.createdAt === "string" ? data.createdAt : new Date().toISOString(),
        updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : new Date().toISOString(),
        content
      });
    }

    if (lectures.length > 0) {
      return lectures.sort((a, b) => a.week - b.week || (a.lectureNumber || 0) - (b.lectureNumber || 0));
    }
  } catch {
    // Fallback to public/data/<id>_lectures.json
  }

  try {
    const lecJsonPath = path.join(
      /*turbopackIgnore: true*/ process.cwd(),
      "public",
      "data",
      `${cleanId}_lectures.json`
    );
    const raw = await fs.readFile(lecJsonPath, "utf-8");
    const parsed = JSON.parse(raw) as CourseLecturePack;
    return Array.isArray(parsed.lectures) ? parsed.lectures : [];
  } catch {
    return [];
  }
}
