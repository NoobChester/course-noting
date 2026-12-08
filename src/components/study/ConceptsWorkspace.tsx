"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  HelpCircle,
  Layers,
  Search,
  Sparkles
} from "lucide-react";
import { Concept, CourseMeta, QuestionMeta } from "@/lib/types";
import { useRuntimeMode } from "@/lib/runtime-mode";
import { setActiveCourseId } from "@/lib/pack-loader";
import { fetchStudyCourseBundle, resolveCourseId } from "@/lib/study-storage";
import { MathRenderer } from "./MathRenderer";

export function ConceptsWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isLocal, isChecking } = useRuntimeMode();

  const queryCourse = searchParams.get("course");
  const querySlug = searchParams.get("slug");

  const [eventCourseId, setEventCourseId] = useState<string>("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const courseId = useMemo(
    () => resolveCourseId(queryCourse || eventCourseId || null),
    [queryCourse, eventCourseId]
  );

  const bundleKey = `${courseId}:${isLocal}:${reloadNonce}`;
  const [loadedKey, setLoadedKey] = useState<string>("");
  const [courseMeta, setCourseMeta] = useState<CourseMeta | null>(null);
  const [concepts, setConcepts] = useState<Concept[]>([]);
  const [questions, setQuestions] = useState<QuestionMeta[]>([]);

  const [manualSlug, setManualSlug] = useState<string>("");
  const [mobileShowDetail, setMobileShowDetail] = useState<boolean>(Boolean(querySlug));

  // Sidebar filters
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedWeek, setSelectedWeek] = useState("");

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
        setManualSlug("");
        setMobileShowDetail(false);
        setSearch("");
        setSelectedCategory("");
        setSelectedWeek("");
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
      setLoadedKey(bundleKey);
    });

    return () => {
      cancelled = true;
    };
  }, [courseId, isLocal, isChecking, bundleKey]);

  const loading = isChecking || loadedKey !== bundleKey;

  const categories = useMemo(() => {
    const set = new Set<string>();
    concepts.forEach((c) => {
      if (c.category) set.add(c.category);
    });
    return Array.from(set);
  }, [concepts]);

  const weeks = useMemo(() => {
    const set = new Set<number>();
    concepts.forEach((c) => {
      if (c.week > 0) set.add(c.week);
    });
    return Array.from(set).sort((a, b) => a - b);
  }, [concepts]);

  const filteredConcepts = useMemo(() => {
    return concepts.filter((c) => {
      if (search.trim()) {
        const q = search.toLowerCase();
        const match =
          c.title.toLowerCase().includes(q) ||
          c.summary.toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q) ||
          c.slug.toLowerCase().includes(q);
        if (!match) return false;
      }
      if (selectedCategory && c.category !== selectedCategory) return false;
      if (selectedWeek && String(c.week) !== selectedWeek) return false;
      return true;
    });
  }, [concepts, search, selectedCategory, selectedWeek]);

  const effectiveSlug = useMemo(() => {
    if (querySlug && concepts.some((c) => c.slug === querySlug)) return querySlug;
    if (manualSlug && concepts.some((c) => c.slug === manualSlug)) return manualSlug;
    return filteredConcepts[0]?.slug || concepts[0]?.slug || "";
  }, [querySlug, manualSlug, concepts, filteredConcepts]);

  const activeConcept = useMemo(
    () => concepts.find((c) => c.slug === effectiveSlug) || null,
    [concepts, effectiveSlug]
  );

  const activeIndex = useMemo(() => {
    if (!activeConcept) return -1;
    return filteredConcepts.findIndex((c) => c.slug === activeConcept.slug);
  }, [filteredConcepts, activeConcept]);

  const selectConcept = useCallback(
    (slug: string) => {
      setManualSlug(slug);
      setMobileShowDetail(true);
      router.replace(
        `/concepts?course=${encodeURIComponent(courseId)}&slug=${encodeURIComponent(slug)}`,
        { scroll: false }
      );
    },
    [courseId, router]
  );

  const linkedQuestions = useMemo(() => {
    if (!activeConcept) return [];
    return questions.filter((q) => q.concepts?.includes(activeConcept.slug));
  }, [questions, activeConcept]);

  const masteredLinked = linkedQuestions.filter((q) => q.status === "Mastered").length;
  const courseCode = courseMeta?.code || courseId.toUpperCase();

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
      {/* Compact Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 mb-6 border-b border-zinc-800/90">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
              {courseCode} Concepts
            </h1>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-950/90 text-indigo-300 border border-indigo-800/80">
              {concepts.length}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
            {courseMeta?.name || "Core frameworks, definitions, and reference guides"}
          </p>
        </div>

        <Link
          href={`/questions?course=${encodeURIComponent(courseId)}`}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-200 transition self-start sm:self-auto"
        >
          <Layers className="w-3.5 h-3.5 text-indigo-400" />
          <span>Practice Questions ({questions.length})</span>
          <ArrowRight className="w-3.5 h-3.5 text-zinc-500" />
        </Link>
      </div>

      {loading ? (
        <div className="py-24 text-center text-sm text-zinc-500 animate-pulse">
          Loading {courseCode} concepts...
        </div>
      ) : concepts.length === 0 ? (
        <div className="py-20 px-6 text-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 space-y-2">
          <BookOpen className="w-8 h-8 text-zinc-600 mx-auto" />
          <p className="text-sm font-semibold text-zinc-300">No concepts in {courseCode} yet</p>
          <p className="text-xs text-zinc-500 max-w-md mx-auto">
            Add Markdown files under <code className="text-zinc-300">courses/{courseCode}/concepts/</code> or switch to another course from the top bar.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6 items-start">
          {/* LEFT SIDEBAR: Concept List */}
          <aside
            className={`${
              mobileShowDetail ? "hidden lg:flex" : "flex"
            } flex-col gap-3 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6.5rem)]`}
          >
            {/* Search & Filters */}
            <div className="p-3 rounded-2xl bg-zinc-900/70 border border-zinc-800 space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search concepts..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500"
                />
              </div>

              {(categories.length > 1 || weeks.length > 0) && (
                <div className="flex items-center gap-2">
                  {categories.length > 1 && (
                    <select
                      value={selectedCategory}
                      onChange={(e) => setSelectedCategory(e.target.value)}
                      aria-label="Filter by category"
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300 focus:outline-none focus:border-indigo-500"
                    >
                      <option value="">All Categories</option>
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  )}

                  {weeks.length > 0 && (
                    <select
                      value={selectedWeek}
                      onChange={(e) => setSelectedWeek(e.target.value)}
                      aria-label="Filter by week"
                      className="w-28 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300 focus:outline-none focus:border-indigo-500"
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
              )}
            </div>

            {/* Scrollable List */}
            <div className="overflow-y-auto space-y-1.5 pr-1 flex-1">
              {filteredConcepts.length === 0 ? (
                <div className="p-6 text-center text-xs text-zinc-500 rounded-2xl border border-zinc-800/80 bg-zinc-900/30">
                  No concepts match your filter.
                </div>
              ) : (
                filteredConcepts.map((c) => {
                  const isActive = activeConcept?.slug === c.slug;
                  const qCount = c.linkedQuestionIds?.length || 0;
                  return (
                    <button
                      key={c.slug}
                      type="button"
                      onClick={() => selectConcept(c.slug)}
                      className={`w-full text-left p-3.5 rounded-xl border transition cursor-pointer space-y-1 ${
                        isActive
                          ? "bg-indigo-950/50 border-indigo-500/60 shadow-sm"
                          : "bg-zinc-900/40 border-zinc-800/80 hover:border-zinc-700 hover:bg-zinc-900/80"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] font-semibold">
                        <span className={isActive ? "text-indigo-300" : "text-zinc-500"}>
                          {c.week > 0 ? `W${c.week} • ` : ""}
                          {c.category}
                        </span>
                        {qCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-zinc-950/80 border border-zinc-800 text-zinc-400 font-mono">
                            {qCount} Q
                          </span>
                        )}
                      </div>
                      <div
                        className={`text-xs sm:text-sm font-bold leading-snug ${
                          isActive ? "text-white" : "text-zinc-200"
                        }`}
                      >
                        {c.title}
                      </div>
                      {c.summary && (
                        <p className="text-[11px] text-zinc-400 line-clamp-2 leading-relaxed">
                          {c.summary.replace(/\$+/g, "")}
                        </p>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* RIGHT PANE: Concept Reader */}
          <section
            className={`${
              mobileShowDetail ? "block" : "hidden lg:block"
            } min-w-0 space-y-6`}
          >
            {activeConcept ? (
              <div className="rounded-2xl bg-zinc-900/50 border border-zinc-800/90 overflow-hidden">
                {/* Top Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-zinc-900/80 border-b border-zinc-800">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMobileShowDetail(false)}
                      className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 text-zinc-200 text-xs font-medium cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>All</span>
                    </button>
                    <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-indigo-950/90 text-indigo-300 border border-indigo-800/70">
                      {activeConcept.week > 0 ? `Week ${activeConcept.week} • ` : ""}
                      {activeConcept.category}
                    </span>
                  </div>

                  {/* Prev / Next */}
                  {filteredConcepts.length > 1 && activeIndex >= 0 && (
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-zinc-500 font-mono mr-1">
                        {activeIndex + 1} / {filteredConcepts.length}
                      </span>
                      <button
                        type="button"
                        disabled={activeIndex <= 0}
                        onClick={() => selectConcept(filteredConcepts[activeIndex - 1].slug)}
                        className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 text-zinc-200 transition cursor-pointer disabled:cursor-not-allowed"
                        title="Previous concept"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={activeIndex >= filteredConcepts.length - 1}
                        onClick={() => selectConcept(filteredConcepts[activeIndex + 1].slug)}
                        className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 text-zinc-200 transition cursor-pointer disabled:cursor-not-allowed"
                        title="Next concept"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Body */}
                <div className="p-6 sm:p-8 space-y-6">
                  <div className="space-y-3">
                    <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
                      {activeConcept.title}
                    </h2>

                    {activeConcept.summary && (
                      <div className="p-4 rounded-xl bg-indigo-950/35 border border-indigo-900/60 text-xs sm:text-sm text-indigo-100 flex items-start gap-2.5">
                        <Sparkles className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <MathRenderer
                            content={activeConcept.summary}
                            className="text-xs sm:text-sm"
                          />
                        </div>
                      </div>
                    )}

                    {activeConcept.prerequisites && activeConcept.prerequisites.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[11px] font-semibold text-zinc-500 mr-1">
                          Related / Prerequisites:
                        </span>
                        {activeConcept.prerequisites.map((preSlug) => {
                          const target = concepts.find((c) => c.slug === preSlug);
                          return (
                            <button
                              key={preSlug}
                              type="button"
                              onClick={() => target && selectConcept(target.slug)}
                              disabled={!target}
                              className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 hover:border-indigo-500/50 text-[11px] text-indigo-300 disabled:text-zinc-500 transition cursor-pointer disabled:cursor-default"
                            >
                              {target ? target.title : preSlug}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-zinc-800/80">
                    <MathRenderer content={activeConcept.content} />
                  </div>
                </div>

                {/* Linked Practice Questions */}
                <div className="px-6 sm:px-8 py-5 bg-zinc-950/50 border-t border-zinc-800/90 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                      <Layers className="w-4 h-4 text-indigo-400" />
                      <span>Linked Practice Questions ({linkedQuestions.length})</span>
                    </h3>
                    {linkedQuestions.length > 0 && (
                      <span className="text-[11px] font-semibold text-emerald-400">
                        {masteredLinked} / {linkedQuestions.length} Mastered
                      </span>
                    )}
                  </div>

                  {linkedQuestions.length === 0 ? (
                    <p className="text-xs text-zinc-500">
                      No practice questions tagged with{" "}
                      <code className="text-zinc-400">{activeConcept.slug}</code> yet.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {linkedQuestions.map((q) => (
                        <Link
                          key={q.id}
                          href={`/questions?course=${encodeURIComponent(courseId)}&id=${encodeURIComponent(q.id)}`}
                          className="group p-3 rounded-xl bg-zinc-900/70 hover:bg-zinc-900 border border-zinc-800 hover:border-indigo-500/50 transition flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <StatusIcon status={q.status} />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-zinc-200 group-hover:text-white truncate">
                                {q.number > 0 ? `#${q.number} ` : ""}
                                {q.title}
                              </div>
                              <div className="text-[10px] text-zinc-500 truncate">
                                {q.topic}
                                {q.source ? ` • ${q.source}` : ""}
                              </div>
                            </div>
                          </div>
                          <ArrowRight className="w-3.5 h-3.5 text-zinc-600 group-hover:text-indigo-400 shrink-0 transition" />
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-16 text-center rounded-2xl border border-zinc-800 bg-zinc-900/30 text-sm text-zinc-500">
                Select a concept from the list to begin reading.
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function StatusIcon({ status }: { status: QuestionMeta["status"] }) {
  switch (status) {
    case "Mastered":
      return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />;
    case "In Progress":
      return <Clock className="w-4 h-4 text-sky-400 shrink-0" />;
    case "Needs Review":
      return <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />;
    default:
      return <HelpCircle className="w-4 h-4 text-zinc-600 shrink-0" />;
  }
}
