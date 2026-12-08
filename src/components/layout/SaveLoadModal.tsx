"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Download,
  FileDown,
  FileText,
  Globe,
  GraduationCap,
  HardDrive,
  Mic,
  PenTool,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X
} from "lucide-react";
import {
  BackupStats,
  CourseBasePack,
  CourseLecturePack,
  CourseUserState,
  ExportFormat,
  FullBackupPayload,
  MergedCourseData,
  SelectiveExportOptions,
  UserQuestionData
} from "@/lib/types";
import { computeBackupStats, formatBackupString, sanitizeCourseId } from "@/lib/backup-format";
import { decodeCnpackFileBytes, encodeCnpackZip } from "@/lib/cnpack";
import {
  fetchBasePack,
  fetchLecturePack,
  isLayer2Enabled,
  mergePacks
} from "@/lib/pack-loader";
import { useRuntimeMode } from "@/lib/runtime-mode";
import {
  exportStaticBackupPayload,
  getStaticUserState,
  resetStaticUserStates
} from "@/lib/study-storage";
import {
  BrowserStoredTranscript,
  clearBrowserTranscripts,
  computeBrowserTranscriptStats,
  loadBrowserTranscripts,
  TranscriptAvailabilityStats
} from "@/lib/transcript-store";
import {
  analyzeImportPack,
  applyImportPack,
  buildSelectiveExport,
  getPresetOptions,
  PRESET_BLANK,
  PRESET_CLASSMATE,
  PRESET_FULL
} from "@/lib/selective-export";

export type SaveLoadTab = "import_export" | "selective" | "save" | "reset";
export type SaveLoadTabInput = SaveLoadTab | "cnpack" | "load";

export function normalizeSaveLoadTab(tab?: SaveLoadTabInput): SaveLoadTab {
  if (!tab || tab === "cnpack" || tab === "load") return "import_export";
  return tab;
}

interface SaveLoadModalProps {
  onClose: () => void;
  activeCourseId: string;
  initialTab?: SaveLoadTabInput;
}

const EMPTY_STATS: BackupStats = {
  totalCourses: 0,
  totalQuestionsWithData: 0,
  totalMastered: 0,
  totalStarred: 0,
  totalWithSolutions: 0
};

