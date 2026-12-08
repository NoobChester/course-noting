import type { ConceptMeta, LectureNote, QuestionMeta } from "./types";

export type ConceptSortMode = "chapter" | "chronological";

export interface ConceptSortOptions {
  questions?: QuestionMeta[];
  lectures?: LectureNote[];
}

export interface ConceptChainNode {
  slug: string;
  directPrereqs: string[];
  directDependents: string[];
  ancestors: Set<string>;
  descendants: Set<string>;
  layer: number;
}

type ConceptLike = ConceptMeta & { content?: string };

const INF = Number.MAX_SAFE_INTEGER;
const CHAPTER_REGEX = /\bCh(?:apter)?\s*0*(\d+)\b/gi;

function parseChapterFromText(text?: string): number | undefined {
  if (!text) return undefined;
  const counts = new Map<number, { count: number; firstIdx: number }>();
  CHAPTER_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CHAPTER_REGEX.exec(text)) !== null) {
    const num = Number.parseInt(match[1], 10);
    if (!Number.isFinite(num) || num <= 0) continue;
    const prev = counts.get(num);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(num, { count: 1, firstIdx: match.index });
    }
  }
  if (counts.size === 0) return undefined;

  let bestNum: number | undefined;
  let bestCount = -1;
  let bestIdx = INF;
  for (const [num, info] of counts.entries()) {
    if (info.count > bestCount || (info.count === bestCount && info.firstIdx < bestIdx)) {
      bestNum = num;
      bestCount = info.count;
      bestIdx = info.firstIdx;
    }
  }
  return bestNum;
}

/**
 * Derive a concept's primary chapter number from explicit frontmatter,
 * linked questions, or chapter citations inside its summary/body.
 */
export function extractConceptChapter(
  concept: ConceptLike,
  linkedQuestions?: QuestionMeta[]
): number | undefined {
  if (typeof concept.chapter === "number" && Number.isFinite(concept.chapter) && concept.chapter > 0) {
    return concept.chapter;
  }

  if (linkedQuestions && linkedQuestions.length > 0) {
    let minQuestionChapter = INF;
    for (const q of linkedQuestions) {
      if (typeof q.chapter === "number" && Number.isFinite(q.chapter) && q.chapter > 0) {
        if (q.chapter < minQuestionChapter) minQuestionChapter = q.chapter;
      } else {
        const fromSource = parseChapterFromText(q.source);
        if (fromSource !== undefined && fromSource < minQuestionChapter) {
          minQuestionChapter = fromSource;
        }
      }
    }
    if (minQuestionChapter < INF) return minQuestionChapter;
  }

  const fromSummary = parseChapterFromText(concept.summary);
  if (fromSummary !== undefined) return fromSummary;

  return parseChapterFromText(concept.content);
}

interface RankMetrics {
  bucket: number;
  order: number;
  weekRank: number;
  chapterRank: number;
  lectureRank: number;
  questionRank: number;
  title: string;
  slug: string;
}

function compareRankMetrics(a: RankMetrics, b: RankMetrics, mode: ConceptSortMode): number {
  if (a.order !== b.order) return a.order - b.order;

  if (mode === "chapter") {
    if (a.chapterRank !== b.chapterRank) return a.chapterRank - b.chapterRank;
    if (a.weekRank !== b.weekRank) return a.weekRank - b.weekRank;
    if (a.questionRank !== b.questionRank) return a.questionRank - b.questionRank;
    if (a.lectureRank !== b.lectureRank) return a.lectureRank - b.lectureRank;
  } else {
    if (a.lectureRank !== b.lectureRank) return a.lectureRank - b.lectureRank;
    if (a.questionRank !== b.questionRank) return a.questionRank - b.questionRank;
    if (a.chapterRank !== b.chapterRank) return a.chapterRank - b.chapterRank;
  }

  const titleCmp = a.title.localeCompare(b.title);
  if (titleCmp !== 0) return titleCmp;
  return a.slug.localeCompare(b.slug);
}

/**
 * Sort concepts deterministically by either:
 * - "chapter" (default): primary chapter order -> intra-chapter prerequisite DAG -> order/week/title
 * - "chronological": week ascending (week <= 0 after positive weeks) -> intra-week prerequisite DAG -> order/lecture/question/title
 */
