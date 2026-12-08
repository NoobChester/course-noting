"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Flame,
  HelpCircle,
  Lightbulb,
  Save,
  Search,
  Star
} from "lucide-react";
import {
  Concept,
  CourseMeta,
  Question,
  QuestionMeta,
  QuestionStatus,
  SM2Rating
} from "@/lib/types";
import { useRuntimeMode } from "@/lib/runtime-mode";
import { setActiveCourseId } from "@/lib/pack-loader";
import { calculateNextSM2, getIntervalPreview, isDueToday } from "@/lib/sm2-service";
import {
  fetchQuestionDetail,
  fetchStudyCourseBundle,
  persistQuestionProgress,
  resolveCourseId
} from "@/lib/study-storage";
import { MathRenderer } from "./MathRenderer";
import { SplitEditor } from "./SplitEditor";
import { ConceptDrawer } from "./ConceptDrawer";

const PAGE_BATCH_SIZE = 60;

const STATUS_OPTIONS: QuestionStatus[] = [
  "Unattempted",
  "In Progress",
  "Needs Review",
  "Mastered"
];

export function QuestionsWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isLocal, isChecking } = useRuntimeMode();

  const queryCourse = searchParams.get("course");
  const queryId = searchParams.get("id");

  const [eventCourseId, setEventCourseId] = useState<string>("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const courseId = useMemo(
    () => resolveCourseId(queryCourse || eventCourseId || null),
    [queryCourse, eventCourseId]
  );

  const bundleKey = `${courseId}:${isLocal}:${reloadNonce}`;
  const [loadedBundleKey, setLoadedBundleKey] = useState<string>("");
  const [courseMeta, setCourseMeta] = useState<CourseMeta | null>(null);
  const [concepts, setConcepts] = useState<Concept[]>([]);
  const [questions, setQuestions] = useState<QuestionMeta[]>([]);
  const staticFullMapRef = useRef<Record<string, Question>>({});

  const [manualId, setManualId] = useState<string>("");
  const [activeQuestion, setActiveQuestion] = useState<Question | null>(null);
  const [loadedDetailKey, setLoadedDetailKey] = useState<string>("");
  const [mobileShowDetail, setMobileShowDetail] = useState<boolean>(Boolean(queryId));

  // Sidebar filters
  const [search, setSearch] = useState("");
  const [selectedTopic, setSelectedTopic] = useState("");
  const [selectedStatus, setSelectedStatus] = useState("");
  const [selectedWeek, setSelectedWeek] = useState("");
  const [onlyStarred, setOnlyStarred] = useState(false);
  const [onlyDue, setOnlyDue] = useState(false);

  const filterKey = `${courseId}|${search}|${selectedTopic}|${selectedStatus}|${selectedWeek}|${onlyStarred}|${onlyDue}`;
  const [limitState, setLimitState] = useState<{ key: string; limit: number }>({
    key: filterKey,
    limit: PAGE_BATCH_SIZE
  });
  const visibleLimit = limitState.key === filterKey ? limitState.limit : PAGE_BATCH_SIZE;

  // Workspace local editing state
  const [solutionDraft, setSolutionDraft] = useState("");
  const [showHints, setShowHints] = useState(false);
  const [showOfficial, setShowOfficial] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState("");

  // Concept quick-peek drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerInitialSlug, setDrawerInitialSlug] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (queryCourse) {
      setActiveCourseId(courseId);
    }
  }, [queryCourse, courseId]);

  useEffect(() => {
    const onCourseChange = (e: Event) => {
      const next = (e as CustomEvent<{ courseId?: string }>).detail?.courseId;
      if (next) {
        setEventCourseId(next.toLowerCase());
        setManualId("");
        setActiveQuestion(null);
        setMobileShowDetail(false);
        setSearch("");
        setSelectedTopic("");
        setSelectedStatus("");
        setSelectedWeek("");
        setOnlyStarred(false);
        setOnlyDue(false);
      }
    };
    const onUserdataChange = () => {
      setReloadNonce((n) => n + 1);
    };
    window.addEventListener("cn_active_course_change", onCourseChange);
    window.addEventListener("cn_userdata_changed", onUserdataChange);
    return () => {
      window.removeEventListener("cn_active_course_change", onCourseChange);
      window.removeEventListener("cn_userdata_changed", onUserdataChange);
    };
  }, []);

  // Load course bundle
  useEffect(() => {
    if (isChecking) return;
    let cancelled = false;

    fetchStudyCourseBundle(courseId, isLocal).then((bundle) => {
      if (cancelled) return;
      setCourseMeta(bundle.courseMeta);
      setConcepts(bundle.concepts);
      setQuestions(bundle.questions);
      staticFullMapRef.current = bundle.fullQuestionsMap;
      setLoadedBundleKey(bundleKey);
    });

    return () => {
      cancelled = true;
    };
  }, [courseId, isLocal, isChecking, bundleKey]);

  const loadingList = isChecking || loadedBundleKey !== bundleKey;

  const selectedId = useMemo(() => {
    if (queryId && questions.some((q) => q.id === queryId)) return queryId;
    if (manualId && questions.some((q) => q.id === manualId)) return manualId;
    return questions[0]?.id || "";
  }, [queryId, manualId, questions]);

  const detailKey = selectedId ? `${courseId}:${selectedId}:${isLocal}:${reloadNonce}` : "";

  // Fetch active question full details whenever selectedId changes
  useEffect(() => {
    if (!selectedId || isChecking) return;
    let cancelled = false;

    fetchQuestionDetail(courseId, selectedId, isLocal, staticFullMapRef.current).then((q) => {
      if (cancelled) return;
      setActiveQuestion(q);
      setSolutionDraft(q?.content.solution || "");
      setShowHints(false);
      setShowOfficial(false);
      setDirty(false);
      setSaveNotice("");
      setLoadedDetailKey(detailKey);
    });

    return () => {
      cancelled = true;
    };
  }, [courseId, selectedId, isLocal, isChecking, detailKey]);

  const loadingDetail = Boolean(selectedId) && loadedDetailKey !== detailKey;

  // Derived filter options
  const topics = useMemo(() => {
    const set = new Set<string>();
    questions.forEach((q) => {
      if (q.topic) set.add(q.topic);
    });
    return Array.from(set);
  }, [questions]);

  const weeks = useMemo(() => {
    const set = new Set<number>();
    questions.forEach((q) => {
      if (q.week > 0) set.add(q.week);
    });
    return Array.from(set).sort((a, b) => a - b);
  }, [questions]);

  const masteredCount = useMemo(
    () => questions.filter((q) => q.status === "Mastered").length,
    [questions]
  );

  const dueCount = useMemo(
    () => questions.filter((q) => isDueToday(q.sm2?.dueDate)).length,
    [questions]
  );

  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      if (search.trim()) {
        const s = search.toLowerCase();
        const match =
          q.title.toLowerCase().includes(s) ||
          String(q.number).includes(s) ||
          q.id.toLowerCase().includes(s) ||
          q.topic.toLowerCase().includes(s) ||
          (q.source && q.source.toLowerCase().includes(s)) ||
          q.concepts.some((c) => c.toLowerCase().includes(s));
        if (!match) return false;
      }
      if (selectedTopic && q.topic !== selectedTopic) return false;
      if (selectedStatus && q.status !== selectedStatus) return false;
      if (selectedWeek && String(q.week) !== selectedWeek) return false;
      if (onlyStarred && !q.starred) return false;
      if (onlyDue && !isDueToday(q.sm2?.dueDate)) return false;
      return true;
    });
  }, [questions, search, selectedTopic, selectedStatus, selectedWeek, onlyStarred, onlyDue]);

  const visibleQuestions = useMemo(
    () => filteredQuestions.slice(0, visibleLimit),
    [filteredQuestions, visibleLimit]
  );

  const activeIndex = useMemo(
    () => filteredQuestions.findIndex((q) => q.id === selectedId),
    [filteredQuestions, selectedId]
  );

  const selectQuestion = useCallback(
    (id: string) => {
      setManualId(id);
      setMobileShowDetail(true);
      router.replace(
        `/questions?course=${encodeURIComponent(courseId)}&id=${encodeURIComponent(id)}`,
        { scroll: false }
      );
    },
    [courseId, router]
  );

  // Persist helper
  const saveProgress = useCallback(
    async (nextQuestion: Question, label?: string) => {
      setSaving(true);
      try {
        const result = await persistQuestionProgress(courseId, nextQuestion, isLocal);
        setActiveQuestion(nextQuestion);
        setQuestions((prev) =>
          prev.map((item) =>
            item.id === nextQuestion.id
              ? {
                  ...item,
                  status: nextQuestion.status,
                  starred: nextQuestion.starred,
                  sm2: nextQuestion.sm2,
                  updatedAt: nextQuestion.updatedAt
                }
              : item
          )
        );
        if (staticFullMapRef.current[nextQuestion.id]) {
          staticFullMapRef.current[nextQuestion.id] = nextQuestion;
        }
        setDirty(false);
        const dest = result.mode === "local-api" ? "userdata/" : "browser storage";
        setSaveNotice(label || `Saved to ${dest}`);
      } finally {
        setSaving(false);
      }
    },
    [courseId, isLocal]
  );

  const handleSaveSolution = useCallback(async () => {
    if (!activeQuestion) return;
    const nextStatus: QuestionStatus =
      activeQuestion.status === "Unattempted" && solutionDraft.trim()
        ? "In Progress"
        : activeQuestion.status;
    const updated: Question = {
      ...activeQuestion,
      status: nextStatus,
      content: {
        ...activeQuestion.content,
        solution: solutionDraft
      },
      updatedAt: new Date().toISOString()
    };
    await saveProgress(updated);
  }, [activeQuestion, solutionDraft, saveProgress]);

  // Ctrl+S / Cmd+S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        if (activeQuestion) {
          e.preventDefault();
          void handleSaveSolution();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeQuestion, handleSaveSolution]);

  const handleStatusChange = async (status: QuestionStatus) => {
    if (!activeQuestion) return;
    await saveProgress(
      {
        ...activeQuestion,
        status,
        content: { ...activeQuestion.content, solution: solutionDraft },
        updatedAt: new Date().toISOString()
      },
      `Marked as ${status}`
    );
  };

  const handleToggleStar = async () => {
    if (!activeQuestion) return;
    const nextStar = !activeQuestion.starred;
    await saveProgress(
      {
        ...activeQuestion,
        starred: nextStar,
        content: { ...activeQuestion.content, solution: solutionDraft },
        updatedAt: new Date().toISOString()
      },
      nextStar ? "Starred" : "Removed star"
    );
  };

  const handleSM2Rate = async (rating: SM2Rating) => {
    if (!activeQuestion) return;
    const nextSm2 = calculateNextSM2(activeQuestion.sm2, rating);
    const nextStatus: QuestionStatus =
      rating === "again"
        ? "Needs Review"
        : rating === "easy" || rating === "good"
        ? "Mastered"
        : "In Progress";

    await saveProgress(
      {
        ...activeQuestion,
        status: nextStatus,
        sm2: nextSm2,
        content: { ...activeQuestion.content, solution: solutionDraft },
        updatedAt: new Date().toISOString()
      },
      `Scheduled next review in ${nextSm2.interval}d (${nextSm2.dueDate})`
    );
  };

  const linkedConceptsForActive = useMemo(() => {
    if (!activeQuestion?.concepts?.length) return [];
    return concepts.filter((c) => activeQuestion.concepts.includes(c.slug));
  }, [concepts, activeQuestion]);

  const courseCode = courseMeta?.code || courseId.toUpperCase();
  const isMathHeavy = useMemo(() => {
    const codeUpper = courseCode.toUpperCase();
    if (/^(MATH|PHYS|STAT|ELEC|COMP)/.test(codeUpper)) return true;
    return Boolean(activeQuestion?.content.prompt.includes("$"));
  }, [courseCode, activeQuestion]);

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
      {/* Compact Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 mb-6 border-b border-zinc-800/90">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
              {courseCode} Questions
            </h1>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-950/90 text-indigo-300 border border-indigo-800/80">
              {questions.length}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
            {masteredCount} mastered • {dueCount} due for review
          </p>
        </div>

        <Link
          href={`/concepts?course=${encodeURIComponent(courseId)}`}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-200 transition self-start sm:self-auto"
        >
          <BookOpen className="w-3.5 h-3.5 text-indigo-400" />
          <span>Concepts Hub ({concepts.length})</span>
          <ArrowRight className="w-3.5 h-3.5 text-zinc-500" />
        </Link>
      </div>

      {loadingList ? (
        <div className="py-24 text-center text-sm text-zinc-500 animate-pulse">
          Loading {courseCode} question bank...
        </div>
      ) : questions.length === 0 ? (
        <div className="py-20 px-6 text-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 space-y-2">
          <HelpCircle className="w-8 h-8 text-zinc-600 mx-auto" />
          <p className="text-sm font-semibold text-zinc-300">No questions in {courseCode} yet</p>
          <p className="text-xs text-zinc-500 max-w-md mx-auto">
            Add Markdown question files under{" "}
            <code className="text-zinc-300">courses/{courseCode}/questions/</code> or switch courses
            from the top bar.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-6 items-start">
          {/* LEFT SIDEBAR: Question List */}
          <aside
            className={`${
              mobileShowDetail ? "hidden lg:flex" : "flex"
            } flex-col gap-3 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6.5rem)]`}
          >
            {/* Search + Compact Filters */}
            <div className="p-3 rounded-2xl bg-zinc-900/70 border border-zinc-800 space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search questions, topics, tags..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                {topics.length > 1 && (
                  <select
                    value={selectedTopic}
                    onChange={(e) => setSelectedTopic(e.target.value)}
                    aria-label="Filter by topic"
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300 focus:outline-none focus:border-indigo-500 truncate"
                  >
                    <option value="">All Topics</option>
                    {topics.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                )}

                <select
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                  aria-label="Filter by status"
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">All Status</option>
                  {STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>

                {weeks.length > 0 && (
                  <select
                    value={selectedWeek}
                    onChange={(e) => setSelectedWeek(e.target.value)}
                    aria-label="Filter by week"
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300 focus:outline-none focus:border-indigo-500"
                  >
                    <option value="">All Weeks</option>
                    {weeks.map((w) => (
                      <option key={w} value={String(w)}>
                        Week {w}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setOnlyStarred((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition cursor-pointer ${
                      onlyStarred
                        ? "bg-amber-950/60 border-amber-500/50 text-amber-300"
                        : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Star className={`w-3 h-3 ${onlyStarred ? "fill-amber-400" : ""}`} />
                    <span>Starred</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOnlyDue((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition cursor-pointer ${
                      onlyDue
                        ? "bg-rose-950/60 border-rose-500/50 text-rose-300"
                        : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Calendar className="w-3 h-3" />
                    <span>Due ({dueCount})</span>
                  </button>
                </div>

                <span className="text-[11px] text-zinc-500 font-mono">
                  {filteredQuestions.length} shown
                </span>
              </div>
            </div>

            {/* Scrollable List */}
            <div className="overflow-y-auto space-y-1.5 pr-1 flex-1">
              {visibleQuestions.length === 0 ? (
                <div className="p-6 text-center text-xs text-zinc-500 rounded-2xl border border-zinc-800/80 bg-zinc-900/30">
                  No questions match your filters.
                </div>
              ) : (
                <>
                  {visibleQuestions.map((q) => {
                    const isActive = q.id === selectedId;
                    const due = isDueToday(q.sm2?.dueDate);
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => selectQuestion(q.id)}
                        className={`w-full text-left p-3 rounded-xl border transition cursor-pointer space-y-1 ${
                          isActive
                            ? "bg-indigo-950/50 border-indigo-500/60 shadow-sm"
                            : "bg-zinc-900/40 border-zinc-800/80 hover:border-zinc-700 hover:bg-zinc-900/80"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <StatusIcon status={q.status} />
                            <span className="text-[10px] font-mono text-zinc-500">
                              {q.number > 0 ? `#${q.number}` : q.id}
                            </span>
                            {q.isDifficult && <Flame className="w-3 h-3 text-rose-400 shrink-0" />}
                            {due && (
                              <span className="px-1.5 py-0.2 rounded bg-rose-950/80 text-rose-300 border border-rose-800/60 text-[9px] font-bold">
                                DUE
                              </span>
                            )}
                          </div>
                          {q.starred && (
                            <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
                          )}
                        </div>
                        <div
                          className={`text-xs font-bold leading-snug line-clamp-2 ${
                            isActive ? "text-white" : "text-zinc-200"
                          }`}
                        >
                          {q.title}
                        </div>
                        <div className="text-[10px] text-zinc-500 truncate">
                          {q.topic}
                          {q.week > 0 ? ` • W${q.week}` : ""}
                        </div>
                      </button>
                    );
                  })}

                  {filteredQuestions.length > visibleLimit && (
                    <button
                      type="button"
                      onClick={() =>
                        setLimitState({ key: filterKey, limit: visibleLimit + PAGE_BATCH_SIZE })
                      }
                      className="w-full py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 transition cursor-pointer"
                    >
                      Show more ({filteredQuestions.length - visibleLimit} remaining)
                    </button>
                  )}
                </>
              )}
            </div>
          </aside>

          {/* RIGHT PANE: Practice Workspace */}
          <section
            className={`${
              mobileShowDetail ? "block" : "hidden lg:block"
            } min-w-0 space-y-5`}
          >
            {loadingDetail ? (
              <div className="p-20 text-center rounded-2xl border border-zinc-800 bg-zinc-900/30 text-sm text-zinc-500 animate-pulse">
                Loading question...
              </div>
            ) : activeQuestion ? (
              <div className="rounded-2xl bg-zinc-900/50 border border-zinc-800/90 overflow-hidden">
                {/* Workspace Top Action Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-3.5 bg-zinc-900/85 border-b border-zinc-800">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMobileShowDetail(false)}
                      className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 text-zinc-200 text-xs font-medium cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>List</span>
                    </button>
                    <span className="text-xs font-mono font-bold text-indigo-300">
                      {activeQuestion.number > 0 ? `#${activeQuestion.number}` : activeQuestion.id}
                    </span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 border border-zinc-700/70">
                      {activeQuestion.topic}
                    </span>
                    {activeQuestion.week > 0 && (
                      <span className="text-[11px] text-zinc-500">Week {activeQuestion.week}</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {/* Status dropdown */}
                    <select
                      value={activeQuestion.status}
                      onChange={(e) => void handleStatusChange(e.target.value as QuestionStatus)}
                      aria-label="Question status"
                      className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-medium text-zinc-200 focus:outline-none focus:border-indigo-500 cursor-pointer"
                    >
                      {STATUS_OPTIONS.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>

                    {/* Star toggle */}
                    <button
                      type="button"
                      onClick={() => void handleToggleStar()}
                      className={`p-1.5 rounded-lg border transition cursor-pointer ${
                        activeQuestion.starred
                          ? "bg-amber-950/60 border-amber-500/50 text-amber-400"
                          : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
                      }`}
                      title={activeQuestion.starred ? "Remove star" : "Star question"}
                    >
                      <Star
                        className={`w-4 h-4 ${activeQuestion.starred ? "fill-amber-400" : ""}`}
                      />
                    </button>

                    {/* Prev / Next */}
                    {filteredQuestions.length > 1 && activeIndex >= 0 && (
                      <div className="flex items-center gap-1 pl-1 border-l border-zinc-800">
                        <button
                          type="button"
                          disabled={activeIndex <= 0}
                          onClick={() => selectQuestion(filteredQuestions[activeIndex - 1].id)}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 text-zinc-200 transition cursor-pointer disabled:cursor-not-allowed"
                          title="Previous question"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={activeIndex >= filteredQuestions.length - 1}
                          onClick={() => selectQuestion(filteredQuestions[activeIndex + 1].id)}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 text-zinc-200 transition cursor-pointer disabled:cursor-not-allowed"
                          title="Next question"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Main Content */}
                <div className="p-5 sm:p-7 space-y-6">
                  {/* Title + Concept Quick-Peek Pills */}
                  <div className="space-y-3">
                    <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                      {activeQuestion.title}
                    </h2>

                    {linkedConceptsForActive.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-zinc-500 font-medium mr-1">
                          Concepts:
                        </span>
                        {linkedConceptsForActive.map((c) => (
                          <button
                            key={c.slug}
                            type="button"
                            onClick={() => {
                              setDrawerInitialSlug(c.slug);
                              setDrawerOpen(true);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-950/60 hover:bg-indigo-900/70 border border-indigo-800/70 text-[11px] font-semibold text-indigo-300 transition cursor-pointer"
                          >
                            <BookOpen className="w-3 h-3" />
                            <span>{c.title}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Prompt */}
                  <div className="p-5 rounded-xl bg-zinc-950/75 border border-zinc-800/90">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">
                      Prompt
                    </div>
                    <MathRenderer content={activeQuestion.content.prompt} />
                  </div>

                  {/* Revealable Hints & Official Rubric/Solution */}
                  {(activeQuestion.content.hints || activeQuestion.content.official) && (
                    <div className="space-y-2.5">
                      {activeQuestion.content.hints && (
                        <div className="rounded-xl border border-amber-900/50 bg-amber-950/15 overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setShowHints((v) => !v)}
                            className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-amber-300 hover:bg-amber-950/25 transition cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <Lightbulb className="w-4 h-4" />
                              <span>{showHints ? "Hide Hints & Cues" : "Reveal Hints & Cues"}</span>
                            </span>
                            <ChevronDown
                              className={`w-4 h-4 transition-transform ${
                                showHints ? "rotate-180" : ""
                              }`}
                            />
                          </button>
                          {showHints && (
                            <div className="px-4 pb-4 pt-1 border-t border-amber-900/40">
                              <MathRenderer content={activeQuestion.content.hints} />
                            </div>
                          )}
                        </div>
                      )}

                      {activeQuestion.content.official && (
                        <div className="rounded-xl border border-emerald-900/50 bg-emerald-950/15 overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setShowOfficial((v) => !v)}
                            className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-emerald-300 hover:bg-emerald-950/25 transition cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              {showOfficial ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                              <span>
                                {showOfficial
                                  ? "Hide Model Answer / Rubric"
                                  : "Reveal Model Answer / Rubric"}
                              </span>
                            </span>
                            <ChevronDown
                              className={`w-4 h-4 transition-transform ${
                                showOfficial ? "rotate-180" : ""
                              }`}
                            />
                          </button>
                          {showOfficial && (
                            <div className="px-4 pb-4 pt-1 border-t border-emerald-900/40">
                              <MathRenderer content={activeQuestion.content.official} />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Personal Response / Solution Editor */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                        Your Response & Notes
                      </label>
                      <div className="flex items-center gap-2.5">
                        {saveNotice && !dirty && (
                          <span className="text-[11px] text-emerald-400 flex items-center gap-1">
                            <Check className="w-3.5 h-3.5" />
                            <span>{saveNotice}</span>
                          </span>
                        )}
                        {dirty && (
                          <span className="text-[11px] text-amber-400">Unsaved changes</span>
                        )}
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSaveSolution()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{saving ? "Saving..." : "Save"}</span>
                        </button>
                      </div>
                    </div>

                    <SplitEditor
                      key={activeQuestion.id}
                      value={solutionDraft}
                      onChange={(val) => {
                        setSolutionDraft(val);
                        setDirty(true);
                      }}
                      defaultShowMathToolbar={isMathHeavy}
                    />
                  </div>

                  {/* SM-2 Spaced Repetition Review Bar */}
                  <div className="p-4 rounded-xl bg-zinc-950/80 border border-zinc-800/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-indigo-400" />
                        <span>Spaced Repetition (SM-2)</span>
                      </div>
                      <p className="text-[11px] text-zinc-500">
                        {activeQuestion.sm2
                          ? `Next review: ${activeQuestion.sm2.dueDate} (interval ${activeQuestion.sm2.interval}d)`
                          : "Rate recall confidence to schedule your next review."}
                      </p>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      {(
                        [
                          {
                            rating: "again",
                            label: "Again",
                            cls: "bg-rose-950/60 hover:bg-rose-900/80 border-rose-700/60 text-rose-200"
                          },
                          {
                            rating: "hard",
                            label: "Hard",
                            cls: "bg-amber-950/60 hover:bg-amber-900/80 border-amber-700/60 text-amber-200"
                          },
                          {
                            rating: "good",
                            label: "Good",
                            cls: "bg-sky-950/60 hover:bg-sky-900/80 border-sky-700/60 text-sky-200"
                          },
                          {
                            rating: "easy",
                            label: "Easy",
                            cls: "bg-emerald-950/60 hover:bg-emerald-900/80 border-emerald-700/60 text-emerald-200"
                          }
                        ] as const
                      ).map(({ rating, label, cls }) => (
                        <button
                          key={rating}
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSM2Rate(rating)}
                          className={`px-2.5 py-1.5 rounded-lg border text-center transition cursor-pointer disabled:opacity-50 ${cls}`}
                        >
                          <div className="text-[11px] font-bold leading-tight">{label}</div>
                          <div className="text-[10px] opacity-80 font-mono">
                            {getIntervalPreview(activeQuestion.sm2, rating)}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-16 text-center rounded-2xl border border-zinc-800 bg-zinc-900/30 text-sm text-zinc-500">
                Select a question from the list to start practicing.
              </div>
            )}
          </section>
        </div>
      )}

      {/* Concept Quick-Peek Drawer */}
      <ConceptDrawer
        key={drawerInitialSlug || "drawer"}
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        concepts={linkedConceptsForActive}
        courseId={courseId}
        initialSlug={drawerInitialSlug}
      />
    </div>
  );
}

function StatusIcon({ status }: { status: QuestionStatus }) {
  switch (status) {
    case "Mastered":
      return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
    case "In Progress":
      return <Clock className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
    case "Needs Review":
      return <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
    default:
      return <HelpCircle className="w-3.5 h-3.5 text-zinc-600 shrink-0" />;
  }
}
