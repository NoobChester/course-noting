"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  GraduationCap,
  Plus,
  CheckCircle2,
  Trash2,
  ArrowRight,
  FolderOpen,
  AlertTriangle,
  Link2,
  Lock,
  Globe,
  Terminal,
  Database,
  Download,
  Pencil,
  X
} from "lucide-react";
import { CourseMeta } from "@/lib/types";
import {
  deleteCourse,
  getActiveCourseId,
  getCourseCatalog,
  isBrowserStoredCourse,
  setActiveCourseId,
  updateCourseMetadata
} from "@/lib/pack-loader";
import { useRuntimeMode } from "@/lib/runtime-mode";
import { EmojiSymbolPicker } from "@/components/ui/EmojiSymbolPicker";

function splitTermAndYear(term?: string, year?: string): { term: string; year: string } {
  const cleanYear = (year || "").trim();
  const cleanTerm = (term || "").trim();
  if (cleanYear) {
    const stripped = cleanTerm.replace(new RegExp(`[,\\s]+${cleanYear}$`), "").trim();
    return { term: stripped === cleanYear ? "" : stripped, year: cleanYear };
  }
  const match = cleanTerm.match(/^(.*?)[,\s]+(20\d{2})$/);
  if (match) {
    return { term: match[1].trim(), year: match[2] };
  }
  if (/^20\d{2}$/.test(cleanTerm)) {
    return { term: "", year: cleanTerm };
  }
  return { term: cleanTerm, year: "" };
}

function formatTermAndYear(term: string, year: string): { term?: string; year?: string } {
  const t = term.trim();
  const y = year.trim();
  if (t && y) {
    return { term: t.includes(y) ? t : `${t}, ${y}`, year: y };
  }
  if (t) {
    return { term: t, year: undefined };
  }
  if (y) {
    return { term: y, year: y };
  }
  return { term: undefined, year: undefined };
}