export function sortConcepts<T extends ConceptLike>(
  concepts: T[],
  mode: ConceptSortMode = "chapter",
  options?: ConceptSortOptions
): T[] {
  if (concepts.length <= 1) return [...concepts];

  const questionsBySlug = new Map<string, QuestionMeta[]>();
  const questionRankBySlug = new Map<string, number>();
  for (const q of options?.questions || []) {
    const qRank = (q.week > 0 ? q.week : 999) * 100000 + (q.number > 0 ? q.number : 99999);
    for (const slug of q.concepts || []) {
      const list = questionsBySlug.get(slug);
      if (list) list.push(q);
      else questionsBySlug.set(slug, [q]);

      const prev = questionRankBySlug.get(slug);
      if (prev === undefined || qRank < prev) {
        questionRankBySlug.set(slug, qRank);
      }
    }
  }

  const lectureRankBySlug = new Map<string, number>();
  for (const lec of options?.lectures || []) {
    const lRank = (lec.week > 0 ? lec.week : 999) * 1000 + (lec.lectureNumber ?? 999);
    for (const slug of lec.linkedConcepts || []) {
      const prev = lectureRankBySlug.get(slug);
      if (prev === undefined || lRank < prev) {
        lectureRankBySlug.set(slug, lRank);
      }
    }
  }

  const metricsBySlug = new Map<string, RankMetrics>();
  const buckets = new Map<number, T[]>();

  for (const concept of concepts) {
    const weekRank = concept.week > 0 ? concept.week : INF;
    const derivedChapter = extractConceptChapter(concept, questionsBySlug.get(concept.slug));
    const chapterRank = derivedChapter ?? INF;
    const bucket = mode === "chapter" ? (derivedChapter ?? weekRank) : weekRank;

    metricsBySlug.set(concept.slug, {
      bucket,
      order: typeof concept.order === "number" && Number.isFinite(concept.order) ? concept.order : INF,
      weekRank,
      chapterRank,
      lectureRank: lectureRankBySlug.get(concept.slug) ?? INF,
      questionRank: questionRankBySlug.get(concept.slug) ?? INF,
      title: concept.title || concept.slug,
      slug: concept.slug
    });

    const group = buckets.get(bucket);
    if (group) group.push(concept);
    else buckets.set(bucket, [concept]);
  }

  const sortedBucketKeys = Array.from(buckets.keys()).sort((a, b) => a - b);
  const result: T[] = [];

  for (const bucketKey of sortedBucketKeys) {
    const group = buckets.get(bucketKey) || [];
    if (group.length <= 1) {
      result.push(...group);
      continue;
    }

    const bySlug = new Map<string, T>();
    const indeg = new Map<string, number>();
    const adj = new Map<string, string[]>();

    for (const item of group) {
      bySlug.set(item.slug, item);
      indeg.set(item.slug, 0);
      adj.set(item.slug, []);
    }

    for (const item of group) {
      const seenPrereqs = new Set<string>();
      for (const pre of item.prerequisites || []) {
        if (pre === item.slug || !bySlug.has(pre) || seenPrereqs.has(pre)) continue;
        seenPrereqs.add(pre);
        adj.get(pre)!.push(item.slug);
        indeg.set(item.slug, (indeg.get(item.slug) || 0) + 1);
      }
    }

    const ready: T[] = [];
    for (const item of group) {
      if ((indeg.get(item.slug) || 0) === 0) {
        ready.push(item);
      }
    }

    const compareItems = (a: T, b: T) =>
      compareRankMetrics(metricsBySlug.get(a.slug)!, metricsBySlug.get(b.slug)!, mode);

    ready.sort(compareItems);

    const orderedSlugs = new Set<string>();
    while (ready.length > 0) {
      const current = ready.shift()!;
      if (orderedSlugs.has(current.slug)) continue;
      orderedSlugs.add(current.slug);
      result.push(current);

      let addedReady = false;
      for (const nextSlug of adj.get(current.slug) || []) {
        const nextDeg = (indeg.get(nextSlug) || 0) - 1;
        indeg.set(nextSlug, nextDeg);
        if (nextDeg === 0 && !orderedSlugs.has(nextSlug)) {
          ready.push(bySlug.get(nextSlug)!);
          addedReady = true;
        }
      }
      if (addedReady) {
        ready.sort(compareItems);
      }
    }

    // Defensive fallback if any cycle exists within this bucket
    if (orderedSlugs.size < group.length) {
      const remaining = group.filter((item) => !orderedSlugs.has(item.slug)).sort(compareItems);
      result.push(...remaining);
    }
  }

  return result;
}

/**
 * Build an indexed prerequisite/dependent DAG across all concepts in a course,
 * including transitive ancestors, transitive descendants, and longest-path layer depth.
 */
export function buildConceptChainIndex<T extends ConceptMeta>(
  concepts: T[]
): Map<string, ConceptChainNode> {
  const validSlugs = new Set(concepts.map((c) => c.slug));
  const directPrereqsMap = new Map<string, string[]>();
  const directDependentsMap = new Map<string, string[]>();

  for (const c of concepts) {
    directPrereqsMap.set(c.slug, []);
    directDependentsMap.set(c.slug, []);
  }

  for (const c of concepts) {
    const seen = new Set<string>();
    for (const pre of c.prerequisites || []) {
      if (pre === c.slug || !validSlugs.has(pre) || seen.has(pre)) continue;
      seen.add(pre);
      directPrereqsMap.get(c.slug)!.push(pre);
      directDependentsMap.get(pre)!.push(c.slug);
    }
  }

  const collectReachable = (startSlug: string, edges: Map<string, string[]>): Set<string> => {
    const visited = new Set<string>();
    const stack = [...(edges.get(startSlug) || [])];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (visited.has(curr) || curr === startSlug) continue;
      visited.add(curr);
      for (const nxt of edges.get(curr) || []) {
        if (!visited.has(nxt)) stack.push(nxt);
      }
    }
    return visited;
  };

  const layerMemo = new Map<string, number>();
  const visiting = new Set<string>();
  const computeLayer = (slug: string): number => {
    const cached = layerMemo.get(slug);
    if (cached !== undefined) return cached;
    if (visiting.has(slug)) return 0; // Break cycle defensively
    visiting.add(slug);
    let maxParentLayer = -1;
    for (const pre of directPrereqsMap.get(slug) || []) {
      const parentLayer = computeLayer(pre);
      if (parentLayer > maxParentLayer) maxParentLayer = parentLayer;
    }
    visiting.delete(slug);
    const layer = maxParentLayer + 1;
    layerMemo.set(slug, layer);
    return layer;
  };

  const index = new Map<string, ConceptChainNode>();
  for (const c of concepts) {
    index.set(c.slug, {
      slug: c.slug,
      directPrereqs: directPrereqsMap.get(c.slug) || [],
      directDependents: directDependentsMap.get(c.slug) || [],
      ancestors: collectReachable(c.slug, directPrereqsMap),
      descendants: collectReachable(c.slug, directDependentsMap),
      layer: computeLayer(c.slug)
    });
  }

  return index;
}