function downloadBlob(content: BlobPart, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function SaveLoadModal({
  onClose,
  activeCourseId,
  initialTab = "import_export"
}: SaveLoadModalProps) {
  const router = useRouter();
  const { isLocal, isStatic, isChecking } = useRuntimeMode();
  const cleanCourseId = sanitizeCourseId(activeCourseId) || "sample1001";

  const [activeTab, setActiveTab] = useState<SaveLoadTab>(() => normalizeSaveLoadTab(initialTab));
  const [refreshTick, setRefreshTick] = useState(0);

  // Full Backup State
  const [backupPayload, setBackupPayload] = useState<FullBackupPayload | null>(null);
  const [saveString, setSaveString] = useState("");
  const [stats, setStats] = useState<BackupStats>(EMPTY_STATS);
  const [copied, setCopied] = useState(false);

  // Selective Export State
  const [basePack, setBasePack] = useState<CourseBasePack | null>(null);
  const [lecturePack, setLecturePack] = useState<CourseLecturePack | null>(null);
  const [mergedData, setMergedData] = useState<MergedCourseData | null>(null);
  const [userOverlay, setUserOverlay] = useState<Record<string, UserQuestionData>>({});
  const [selectedPreset, setSelectedPreset] = useState<string>(PRESET_CLASSMATE);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("json");
  const [selectiveOptions, setSelectiveOptions] = useState<SelectiveExportOptions>(() =>
    getPresetOptions(PRESET_CLASSMATE, cleanCourseId)
  );
  const [copiedSelective, setCopiedSelective] = useState(false);

  // Dynamic Weeks Detection & Drag-Range Selection
  const [extraWeeks, setExtraWeeks] = useState(0);
  const [isDraggingWeek, setIsDraggingWeek] = useState(false);
  const [dragMode, setDragMode] = useState<"select" | "deselect">("select");

  // Import / Restore State
  const [inputString, setInputString] = useState("");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Clean Slate State
  const [resetScope, setResetScope] = useState<"active" | "all">("active");
  const [confirmingReset, setConfirmingReset] = useState(false);

  // .cnpack Transcript Inclusion State (defaults ON, falls back clean -> raw)
  const [includeCleanTranscripts, setIncludeCleanTranscripts] = useState<boolean>(true);
  const [transcriptStats, setTranscriptStats] = useState<TranscriptAvailabilityStats>({
    cleanCount: 0,
    rawFallbackCount: 0,
    totalBytes: 0,
    sourceKind: "none"
  });
  const [browserTranscripts, setBrowserTranscripts] = useState<BrowserStoredTranscript[]>([]);

  // Load course packs, user overlay, and full backup data
  useEffect(() => {
    if (isChecking) return;
    let cancelled = false;

    async function loadModalData() {
      const layer2Active = isLayer2Enabled();

      if (isLocal) {
        try {
          const [userdataRes, courseStateRes, packRes] = await Promise.all([
            fetch(`/api/userdata?activeCourse=${encodeURIComponent(cleanCourseId)}`, {
              cache: "no-store"
            }),
            fetch(`/api/userdata?course=${encodeURIComponent(cleanCourseId)}`, {
              cache: "no-store"
            }),
            fetch(`/api/courses/pack?course=${encodeURIComponent(cleanCourseId)}&webOnly=1`, {
              cache: "no-store"
            })
          ]);

          if (cancelled) return;

          if (userdataRes.ok) {
            const data = (await userdataRes.json()) as {
              success?: boolean;
              saveString?: string;
              stats?: BackupStats;
              payload?: FullBackupPayload;
            };
            if (data.success && data.payload) {
              setBackupPayload(data.payload);
              setSaveString(data.saveString || formatBackupString(data.payload));
              setStats(data.stats || computeBackupStats(data.payload));
            }
          }

          if (courseStateRes.ok) {
            const stateJson = (await courseStateRes.json()) as {
              state?: CourseUserState;
            };
            setUserOverlay(stateJson.state?.questions || {});
          }

          if (packRes.ok) {
            const packJson = (await packRes.json()) as {
              transcriptStats?: TranscriptAvailabilityStats;
              webPacks?: {
                base?: CourseBasePack | null;
                lectures?: CourseLecturePack | null;
              };
            };
            const base = packJson.webPacks?.base || null;
            const lectures = packJson.webPacks?.lectures || null;
            setBasePack(base);
            setLecturePack(lectures);
            if (packJson.transcriptStats) {
              setTranscriptStats(packJson.transcriptStats);
            }
            if (base) {
              setMergedData(mergePacks(base, lectures, layer2Active));
            }
          }
          return;
        } catch {
          // Fall back to static loaders below
        }
      }

      const payload = exportStaticBackupPayload(cleanCourseId);
      const overlay = getStaticUserState(cleanCourseId);
      const [base, lectures, cachedTranscripts] = await Promise.all([
        fetchBasePack(cleanCourseId),
        fetchLecturePack(cleanCourseId),
        loadBrowserTranscripts(cleanCourseId)
      ]);

      if (cancelled) return;
      setBackupPayload(payload);
      setSaveString(formatBackupString(payload));
      setStats(computeBackupStats(payload));
      setUserOverlay(overlay);
      setBasePack(base);
      setLecturePack(lectures);
      setBrowserTranscripts(cachedTranscripts);
      setTranscriptStats(computeBrowserTranscriptStats(cachedTranscripts));
      if (base) {
        setMergedData(mergePacks(base, lectures, layer2Active));
      }
    }

    void loadModalData();

    return () => {
      cancelled = true;
    };
  }, [cleanCourseId, isLocal, isChecking, refreshTick]);

  // End drag selection on mouseup
  useEffect(() => {
    const handleMouseUp = () => setIsDraggingWeek(false);
    window.addEventListener("mouseup", handleMouseUp);
    return () => window.removeEventListener("mouseup", handleMouseUp);
  }, []);

  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const detectedWeeksInfo = useMemo(() => {
    let max = 0;
    let hasGeneral = false;
    const weekCountMap: Record<number, number> = {};

    if (mergedData) {
      const allItems = [
        ...(mergedData.questions || []),
        ...(mergedData.concepts || []),
        ...(mergedData.lectures || [])
      ];

      for (const item of allItems) {
        const w = item.week;
        if (w === undefined || w === null || isNaN(w) || w <= 0) {
          hasGeneral = true;
          weekCountMap[0] = (weekCountMap[0] || 0) + 1;
        } else {
          if (w > max) max = w;
          weekCountMap[w] = (weekCountMap[w] || 0) + 1;
        }
      }
    }

    return {
      maxWeek: Math.max(max, 10),
      hasGeneral,
      weekCountMap
    };
  }, [mergedData]);

  const totalDisplayWeeks = detectedWeeksInfo.maxWeek + extraWeeks;
  const weekList = useMemo(
    () => Array.from({ length: totalDisplayWeeks }, (_, i) => i + 1),
    [totalDisplayWeeks]
  );

  const allAvailableWeeks = useMemo(
    () => [...(detectedWeeksInfo.hasGeneral ? [0] : []), ...weekList],
    [detectedWeeksInfo.hasGeneral, weekList]
  );

  const isWeekSelected = (w: number) => {
    if (selectiveOptions.selectedWeeks === "all") return true;
    return selectiveOptions.selectedWeeks.includes(w);
  };

  const applyWeekToggle = (w: number, mode: "select" | "deselect") => {
    setSelectedPreset("custom");
    if (mode === "select") {
      setSelectiveOptions((prev) => {
        if (prev.selectedWeeks === "all") return prev;
        if (prev.selectedWeeks.includes(w)) return prev;
        const next = [...prev.selectedWeeks, w].sort((a, b) => a - b);
        const allSelected = allAvailableWeeks.every((x) => next.includes(x));
        return { ...prev, selectedWeeks: allSelected ? "all" : next };
      });
    } else {
      setSelectiveOptions((prev) => {
        const current = prev.selectedWeeks === "all" ? allAvailableWeeks : prev.selectedWeeks;
        return { ...prev, selectedWeeks: current.filter((x) => x !== w) };
      });
    }
  };

  const handleWeekMouseDown = (w: number) => {
    setIsDraggingWeek(true);
    const mode = isWeekSelected(w) ? "deselect" : "select";
    setDragMode(mode);
    applyWeekToggle(w, mode);
  };

  const handleWeekMouseEnter = (w: number) => {
    if (!isDraggingWeek) return;
    applyWeekToggle(w, dragMode);
  };

  const isZeroWeeksSelected =
    Array.isArray(selectiveOptions.selectedWeeks) && selectiveOptions.selectedWeeks.length === 0;

  const exportBundle = useMemo(() => {
    if (!mergedData) return null;
    return buildSelectiveExport(selectiveOptions, mergedData, userOverlay);
  }, [selectiveOptions, mergedData, userOverlay]);

  const importSummary = useMemo(() => analyzeImportPack(inputString), [inputString]);

  const courseCode = mergedData?.course.code || cleanCourseId.toUpperCase();

  const notifyWorkspacesChanged = (targetCourseId?: string) => {
    window.dispatchEvent(new CustomEvent("cn_userdata_changed"));
    if (targetCourseId) {
      window.dispatchEvent(
        new CustomEvent("cn_active_course_change", { detail: { courseId: targetCourseId } })
      );
    }
  };

  const handleApplyPreset = (presetKey: string) => {
    setSelectedPreset(presetKey);
    setSelectiveOptions(getPresetOptions(presetKey, cleanCourseId));
  };

  const handleToggleOption = (key: keyof SelectiveExportOptions) => {
    setSelectedPreset("custom");
    setSelectiveOptions((prev) => ({
      ...prev,
      [key]: !prev[key]
    }));
  };

  const handleDownloadSelective = () => {
    if (!exportBundle || isZeroWeeksSelected) return;
    const date = new Date().toISOString().slice(0, 10);
    const slug = sanitizeCourseId(mergedData?.course.code || cleanCourseId);

    if (exportFormat === "json") {
      downloadBlob(
        JSON.stringify(exportBundle.jsonPayload, null, 2),
        `${slug}_shared_pack_${date}.json`,
        "application/json"
      );
    } else if (exportFormat === "markdown") {
      downloadBlob(
        exportBundle.markdownText,
        `${slug}_notes_and_solutions_${date}.md`,
        "text/markdown;charset=utf-8"
      );
    } else {
      void navigator.clipboard.writeText(exportBundle.base64String);
      setCopiedSelective(true);
      setTimeout(() => setCopiedSelective(false), 2500);
    }
  };

  const handleCopyFullBackup = () => {
    if (!saveString) return;
    void navigator.clipboard.writeText(saveString);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleDownloadFullBackup = () => {
    const date = new Date().toISOString().slice(0, 10);
    if (backupPayload) {
      downloadBlob(
        JSON.stringify(backupPayload, null, 2),
        `course-noting-backup-${date}.json`,
        "application/json"
      );
    } else if (saveString) {
      downloadBlob(saveString, `course-noting-backup-${date}.txt`, "text/plain");
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const content = await decodeCnpackFileBytes(buffer);
      setInputString(content);
      setStatusMessage(null);
      setActiveTab("import_export");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to read file.";
      setStatusMessage({ type: "error", text: msg });
    } finally {
      e.target.value = "";
    }
  };

  const handleRestore = async () => {
    if (!inputString.trim()) {
      setStatusMessage({
        type: "error",
        text: "Please paste a save string or choose a backup/pack file first."
      });
      return;
    }

    setLoading(true);
    setStatusMessage(null);
    const res = await applyImportPack(inputString, importMode, { isLocal });
    setLoading(false);

    if (res.success) {
      const targetCourse = res.courseId || cleanCourseId;
      setStatusMessage({ type: "success", text: res.message });
      setRefreshTick((t) => t + 1);
      notifyWorkspacesChanged(targetCourse);
      onClose();
      router.push(`/concepts?course=${encodeURIComponent(targetCourse)}`);
    } else {
      setStatusMessage({ type: "error", text: res.message });
    }
  };

  const handleExportStaticCnpack = async () => {
    if (!basePack) return;
    const cleanCode = courseCode.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const workspaceFiles: Record<string, string> = {};
    if (includeCleanTranscripts && browserTranscripts.length > 0) {
      for (const tr of browserTranscripts) {
        workspaceFiles[tr.relPath] = tr.rawContent;
      }
    }
    const cnpack = {
      formatVersion: "2.1.0",
      exportedAt: new Date().toISOString(),
      courseMeta: basePack.course,
      webPacks: {
        base: basePack,
        lectures: lecturePack
      },
      workspaceFiles
    };
    const zipBuffer = await encodeCnpackZip(cnpack);
    downloadBlob(zipBuffer, `${cleanCode}_coursebook.cnpack`, "application/zip");
  };

  const handleImportCnpackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setStatusMessage(null);

    try {
      const buffer = await file.arrayBuffer();
      const text = await decodeCnpackFileBytes(buffer);
      const res = await applyImportPack(text, "merge", { isLocal });
      if (!res.success) {
        throw new Error(res.message);
      }
      const targetCourse = res.courseId || cleanCourseId;
      setStatusMessage({ type: "success", text: res.message });
      setRefreshTick((t) => t + 1);
      notifyWorkspacesChanged(targetCourse);
      onClose();
      router.push(`/concepts?course=${encodeURIComponent(targetCourse)}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to import .cnpack file.";
      setStatusMessage({ type: "error", text: msg });
    } finally {
      setLoading(false);
      e.target.value = "";
    }
  };

  const handleReset = async () => {
    setLoading(true);
    setStatusMessage(null);
    const targetCourse = resetScope === "active" ? cleanCourseId : undefined;

    try {
      if (isLocal) {
        const res = await fetch("/api/userdata", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reset", courseId: targetCourse })
        });
        if (!res.ok) {
          throw new Error("Failed to clear userdata/ on disk.");
        }
      }

      resetStaticUserStates(targetCourse);
      await clearBrowserTranscripts(targetCourse);
      setConfirmingReset(false);
      setRefreshTick((t) => t + 1);
      notifyWorkspacesChanged();
      setStatusMessage({
        type: "success",
        text: targetCourse
          ? `Cleared personal progress for ${courseCode}.`
          : "Clean slate restored! All personal progress across every course has been cleared."
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Reset failed.";
      setStatusMessage({ type: "error", text: msg });
    } finally {
      setLoading(false);
    }
  };

  const tabs: Array<{ id: SaveLoadTab; label: string; icon: React.ComponentType<{ className?: string }>; accent?: string }> = [
    { id: "import_export", label: "Import / Export", icon: ArrowLeftRight, accent: "text-violet-400" },
    { id: "selective", label: "Selective Share", icon: SlidersHorizontal },
    { id: "save", label: "Full Backup", icon: Database },
    { id: "reset", label: "Clean Slate", icon: Trash2, accent: "text-rose-400" }
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150 overflow-y-auto">
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-3xl rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between bg-zinc-900/50 shrink-0 gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600/20 text-indigo-400 border border-indigo-500/30 flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-zinc-100">
                  Save, Export &amp; Classmate Sharing
                </h2>
                <span className="text-[10px] font-semibold tracking-wide uppercase px-2 py-0.5 rounded-full bg-indigo-950 text-indigo-300 border border-indigo-800/60">
                  {courseCode}
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                    isLocal
                      ? "bg-emerald-950/60 border-emerald-500/35 text-emerald-300"
                      : isStatic
                      ? "bg-amber-950/60 border-amber-500/35 text-amber-300"
                      : "bg-zinc-900 border-zinc-700 text-zinc-400"
                  }`}
                >
                  {isLocal ? (
                    <>
                      <HardDrive className="w-2.5 h-2.5" />
                      <span>Disk (userdata/)</span>
                    </>
                  ) : (
                    <>
                      <Globe className="w-2.5 h-2.5" />
                      <span>Browser Storage</span>
                    </>
                  )}
                </span>
              </div>
              <p className="text-xs text-zinc-400 truncate">
                Cherry-pick solutions to share cleanly with classmates, or backup and restore your progress.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Save and Load modal"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-zinc-800 bg-zinc-900/30 px-6 pt-2 shrink-0 overflow-x-auto text-xs font-bold">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const activeStyle =
              tab.id === "reset"
                ? "border-rose-500 text-rose-400"
                : tab.id === "import_export"
                ? "border-violet-500 text-violet-400"
                : "border-indigo-500 text-indigo-400";

            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setStatusMessage(null);
                }}
                className={`flex items-center gap-2 pb-3 px-3 transition border-b-2 cursor-pointer whitespace-nowrap ${
                  isActive
                    ? activeStyle
                    : "border-transparent text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${!isActive && tab.accent ? tab.accent : ""}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {statusMessage && (
            <div
              className={`p-3.5 rounded-xl text-xs font-medium border flex items-center gap-2.5 ${
                statusMessage.type === "success"
                  ? "bg-emerald-950/60 border-emerald-800 text-emerald-200"
                  : "bg-rose-950/60 border-rose-800 text-rose-200"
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

          {/* TAB 1: IMPORT / EXPORT (.cnpack & Backup Restore) */}
          {activeTab === "import_export" && (
            <div className="space-y-6">
              <div className="p-4 rounded-xl bg-violet-950/20 border border-violet-500/30 space-y-2">
                <div className="flex items-center gap-2 text-violet-300 font-bold text-xs">
                  <Sparkles className="w-4 h-4 text-violet-400" />
                  <span>Portable Course Pack (.cnpack)</span>
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  A <code className="text-violet-300 font-mono">.cnpack</code> archive bundles a
                  course&apos;s interactive web packs (questions, concepts, lecture insights)
                  {isLocal
                    ? " together with structured markdown, dossiers, exam guides, and LaTeX source files from courses/."
                    : ". In browser mode, importing loads the course directly into localStorage; run Local Studio to unpack raw markdown and LaTeX files to disk."}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-5 rounded-2xl bg-zinc-900 border border-zinc-800 space-y-4 flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <h3 className="text-sm font-bold text-white flex items-center gap-2">
                        <Download className="w-4 h-4 text-indigo-400" />
                        <span>Export {courseCode} Pack</span>
                      </h3>
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        {isLocal
                          ? "Download a compressed .cnpack containing live course packs plus dossiers, exam guides, and LaTeX workspace files."
                          : "Download a compressed .cnpack containing the web question, concept, and lecture packs for this course."}
                      </p>
                    </div>

                    <div className="p-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-1.5 text-[11px]">
                      <label className="flex items-center gap-2 cursor-pointer text-zinc-200 select-none font-medium">
                        <input
                          type="checkbox"
                          checked={includeCleanTranscripts}
                          onChange={(e) => setIncludeCleanTranscripts(e.target.checked)}
                          className="rounded bg-zinc-800 text-indigo-600 border-zinc-700"
                        />
                        <span>Include transcripts (excludes large .m4a audio)</span>
                      </label>
                      <div className="pl-6">
                        {transcriptStats.sourceKind === "clean" ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
                            <span>
                              Cleaned transcripts ({transcriptStats.cleanCount} files, ~
                              {(transcriptStats.totalBytes / (1024 * 1024)).toFixed(2)} MB raw)
                            </span>
                          </span>
                        ) : transcriptStats.sourceKind === "raw" ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-300">
                            <span>
                              Raw transcript fallback ({transcriptStats.rawFallbackCount} files — no cleaned transcripts found)
                            </span>
                          </span>
                        ) : transcriptStats.sourceKind === "mixed" ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-300">
                            <span>
                              {transcriptStats.cleanCount} cleaned + {transcriptStats.rawFallbackCount} raw fallback
                            </span>
                          </span>
                        ) : (
                          <span className="text-[10px] text-zinc-500">
                            No local or cached transcripts found for this course.
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {isLocal ? (
                    <a
                      href={`/api/courses/pack?course=${encodeURIComponent(cleanCourseId)}&includeCleanTranscripts=${
                        includeCleanTranscripts ? "1" : "0"
                      }`}
                      download={`${courseCode.toUpperCase().replace(/[^A-Z0-9]/g, "")}_coursebook.cnpack`}
                      className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer shadow-lg shadow-indigo-600/25 text-center"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download .cnpack Archive</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled={!basePack}
                      onClick={() => void handleExportStaticCnpack()}
                      className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer shadow-lg shadow-indigo-600/25"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download .cnpack Archive</span>
                    </button>
                  )}
                </div>

                <div className="p-5 rounded-2xl bg-zinc-900 border border-zinc-800 space-y-4 flex flex-col justify-between">
                  <div className="space-y-1.5">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Upload className="w-4 h-4 text-emerald-400" />
                      <span>Quick Import Course Pack</span>
                    </h3>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      {isLocal
                        ? "Unpack a classmate's .cnpack into courses/<CODE>/, register it in the local catalog, and open it immediately."
                        : "Load a classmate's .cnpack into browser storage so you can study it offline in Static mode."}
                    </p>
                  </div>

                  <label className="w-full py-2.5 px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer shadow-sm text-center">
                    {loading ? (
                      <RefreshCw className="w-4 h-4 animate-spin text-emerald-400" />
                    ) : (
                      <Upload className="w-4 h-4 text-emerald-400" />
                    )}
                    <span>{loading ? "Unpacking..." : "Select .cnpack File"}</span>
                    <input
                      type="file"
                      accept=".cnpack,.json"
                      disabled={loading}
                      onChange={handleImportCnpackFile}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {/* Universal Import / Restore from String or File */}
              <div className="border-t border-zinc-800 pt-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-zinc-300">
                    Restore Backup / Shared Pack (Paste String or Preview File)
                  </label>
                  <div className="flex items-center gap-2 text-xs shrink-0">
                    <span className="text-zinc-500">Mode:</span>
                    <button
                      type="button"
                      onClick={() => setImportMode("merge")}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                        importMode === "merge"
                          ? "bg-indigo-600 text-white"
                          : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      Merge
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportMode("replace")}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                        importMode === "replace"
                          ? "bg-amber-600 text-white"
                          : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      Replace
                    </button>
                  </div>
                </div>

                <textarea
                  value={inputString}
                  onChange={(e) => setInputString(e.target.value)}
                  placeholder="Paste CNBACKUP:v1 string, shared pack string/JSON, or .cnpack JSON here..."
                  rows={4}
                  className="w-full rounded-xl bg-zinc-900 border border-zinc-800 p-3 text-xs font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-indigo-500 resize-none"
                />

                {inputString.trim() && !importSummary && (
                  <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-700/40 text-xs text-amber-200 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      Input could not be parsed as a valid CNBACKUP string, course pack JSON, or .cnpack archive.
                    </span>
                  </div>
                )}

                {importSummary && (
                  <div className="p-4 rounded-xl bg-indigo-950/40 border border-indigo-800/60 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-indigo-300 flex items-center gap-1.5 min-w-0">
                        <GraduationCap className="w-4 h-4 shrink-0" />
                        <span className="truncate">
                          Preview: {importSummary.courseCode}
                        </span>
                      </div>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-mono shrink-0 ${
                          importSummary.hasPrivateMetrics
                            ? "bg-amber-950 text-amber-300 border border-amber-800"
                            : "bg-emerald-950 text-emerald-300 border border-emerald-800"
                        }`}
                      >
                        {importSummary.kind === "full_backup"
                          ? "Full Backup"
                          : importSummary.kind === "cnpack"
                          ? ".cnpack Archive"
                          : importSummary.hasPrivateMetrics
                          ? "Includes Personal Stats"
                          : "Clean Classmate Pack"}
                      </span>
                    </div>

                    {importSummary.courseName && (
                      <div className="text-[11px] text-zinc-400">{importSummary.courseName}</div>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
                      <div className="p-2 rounded-lg bg-zinc-900/80 border border-zinc-800">
                        <div className="text-zinc-500">Questions</div>
                        <div className="font-bold text-zinc-200">{importSummary.questionCount}</div>
                      </div>
                      <div className="p-2 rounded-lg bg-zinc-900/80 border border-zinc-800">
                        <div className="text-zinc-500">
                          {importSummary.kind === "full_backup" ? "Mastered" : "Concepts"}
                        </div>
                        <div className="font-bold text-zinc-200">
                          {importSummary.kind === "full_backup"
                            ? importSummary.masteredCount ?? 0
                            : importSummary.conceptCount}
                        </div>
                      </div>
                      <div className="p-2 rounded-lg bg-zinc-900/80 border border-zinc-800">
                        <div className="text-zinc-500">
                          {importSummary.kind === "cnpack" ? "Workspace Files" : "Lectures"}
                        </div>
                        <div className="font-bold text-zinc-200">
                          {importSummary.kind === "cnpack"
                            ? importSummary.workspaceFileCount ?? 0
                            : importSummary.lectureCount}
                        </div>
                      </div>
                      <div className="p-2 rounded-lg bg-zinc-900/80 border border-zinc-800">
                        <div className="text-zinc-500">
                          {importSummary.kind === "cnpack" ? "Transcripts" : "Solutions"}
                        </div>
                        <div className="font-bold text-zinc-200">
                          {importSummary.kind === "cnpack" ? (
                            (importSummary.cleanTranscriptCount ?? 0) > 0 &&
                            (importSummary.rawTranscriptCount ?? 0) > 0 ? (
                              <span className="text-amber-300">
                                {importSummary.cleanTranscriptCount} clean +{" "}
                                {importSummary.rawTranscriptCount} raw
                              </span>
                            ) : (importSummary.cleanTranscriptCount ?? 0) > 0 ? (
                              <span className="text-emerald-300">
                                {importSummary.cleanTranscriptCount} cleaned
                              </span>
                            ) : (importSummary.rawTranscriptCount ?? 0) > 0 ? (
                              <span className="text-amber-300">
                                {importSummary.rawTranscriptCount} raw fallback
                              </span>
                            ) : (
                              <span className="text-zinc-500">None</span>
                            )
                          ) : (
                            <span className="text-amber-300">
                              {importSummary.writtenSolutionCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={loading || !importSummary}
                    onClick={handleRestore}
                    className="flex-1 py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition cursor-pointer shadow-md"
                  >
                    {loading ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Importing...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4" />
                        <span>Confirm &amp; Import</span>
                      </>
                    )}
                  </button>

                  <label className="py-2.5 px-4 rounded-xl font-bold text-xs flex items-center gap-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer border border-zinc-700">
                    <FileText className="w-4 h-4" />
                    <span>Choose File</span>
                    <input
                      type="file"
                      accept=".json,.txt,.cnpack"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: SELECTIVE EXPORT & SHARE */}
          {activeTab === "selective" && (
            <div className="space-y-6">
              {!mergedData ? (
                <div className="p-8 rounded-xl bg-zinc-900/50 border border-zinc-800 text-center text-xs text-zinc-400">
                  Loading course bundle for {courseCode}...
                </div>
              ) : (
                <>
                  {/* Quick Presets */}
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-zinc-300 flex items-center justify-between">
                      <span>1. Choose a Quick Preset</span>
                      <span className="text-[11px] text-zinc-500 font-normal">
                        Click a preset to auto-configure filters
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleApplyPreset(PRESET_CLASSMATE)}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between ${
                          selectedPreset === PRESET_CLASSMATE
                            ? "bg-indigo-950/50 border-indigo-500 text-white shadow-sm"
                            : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                        }`}
                      >
                        <div>
                          <div className="font-bold text-xs flex items-center gap-1.5 text-indigo-300">
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Share with Classmates</span>
                          </div>
                          <div className="text-[11px] text-zinc-400 mt-1 leading-snug">
                            Notes, insights, &amp; written solutions. Excludes personal SM-2 &amp; mastery stats.
                          </div>
                        </div>
                        <span className="text-[9px] font-mono font-bold uppercase text-indigo-400 mt-2">
                          Recommended
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleApplyPreset(PRESET_BLANK)}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between ${
                          selectedPreset === PRESET_BLANK
                            ? "bg-indigo-950/50 border-indigo-500 text-white shadow-sm"
                            : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                        }`}
                      >
                        <div>
                          <div className="font-bold text-xs flex items-center gap-1.5 text-zinc-200">
                            <FileText className="w-3.5 h-3.5 text-amber-400" />
                            <span>Blank Worksheet Pack</span>
                          </div>
                          <div className="text-[11px] text-zinc-400 mt-1 leading-snug">
                            Questions, hints &amp; concepts only. Clean practice sheet for peers.
                          </div>
                        </div>
                        <span className="text-[9px] font-mono font-bold uppercase text-zinc-500 mt-2">
                          No Solutions
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleApplyPreset(PRESET_FULL)}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between ${
                          selectedPreset === PRESET_FULL
                            ? "bg-indigo-950/50 border-indigo-500 text-white shadow-sm"
                            : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                        }`}
                      >
                        <div>
                          <div className="font-bold text-xs flex items-center gap-1.5 text-zinc-200">
                            <Shield className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Full Course Export</span>
                          </div>
                          <div className="text-[11px] text-zinc-400 mt-1 leading-snug">
                            Everything for this course including SM-2 intervals, mastery, and stars.
                          </div>
                        </div>
                        <span className="text-[9px] font-mono font-bold uppercase text-emerald-400 mt-2">
                          100% Complete
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Week Scope */}
                  <div className="p-4 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-xs text-zinc-200 flex items-center gap-1.5">
                          <Clock className="w-4 h-4 text-violet-400" />
                          <span>Target Week Scope</span>
                          <span className="text-[11px] font-normal text-zinc-400">
                            {selectiveOptions.selectedWeeks === "all"
                              ? "(All Weeks Included)"
                              : isZeroWeeksSelected
                              ? "(0 Weeks Selected)"
                              : `(${selectiveOptions.selectedWeeks.length} Weeks Selected)`}
                          </span>
                        </span>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          Click to toggle, or click and drag across pills to sweep-select a range.
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 self-start sm:self-auto">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPreset("custom");
                            setSelectiveOptions((prev) => ({ ...prev, selectedWeeks: "all" }));
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition border cursor-pointer ${
                            selectiveOptions.selectedWeeks === "all"
                              ? "bg-indigo-600/30 text-indigo-300 border-indigo-500/50"
                              : "bg-zinc-800 text-zinc-300 border-zinc-700 hover:bg-zinc-700 hover:text-white"
                          }`}
                        >
                          Select All
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPreset("custom");
                            setSelectiveOptions((prev) => ({ ...prev, selectedWeeks: [] }));
                          }}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-700 hover:bg-zinc-700 transition cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 select-none pt-1">
                      {(detectedWeeksInfo.hasGeneral || (detectedWeeksInfo.weekCountMap[0] || 0) > 0) && (
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleWeekMouseDown(0);
                          }}
                          onMouseEnter={() => handleWeekMouseEnter(0)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition border flex items-center gap-1.5 cursor-pointer ${
                            isWeekSelected(0)
                              ? "bg-indigo-600 text-white border-indigo-500 shadow-sm font-bold"
                              : "bg-zinc-950 text-zinc-400 border-zinc-800 hover:border-zinc-700 hover:text-zinc-200"
                          }`}
                        >
                          <span>General / Unassigned</span>
                          {detectedWeeksInfo.weekCountMap[0] !== undefined && (
                            <span
                              className={`text-[10px] px-1.5 rounded-full ${
                                isWeekSelected(0)
                                  ? "bg-indigo-700/80 text-white"
                                  : "bg-zinc-800 text-zinc-400"
                              }`}
                            >
                              {detectedWeeksInfo.weekCountMap[0]}
                            </span>
                          )}
                        </button>
                      )}

                      {weekList.map((w) => {
                        const selected = isWeekSelected(w);
                        const count = detectedWeeksInfo.weekCountMap[w];

                        return (
                          <button
                            key={w}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleWeekMouseDown(w);
                            }}
                            onMouseEnter={() => handleWeekMouseEnter(w)}
                            className={`px-3 py-1.5 rounded-lg text-xs transition border flex items-center gap-1 cursor-pointer font-medium ${
                              selected
                                ? "bg-indigo-600 text-white border-indigo-400 shadow-sm font-bold"
                                : "bg-zinc-950 text-zinc-400 border-zinc-800 hover:border-zinc-700 hover:text-zinc-200"
                            }`}
                          >
                            <span>W{w}</span>
                            {count !== undefined && count > 0 && (
                              <span
                                className={`text-[10px] px-1.5 rounded-full font-mono ${
                                  selected
                                    ? "bg-indigo-700/80 text-indigo-100"
                                    : "bg-zinc-800/90 text-zinc-500"
                                }`}
                              >
                                {count}
                              </span>
                            )}
                          </button>
                        );
                      })}

                      <button
                        type="button"
                        onClick={() => setExtraWeeks((prev) => prev + 1)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-zinc-400 hover:text-indigo-300 border border-dashed border-zinc-700 hover:border-indigo-500/60 bg-zinc-950/50 hover:bg-indigo-950/30 transition flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Week</span>
                      </button>
                    </div>

                    {isZeroWeeksSelected && (
                      <div className="p-3 rounded-xl bg-amber-950/50 border border-amber-600/40 text-amber-300 text-xs flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>
                          0 weeks selected — select at least one week pill or click &quot;Select All&quot;.
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Content & Privacy Checkboxes */}
                  <div className="space-y-3">
                    <div className="text-xs font-bold text-zinc-300">
                      2. Customize Content &amp; Privacy Checkboxes
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800 space-y-2.5">
                        <span className="font-bold uppercase tracking-wider text-[10px] text-indigo-400 flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>Curriculum &amp; Base Problems</span>
                        </span>
                        <label className="flex items-center gap-2 cursor-pointer text-zinc-300 select-none">
                          <input
                            type="checkbox"
                            checked={selectiveOptions.includeQuestions}
                            onChange={() => handleToggleOption("includeQuestions")}
                            className="rounded bg-zinc-800 text-indigo-600 border-zinc-700"
                          />
                          <span>Question Prompts &amp; Benchmark Answers</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer text-zinc-300 select-none">
                          <input
                            type="checkbox"
                            checked={selectiveOptions.includeConcepts}
                            onChange={() => handleToggleOption("includeConcepts")}
                            className="rounded bg-zinc-800 text-indigo-600 border-zinc-700"
                          />
                          <span>Core Theorems &amp; Concept Guides</span>
                        </label>
                      </div>

                      <div className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800 space-y-2.5">
                        <span className="font-bold uppercase tracking-wider text-[10px] text-violet-400 flex items-center gap-1.5">
                          <Mic className="w-3.5 h-3.5" />
                          <span>Lecture Intelligence Layer</span>
                        </span>
                        <label className="flex items-center gap-2 cursor-pointer text-zinc-300 select-none">
                          <input
                            type="checkbox"
                            checked={selectiveOptions.includeLectureNotes}
                            onChange={() => handleToggleOption("includeLectureNotes")}
                            className="rounded bg-zinc-800 text-indigo-600 border-zinc-700"
                          />
                          <span>Distilled Lecture Notes (KaTeX)</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer text-zinc-300 select-none">
                          <input
                            type="checkbox"
                            checked={selectiveOptions.includeSpokenIntuitions}
                            onChange={() => handleToggleOption("includeSpokenIntuitions")}
                            className="rounded bg-zinc-800 text-indigo-600 border-zinc-700"
                          />
                          <span>Spoken Intuitions &amp; Metaphors</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer text-zinc-300 select-none">
                          <input
                            type="checkbox"
                            checked={selectiveOptions.includeExamWarnings}
                            onChange={() => handleToggleOption("includeExamWarnings")}
                            className="rounded bg-zinc-800 text-indigo-600 border-zinc-700"
                          />
                          <span>Lecturer Exam Traps &amp; Pitfalls</span>
                        </label>
                      </div>

                      <div className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800 space-y-2.5">
                        <span className="font-bold uppercase tracking-wider text-[10px] text-amber-400 flex items-center gap-1.5">
                          <PenTool className="w-3.5 h-3.5" />
                          <span>Student Work</span>
                        </span>
                        <label className="flex items-center gap-2 cursor-pointer text-zinc-300 select-none">
                          <input
                            type="checkbox"
                            checked={selectiveOptions.includeWrittenSolutions}
                            onChange={() => handleToggleOption("includeWrittenSolutions")}
                            className="rounded bg-zinc-800 text-indigo-600 border-zinc-700"
                          />
                          <span className="font-semibold text-amber-300">
                            My Typed LaTeX Proofs &amp; Solutions
                          </span>
                        </label>
                      </div>

                      <div className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800 space-y-2.5">
                        <span className="font-bold uppercase tracking-wider text-[10px] text-emerald-400 flex items-center gap-1.5">
                          <Shield className="w-3.5 h-3.5" />
                          <span>Private Study Metrics</span>
                        </span>
                        <label className="flex items-center gap-2 cursor-pointer text-zinc-300 select-none">
                          <input
                            type="checkbox"
                            checked={selectiveOptions.includeSm2Stats}
                            onChange={() => handleToggleOption("includeSm2Stats")}
                            className="rounded bg-zinc-800 text-indigo-600 border-zinc-700"
                          />
                          <span>SM-2 Repetition Intervals &amp; Due Dates</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer text-zinc-300 select-none">
                          <input
                            type="checkbox"
                            checked={selectiveOptions.includeMasteryStatus}
                            onChange={() => handleToggleOption("includeMasteryStatus")}
                            className="rounded bg-zinc-800 text-indigo-600 border-zinc-700"
                          />
                          <span>Question Mastery Status (Mastered / Review)</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer text-zinc-300 select-none">
                          <input
                            type="checkbox"
                            checked={selectiveOptions.includeStarredFlags}
                            onChange={() => handleToggleOption("includeStarredFlags")}
                            className="rounded bg-zinc-800 text-indigo-600 border-zinc-700"
                          />
                          <span>Starred Favorites List</span>
                        </label>
                      </div>
                    </div>
                  </div>

                  {/* Export Summary */}
                  {exportBundle && (
                    <div className="p-4 rounded-xl bg-zinc-900 border border-zinc-800 space-y-2 text-xs">
                      <div className="flex items-center justify-between font-bold text-zinc-200">
                        <span>Export Package Summary</span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-mono ${
                            exportBundle.summary.hasPrivateMetrics
                              ? "bg-amber-950 text-amber-400 border border-amber-800"
                              : "bg-emerald-950 text-emerald-400 border border-emerald-800"
                          }`}
                        >
                          {exportBundle.summary.hasPrivateMetrics
                            ? "Includes Personal Stats"
                            : "Clean Classmate Share"}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-zinc-400 text-[11px] pt-1">
                        <span>{exportBundle.summary.questionCount} Questions</span>
                        <span>•</span>
                        <span>{exportBundle.summary.conceptCount} Concepts</span>
                        <span>•</span>
                        <span>{exportBundle.summary.lectureCount} Lectures</span>
                        <span>•</span>
                        <span>{exportBundle.summary.insightCount} Insights</span>
                        <span>•</span>
                        <span className="font-semibold text-amber-300">
                          {exportBundle.summary.writtenSolutionCount} Solutions
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Format Picker & Export */}
                  <div className="space-y-3 pt-2 border-t border-zinc-800">
                    <div className="text-xs font-bold text-zinc-300">
                      3. Select Output Format &amp; Export
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setExportFormat("json")}
                        className={`px-3 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 border ${
                          exportFormat === "json"
                            ? "bg-indigo-600 text-white border-indigo-500 shadow-md"
                            : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200"
                        }`}
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Shared Pack (.json)</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setExportFormat("markdown")}
                        className={`px-3 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 border ${
                          exportFormat === "markdown"
                            ? "bg-indigo-600 text-white border-indigo-500 shadow-md"
                            : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200"
                        }`}
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        <span>Markdown (.md)</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setExportFormat("string")}
                        className={`px-3 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 border ${
                          exportFormat === "string"
                            ? "bg-indigo-600 text-white border-indigo-500 shadow-md"
                            : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200"
                        }`}
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copyable String</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleDownloadSelective}
                      disabled={!exportBundle || isZeroWeeksSelected}
                      className="w-full py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white font-bold text-xs shadow-lg shadow-indigo-600/25 transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {exportFormat === "json" ? (
                        <>
                          <Download className="w-4 h-4" />
                          <span>Download Shared Course Pack (.json)</span>
                        </>
                      ) : exportFormat === "markdown" ? (
                        <>
                          <FileDown className="w-4 h-4" />
                          <span>Download Formatted Document (.md)</span>
                        </>
                      ) : (
                        <>
                          {copiedSelective ? (
                            <Check className="w-4 h-4" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                          <span>
                            {copiedSelective
                              ? "Copied String to Clipboard!"
                              : "Copy Shareable String to Clipboard"}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: FULL BACKUP */}
          {activeTab === "save" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800">
                  <div className="text-[10px] text-zinc-400 font-medium">Courses</div>
                  <div className="text-xl font-black text-zinc-100 mt-1">{stats.totalCourses}</div>
                </div>
                <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800">
                  <div className="text-[10px] text-zinc-400 font-medium">Mastered</div>
                  <div className="text-xl font-black text-emerald-400 mt-1">
                    {stats.totalMastered}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800">
                  <div className="text-[10px] text-zinc-400 font-medium">Starred</div>
                  <div className="text-xl font-black text-amber-400 mt-1">{stats.totalStarred}</div>
                </div>
                <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800">
                  <div className="text-[10px] text-zinc-400 font-medium">My Solutions</div>
                  <div className="text-xl font-black text-indigo-400 mt-1">
                    {stats.totalWithSolutions}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold text-zinc-300 flex items-center justify-between">
                  <span>Portable Save String (All Courses &amp; Progress)</span>
                  <span className="text-[10px] font-normal text-zinc-500">
                    CNBACKUP:v1 • Works across Local Studio &amp; GitHub Pages
                  </span>
                </div>
                <textarea
                  readOnly
                  value={saveString}
                  rows={5}
                  className="w-full rounded-xl bg-zinc-900/90 border border-zinc-800 p-3 text-[11px] font-mono text-zinc-300 resize-none focus:outline-none focus:border-indigo-500 select-all"
                  onClick={(e) => (e.target as HTMLTextAreaElement).select()}
                />
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={!saveString}
                    onClick={handleCopyFullBackup}
                    className={`flex-1 py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50 ${
                      copied
                        ? "bg-emerald-600 text-white"
                        : "bg-indigo-600 hover:bg-indigo-500 text-white"
                    }`}
                  >
                    {copied ? (
                      <>
                        <Check className="w-4 h-4" />
                        <span>Copied to Clipboard!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>Copy Save String</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={!saveString && !backupPayload}
                    onClick={handleDownloadFullBackup}
                    className="py-2.5 px-4 rounded-xl font-bold text-xs flex items-center gap-2 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-200 transition cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download .json</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: CLEAN SLATE */}
          {activeTab === "reset" && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-zinc-900 border border-zinc-800 space-y-2 text-xs leading-relaxed text-zinc-300">
                <div className="font-bold text-zinc-100 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Reset Personal Progress</span>
                </div>
                <p>
                  Personal solutions, mastery statuses, SM-2 schedules, and stars are stored separately
                  from base course files ({isLocal ? "in userdata/ and browser storage" : "in browser localStorage"}).
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold text-zinc-300">Reset Scope</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setResetScope("active");
                      setConfirmingReset(false);
                    }}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      resetScope === "active"
                        ? "bg-rose-950/35 border-rose-500/60 text-white"
                        : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                    }`}
                  >
                    <div className="font-bold">Active Course Only ({courseCode})</div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      Preserves progress in all other courses.
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setResetScope("all");
                      setConfirmingReset(false);
                    }}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      resetScope === "all"
                        ? "bg-rose-950/35 border-rose-500/60 text-white"
                        : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                    }`}
                  >
                    <div className="font-bold">All Courses</div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      Clears every course&apos;s personal study state.
                    </div>
                  </button>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-900/60 text-xs text-amber-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <strong>Tip:</strong> Export a copy in the <strong>Full Backup</strong> tab before
                  resetting so you can restore your progress at any time.
                </div>
              </div>

              {confirmingReset ? (
                <div className="p-4 rounded-xl bg-rose-950/50 border border-rose-500/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <span className="text-rose-200 font-semibold">
                    {resetScope === "active"
                      ? `Confirm clearing all personal progress for ${courseCode}?`
                      : "Confirm clearing all personal progress across EVERY course?"}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmingReset(false)}
                      className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleReset}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      {loading ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>{loading ? "Resetting..." : "Confirm Reset"}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingReset(true)}
                  className="w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 bg-rose-600 hover:bg-rose-500 text-white transition cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>
                    {resetScope === "active"
                      ? `Reset ${courseCode} Progress`
                      : "Reset All User Progress to Clean Slate"}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