/** Course Workspaces landing view for selecting, creating, and managing courses. */
export function CoursesWorkspace() {
  const router = useRouter();
  const { isLocal, isStatic, isChecking } = useRuntimeMode();
  const [courses, setCourses] = useState<CourseMeta[]>([]);
  const [activeId, setActiveId] = useState("sample1001");
  const [loading, setLoading] = useState(true);

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [createSymbol, setCreateSymbol] = useState("📚");
  const [term, setTerm] = useState("Term 1");
  const [year, setYear] = useState("2026");
  const [institution, setInstitution] = useState("UNSW");
  const [echo360SectionUrl, setEcho360SectionUrl] = useState("");
  const [creating, setCreating] = useState(false);

  const [editingCourse, setEditingCourse] = useState<CourseMeta | null>(null);
  const [editName, setEditName] = useState("");
  const [editInstitution, setEditInstitution] = useState("");
  const [editTerm, setEditTerm] = useState("");
  const [editYear, setEditYear] = useState("");
  const [editSymbol, setEditSymbol] = useState("📚");
  const [editEcho360Url, setEditEcho360Url] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const fetchCoursesList = useCallback(async (): Promise<CourseMeta[]> => {
    let list: CourseMeta[] = [];
    if (isLocal) {
      try {
        const res = await fetch("/api/courses", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as CourseMeta[];
          if (Array.isArray(data)) {
            list = data;
          }
        }
      } catch {
        // Fallback below
      }
    }

    if (list.length === 0) {
      try {
        const catalog = await getCourseCatalog();
        list = catalog.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
          institution: c.institution || "",
          term: c.term || "",
          year: c.year,
          logoSymbol: c.logoSymbol || "📚",
          description: c.description,
          echo360SectionUrl: c.echo360SectionUrl
        }));
      } catch {
        list = [];
      }
    }
    return list;
  }, [isLocal]);

  const loadCourses = useCallback(async () => {
    if (isChecking) return;
    setLoading(true);
    const list = await fetchCoursesList();
    setCourses(list);
    setActiveId(getActiveCourseId() || "sample1001");
    setLoading(false);
  }, [fetchCoursesList, isChecking]);

  useEffect(() => {
    if (isChecking) return;
    let cancelled = false;
    fetchCoursesList().then((list) => {
      if (cancelled) return;
      setCourses(list);
      setActiveId(getActiveCourseId() || "sample1001");
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchCoursesList, isChecking]);

  useEffect(() => {
    const refresh = () => {
      void loadCourses();
    };
    window.addEventListener("cn_userdata_changed", refresh);
    window.addEventListener("cn_active_course_change", refresh);
    return () => {
      window.removeEventListener("cn_userdata_changed", refresh);
      window.removeEventListener("cn_active_course_change", refresh);
    };
  }, [loadCourses]);

  const handleSelectCourse = (
    course: CourseMeta,
    target: "concepts" | "ingestion" = "concepts"
  ) => {
    setActiveCourseId(course.id);
    setActiveId(course.id);
    window.dispatchEvent(new CustomEvent("cn_active_course_change", { detail: { courseId: course.id } }));
    const encoded = encodeURIComponent(course.id);
    router.push(target === "ingestion" ? `/ingestion?course=${encoded}` : `/concepts?course=${encoded}`);
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLocal) return;
    const trimmedCode = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    const trimmedName = name.trim();
    if (!trimmedCode || !trimmedName) {
      setStatusMessage({ type: "error", text: "Course code and title are required." });
      return;
    }

    setCreating(true);
    setStatusMessage(null);
    const courseId = trimmedCode.toLowerCase();

    const formattedPeriod = formatTermAndYear(term, year);
    const payload: CourseMeta = {
      id: courseId,
      code: trimmedCode,
      name: trimmedName,
      term: formattedPeriod.term,
      year: formattedPeriod.year,
      institution: institution.trim() || undefined,
      echo360SectionUrl: echo360SectionUrl.trim() || undefined,
      logoSymbol: createSymbol.trim() || "📚",
      description: `${trimmedName} (${trimmedCode})`
    };

    try {
      const res = await fetch("/api/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to create course");
      }

      const created: CourseMeta = data.course || payload;
      setActiveCourseId(created.id);
      setActiveId(created.id);
      setShowCreateForm(false);
      setCode("");
      setName("");
      setCreateSymbol("📚");
      setEcho360SectionUrl("");
      setStatusMessage({ type: "success", text: `Created course folder for ${created.code}.` });
      window.dispatchEvent(new CustomEvent("cn_active_course_change", { detail: { courseId: created.id } }));
      await loadCourses();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to create course";
      setStatusMessage({ type: "error", text: msg });
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteCourse = async (course: CourseMeta) => {
    const canDeleteBrowser = isBrowserStoredCourse(course.id);
    if (!isLocal && !canDeleteBrowser) return;
    setDeletingId(course.id);
    setStatusMessage(null);
    const res = await deleteCourse(course.id, { isLocal });
    if (!res.success) {
      setStatusMessage({ type: "error", text: res.error || "Failed to delete course" });
      setDeletingId(null);
      return;
    }

    setConfirmDeleteId(null);
    setDeletingId(null);
    setStatusMessage({
      type: "success",
      text: isLocal
        ? `Deleted course ${course.code}.`
        : `Removed ${course.code} from browser storage.`
    });
    window.dispatchEvent(new CustomEvent("cn_active_course_change", { detail: { courseId: getActiveCourseId() || "sample1001" } }));
    window.dispatchEvent(new CustomEvent("cn_userdata_changed"));
    await loadCourses();
  };

  const openEditModal = (course: CourseMeta) => {
    const { term: splitTerm, year: splitYear } = splitTermAndYear(course.term, course.year);
    setEditingCourse(course);
    setEditName(course.name || "");
    setEditInstitution(course.institution || "");
    setEditTerm(splitTerm);
    setEditYear(splitYear);
    setEditSymbol(course.logoSymbol || "📚");
    setEditEcho360Url(course.echo360SectionUrl || "");
    setEditDescription(course.description || "");
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCourse) return;
    const trimmedName = editName.trim();
    if (!trimmedName) {
      setStatusMessage({ type: "error", text: "Course title is required." });
      return;
    }

    setSavingEdit(true);
    setStatusMessage(null);
    const formattedPeriod = formatTermAndYear(editTerm, editYear);
    const res = await updateCourseMetadata(
      editingCourse.id,
      {
        name: trimmedName,
        institution: editInstitution,
        term: formattedPeriod.term,
        year: formattedPeriod.year,
        logoSymbol: editSymbol,
        echo360SectionUrl: editEcho360Url,
        description: editDescription
      },
      { isLocal }
    );
    setSavingEdit(false);

    if (!res.success) {
      setStatusMessage({ type: "error", text: res.error || "Failed to update course metadata." });
      return;
    }

    const updatedCode = editingCourse.code;
    const updatedId = editingCourse.id;
    setEditingCourse(null);
    setStatusMessage({ type: "success", text: `Updated metadata for ${updatedCode}.` });
    window.dispatchEvent(new CustomEvent("cn_userdata_changed"));
    window.dispatchEvent(new CustomEvent("cn_active_course_change", { detail: { courseId: updatedId } }));
    await loadCourses();
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-zinc-800 pb-5">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-400 text-xs font-semibold border border-indigo-500/20 mb-2">
            <GraduationCap className="w-3.5 h-3.5" />
            <span>Courses</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
            Course Workspaces
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400 mt-1">
            Select a course to study its concepts and questions, or manage local course directories under <code className="text-zinc-300">courses/</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("cn_open_save_load", { detail: { tab: "import_export" } })
              )
            }
            className="px-3.5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-bold transition flex items-center gap-2 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5 text-violet-400" />
            <span>Import / Backup</span>
          </button>

          <button
            type="button"
            disabled={isStatic || isChecking}
            onClick={() => setShowCreateForm((v) => !v)}
            title={isStatic ? "Local Studio Required: creating local course folders requires npm run dev" : undefined}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-zinc-800 disabled:text-zinc-500 disabled:border disabled:border-zinc-700 text-white text-xs font-bold transition flex items-center gap-2 shadow-lg shadow-indigo-600/25 disabled:shadow-none cursor-pointer disabled:cursor-not-allowed"
          >
            {isStatic ? <Lock className="w-3.5 h-3.5 text-amber-400" /> : <Plus className="w-4 h-4" />}
            <span>
              {isStatic ? "New Course (Local Studio Required)" : showCreateForm ? "Close Form" : "New Course"}
            </span>
          </button>
        </div>
      </div>

      {isStatic && (
        <div className="p-4 rounded-2xl bg-amber-950/30 border border-amber-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <Globe className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-amber-200 flex items-center gap-2">
                <span>Hosted Static Mode — Read-Only Catalog</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[10px] text-amber-300">
                  <Lock className="w-2.5 h-2.5" />
                  Local Studio Required
                </span>
              </div>
              <p className="text-zinc-300 leading-relaxed">
                Local course folders live under <code className="text-amber-200">courses/</code> on your PC. Run locally with{" "}
                <code className="px-1.5 py-0.5 rounded bg-zinc-900 text-zinc-200">npm run dev</code> to create or delete course directories.
              </p>
            </div>
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-[11px] text-zinc-300 shrink-0">
            <Terminal className="w-3.5 h-3.5 text-emerald-400" />
            <span>npm run dev</span>
          </div>
        </div>
      )}

      {statusMessage && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
            statusMessage.type === "success"
              ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-200"
              : "bg-rose-950/60 border-rose-500/40 text-rose-200"
          }`}
        >
          {statusMessage.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {isLocal && showCreateForm && (
        <form
          onSubmit={handleCreateCourse}
          className="p-6 rounded-2xl bg-zinc-900 border border-indigo-500/40 space-y-4 shadow-2xl"
        >
          <div className="text-sm font-bold text-zinc-100">Create Local Course Folder</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-zinc-300">Course Code *</label>
              <input
                type="text"
                required
                placeholder="e.g. MATH3701"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="w-full p-2.5 bg-zinc-950 border border-zinc-800 rounded-xl text-sm text-zinc-100 font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="space-y-1 sm:col-span-3">
                <label className="text-xs font-semibold text-zinc-300">Course Title *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Higher Differential Geometry"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full p-2.5 bg-zinc-950 border border-zinc-800 rounded-xl text-sm text-zinc-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-zinc-300">Symbol</label>
                <EmojiSymbolPicker
                  value={createSymbol}
                  onChange={setCreateSymbol}
                  disabled={creating}
                  align="right"
                  triggerClassName="!bg-zinc-950"
                  ariaLabel="Choose symbol for new course"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-zinc-300">Institution</label>
              <input
                type="text"
                placeholder="UNSW"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                className="w-full p-2.5 bg-zinc-950 border border-zinc-800 rounded-xl text-sm text-zinc-100 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-zinc-300">Term</label>
                <input
                  type="text"
                  placeholder="Term 1"
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                  className="w-full p-2.5 bg-zinc-950 border border-zinc-800 rounded-xl text-sm text-zinc-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-zinc-300">Year</label>
                <input
                  type="text"
                  placeholder="2026"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  className="w-full p-2.5 bg-zinc-950 border border-zinc-800 rounded-xl text-sm text-zinc-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-zinc-400" />
                <span>Echo360 Section URL (Optional)</span>
              </label>
              <input
                type="url"
                placeholder="https://echo360.net.au/section/<uuid>/home"
                value={echo360SectionUrl}
                onChange={(e) => setEcho360SectionUrl(e.target.value)}
                className="w-full p-2.5 bg-zinc-950 border border-zinc-800 rounded-xl text-sm text-zinc-100 font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
            >
              {creating ? "Creating..." : "Create Course"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="p-12 text-center text-sm text-zinc-500">Loading courses...</div>
      ) : courses.length === 0 ? (
        <div className="p-12 rounded-2xl border border-zinc-800 bg-zinc-900/40 text-center space-y-2">
          <FolderOpen className="w-8 h-8 text-zinc-500 mx-auto" />
          <p className="text-sm text-zinc-300 font-semibold">No courses found</p>
          <p className="text-xs text-zinc-500">Create a course folder above or import a course pack to begin.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {courses.map((course) => {
            const isActive = course.id.toLowerCase() === activeId.toLowerCase();
            const isProtected = course.id.toLowerCase() === "sample1001" || course.code.toUpperCase() === "SAMPLE1001";
            const isBrowserCourse = isBrowserStoredCourse(course.id);
            const canDelete = !isProtected && (isLocal || isBrowserCourse);
            const confirmingDelete = confirmDeleteId === course.id;
            const periodLabel = course.term || course.year || "";

            return (
              <div
                key={course.id}
                className={`p-5 rounded-2xl border transition flex flex-col justify-between gap-4 ${
                  isActive
                    ? "bg-indigo-950/25 border-indigo-500/60 shadow-lg shadow-indigo-950/20"
                    : "bg-zinc-900/60 border-zinc-800 hover:border-zinc-700"
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-zinc-800 border border-zinc-700 flex items-center justify-center font-mono text-sm shrink-0">
                        {course.logoSymbol || "📚"}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-base font-black text-white font-mono">
                            {course.code}
                          </span>
                          {isActive && (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[10px] font-bold">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-300 font-medium truncate">{course.name}</p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                    {course.institution && <span>{course.institution}</span>}
                    {course.institution && periodLabel && <span>•</span>}
                    {periodLabel && <span>{periodLabel}</span>}
                    {course.echo360SectionUrl && (
                      <>
                        <span>•</span>
                        <span className="text-cyan-400">Echo360 linked</span>
                      </>
                    )}
                  </div>
                </div>

                {confirmingDelete ? (
                  <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/40 flex items-center justify-between gap-2 text-xs">
                    <span className="text-rose-200 font-medium">
                      {isLocal
                        ? <>Delete <code className="font-mono">{course.code}</code> from disk?</>
                        : <>Remove <code className="font-mono">{course.code}</code> from browser storage?</>}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === course.id}
                        onClick={() => handleDeleteCourse(course)}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-bold cursor-pointer"
                      >
                        {deletingId === course.id ? "Deleting..." : "Confirm"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/80">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSelectCourse(course, "concepts")}
                        className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <span>{isActive ? "Open Concepts" : "Switch & Open"}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectCourse(course, "ingestion")}
                        title="Open Lecture Ingestion Workspace"
                        className="px-3 py-2 rounded-xl bg-zinc-800/80 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Ingestion</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(course)}
                        className="p-2 rounded-xl text-zinc-400 hover:text-indigo-300 hover:bg-indigo-950/40 transition cursor-pointer"
                        title={`Edit ${course.code} metadata`}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>

                      {!isProtected && (
                        canDelete ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(course.id)}
                            className="p-2 rounded-xl text-zinc-500 hover:text-rose-400 hover:bg-rose-950/30 transition cursor-pointer"
                            title={
                              isLocal
                                ? `Delete ${course.code}`
                                : `Remove ${course.code} from browser storage`
                            }
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        ) : (
                          <span
                            title="Bundled static course — Local Studio required to delete"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-500"
                          >
                            <Lock className="w-3 h-3" />
                            <span>Locked</span>
                          </span>
                        )
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {editingCourse && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150 overflow-y-auto">
          <div
            className="fixed inset-0"
            onClick={() => !savingEdit && setEditingCourse(null)}
            aria-hidden="true"
          />
          <form
            onSubmit={handleSaveEdit}
            className="relative z-10 w-full max-w-lg rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl overflow-visible"
          >
            <div className="px-6 py-4 border-b border-zinc-800 bg-zinc-900/50 rounded-t-2xl flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-zinc-100 flex items-center gap-2">
                  <span>Edit Course Metadata</span>
                  <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-indigo-950 text-indigo-300 border border-indigo-800/60">
                    {editingCourse.code}
                  </span>
                </h2>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  {isLocal
                    ? "Updates course.json on disk and local course bundles."
                    : "Updates course metadata in browser storage."}
                </p>
              </div>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditingCourse(null)}
                aria-label="Close edit metadata modal"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="space-y-1 sm:col-span-3">
                  <label className="text-xs font-semibold text-zinc-300">Course Name *</label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="e.g. Higher Differential Geometry"
                    className="w-full p-2.5 bg-zinc-900 border border-zinc-800 rounded-xl text-sm text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-300">Symbol</label>
                  <EmojiSymbolPicker
                    value={editSymbol}
                    onChange={setEditSymbol}
                    disabled={savingEdit}
                    align="right"
                    ariaLabel="Choose symbol for course"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-300">Institution</label>
                  <input
                    type="text"
                    value={editInstitution}
                    onChange={(e) => setEditInstitution(e.target.value)}
                    placeholder="UNSW"
                    className="w-full p-2.5 bg-zinc-900 border border-zinc-800 rounded-xl text-sm text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-300">Term</label>
                  <input
                    type="text"
                    value={editTerm}
                    onChange={(e) => setEditTerm(e.target.value)}
                    placeholder="T1"
                    className="w-full p-2.5 bg-zinc-900 border border-zinc-800 rounded-xl text-sm text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-zinc-300">Year</label>
                  <input
                    type="text"
                    value={editYear}
                    onChange={(e) => setEditYear(e.target.value)}
                    placeholder="2027"
                    className="w-full p-2.5 bg-zinc-900 border border-zinc-800 rounded-xl text-sm text-zinc-100 font-mono focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Echo360 Section URL (Optional)</span>
                </label>
                <input
                  type="url"
                  value={editEcho360Url}
                  onChange={(e) => setEditEcho360Url(e.target.value)}
                  placeholder="https://echo360.net.au/section/<uuid>/home"
                  className="w-full p-2.5 bg-zinc-900 border border-zinc-800 rounded-xl text-sm text-zinc-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-zinc-300">Description (Optional)</label>
                <textarea
                  rows={2}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  placeholder="Brief course summary..."
                  className="w-full p-2.5 bg-zinc-900 border border-zinc-800 rounded-xl text-sm text-zinc-100 focus:outline-none focus:border-indigo-500 resize-none"
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-zinc-800 bg-zinc-900/30 rounded-b-2xl flex justify-end gap-2">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditingCourse(null)}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {savingEdit ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
