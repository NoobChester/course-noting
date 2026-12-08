"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  HardDrive,
  Headphones,
  HelpCircle,
  Layers,
  Lock,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Search,
  Sparkles,
  Volume2,
  X
} from "lucide-react";
import {
  Concept,
  CourseLecturePack,
  CourseMeta,
  LectureInsight,
  LectureNote,
  QuestionHintInsight,
  QuestionMeta
} from "@/lib/types";
import { useRuntimeMode } from "@/lib/runtime-mode";
import {
  fetchLecturePack,
  setActiveCourseId
} from "@/lib/pack-loader";
import { fetchStudyCourseBundle, resolveCourseId } from "@/lib/study-storage";
import {
  extractMediaId,
  findCueIndexForTime,
  formatSecondsToTimestamp,
  parseTimestampToSeconds,
  parseTranscriptCues,
  TranscriptCue
} from "@/lib/lecture-media";
import { BrowserStoredTranscript, loadBrowserTranscripts } from "@/lib/transcript-store";
import { MathRenderer } from "./MathRenderer";
import { LectureAudioBar, AudioSeekCommand, TimelineMarker } from "./LectureAudioBar";

interface ApiTranscriptSummary {
  filename: string;
  mediaId: string;
  size: number;
  chars: number;
  cueCount: number;
  modifiedAt: string;
}

interface ApiAudioSummary {
  filename: string;
  mediaId: string;
  size: number;
  modifiedAt: string;
  audioUrl: string;
}

type RightPanelMode = "feed" | "notes";
type FeedFilter = "all" | "intuition" | "exam_warning" | "hints";

interface FeedItem {
  kind: "insight" | "hint";
  key: string;
  seconds: number | null;
  timestamp: string;
  insight?: LectureInsight;
  hint?: QuestionHintInsight;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getLectureSortKey(lec: LectureNote, fallbackIdx: number): number {
  if (typeof lec.lectureNumber === "number" && Number.isFinite(lec.lectureNumber)) {
    return lec.lectureNumber;
  }
  const idMatch = lec.id.match(/^L(\d+)/i);
  if (idMatch) return Number.parseInt(idMatch[1], 10);
  return lec.week * 100 + fallbackIdx;
}

function collectLectureMediaCandidates(lec: LectureNote): {
  transcriptNames: string[];
  audioNames: string[];
  mediaIds: string[];
} {
  const transcriptNames: string[] = [];
  const audioNames: string[] = [];
  const mediaIds: string[] = [];

  if (lec.sourceTranscript) {
    const base = lec.sourceTranscript.replace(/\\/g, "/").split("/").pop();
    if (base) transcriptNames.push(base);
    const mid = extractMediaId(lec.sourceTranscript);
    if (mid) mediaIds.push(mid);
  }
  if (lec.sourceAudio) {
    const base = lec.sourceAudio.replace(/\\/g, "/").split("/").pop();
    if (base) audioNames.push(base);
    const mid = extractMediaId(lec.sourceAudio);
    if (mid) mediaIds.push(mid);
  }
  if (lec.echo360Url) {
    const seg = lec.echo360Url.split("/").pop()?.split("?")[0];
    if (seg && seg.length >= 8) mediaIds.push(seg);
  }

  return { transcriptNames, audioNames, mediaIds };
}

export function LecturesWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isLocal, isStatic, isChecking } = useRuntimeMode();

  const queryCourse = searchParams.get("course");
  const queryLecture = searchParams.get("lecture");
  const queryTimeRaw = searchParams.get("t");
  const queryTimeSeconds = useMemo(() => {
    if (!queryTimeRaw) return null;
    const n = Number.parseInt(queryTimeRaw, 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }, [queryTimeRaw]);

  const [eventCourseId, setEventCourseId] = useState<string>("");
  const courseId = useMemo(
    () => resolveCourseId(queryCourse || eventCourseId || null),
    [queryCourse, eventCourseId]
  );

  const [reloadNonce, setReloadNonce] = useState(0);
  const loadKey = `${courseId}:${isLocal}:${reloadNonce}`;
  const [loadedKey, setLoadedKey] = useState<string>("");

  const [courseMeta, setCourseMeta] = useState<CourseMeta | null>(null);
  const [lectures, setLectures] = useState<LectureNote[]>([]);
  const [concepts, setConcepts] = useState<Concept[]>([]);
  const [questions, setQuestions] = useState<QuestionMeta[]>([]);
  const [cleanTranscripts, setCleanTranscripts] = useState<ApiTranscriptSummary[]>([]);
  const [rawTranscripts, setRawTranscripts] = useState<ApiTranscriptSummary[]>([]);
  const [browserTranscripts, setBrowserTranscripts] = useState<BrowserStoredTranscript[]>([]);
  const [audioFiles, setAudioFiles] = useState<ApiAudioSummary[]>([]);

  const [manualLectureId, setManualLectureId] = useState<string>("");
  const [rightMode, setRightMode] = useState<RightPanelMode>("feed");
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(false);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>("all");
  const [insightSearch, setInsightSearch] = useState<string>("");
  const [transcriptSearch, setTranscriptSearch] = useState<string>("");
  const [autoFollow, setAutoFollow] = useState<boolean>(true);

  const [transcriptPayload, setTranscriptPayload] = useState<{
    key: string;
    kind: "clean" | "raw";
    filename: string;
    content: string;
    error: string | null;
  }>({ key: "", kind: "clean", filename: "", content: "", error: null });

  const [playbackTime, setPlaybackTime] = useState<number>(0);
  const [audioDuration, setAudioDuration] = useState<number>(0);
  const [activeMarkerState, setActiveMarkerState] = useState<{ key: string; id: string | null }>({
    key: "",
    id: null
  });
  const [manualCueState, setManualCueState] = useState<{ key: string; index: number }>({
    key: "",
    index: -1
  });
  const [seekCommand, setSeekCommand] = useState<AudioSeekCommand | null>(null);
  const [scrollRequest, setScrollRequest] = useState<{ index: number; nonce: number }>({
    index: -1,
    nonce: 0
  });
  const [feedScrollRequest, setFeedScrollRequest] = useState<{ key: string; nonce: number }>({
    key: "",
    nonce: 0
  });

  const transcriptContainerRef = useRef<HTMLDivElement | null>(null);
  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const appliedDeepLinkRef = useRef<string>("");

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
        setManualLectureId("");
        setInsightSearch("");
        setTranscriptSearch("");
      }
    };
    const onUserdataChange = () => setReloadNonce((n) => n + 1);

    window.addEventListener("cn_active_course_change", onCourseChange);
    window.addEventListener("cn_userdata_changed", onUserdataChange);
    return () => {
      window.removeEventListener("cn_active_course_change", onCourseChange);
      window.removeEventListener("cn_userdata_changed", onUserdataChange);
    };
  }, []);

  // Load lecture pack, base concept/question lookup, and local raw/clean media catalog
  useEffect(() => {
    if (isChecking) return;
    let cancelled = false;

    async function loadWorkspace() {
      const [bundle, localLecRes, rawRes, cachedTranscripts] = await Promise.all([
        fetchStudyCourseBundle(courseId, isLocal),
        isLocal
          ? fetch(`/api/lectures?course=${encodeURIComponent(courseId)}`, { cache: "no-store" })
              .then((r) => (r.ok ? (r.json() as Promise<CourseLecturePack>) : null))
              .catch(() => null)
          : Promise.resolve(null),
        isLocal
          ? fetch(`/api/lectures/raw?course=${encodeURIComponent(courseId)}`, { cache: "no-store" })
              .then((r) =>
                r.ok
                  ? (r.json() as Promise<{
                      cleanTranscripts?: ApiTranscriptSummary[];
                      transcripts?: ApiTranscriptSummary[];
                      audioFiles?: ApiAudioSummary[];
                    }>)
                  : null
              )
              .catch(() => null)
          : Promise.resolve(null),
        loadBrowserTranscripts(courseId)
      ]);

      let lectureList = localLecRes?.lectures || [];
      if (lectureList.length === 0) {
        const staticPack = await fetchLecturePack(courseId);
        lectureList = staticPack?.lectures || [];
      }

      if (cancelled) return;

      const sortedLectures = [...lectureList].sort(
        (a, b) => getLectureSortKey(a, 0) - getLectureSortKey(b, 0)
      );

      setCourseMeta(bundle.courseMeta);
      setConcepts(bundle.concepts);
      setQuestions(bundle.questions);
      setLectures(sortedLectures);
      setCleanTranscripts(rawRes?.cleanTranscripts || []);
      setRawTranscripts(rawRes?.transcripts || []);
      setBrowserTranscripts(cachedTranscripts);
      setAudioFiles(rawRes?.audioFiles || []);
      setLoadedKey(loadKey);
    }

    void loadWorkspace();
    return () => {
      cancelled = true;
    };
  }, [courseId, isLocal, isChecking, loadKey]);

  const loading = isChecking || loadedKey !== loadKey;

  const conceptsMap = useMemo(() => {
    const map = new Map<string, Concept>();
    for (const c of concepts) map.set(c.slug, c);
    return map;
  }, [concepts]);

  const questionsMap = useMemo(() => {
    const map = new Map<string, QuestionMeta>();
    for (const q of questions) map.set(q.id, q);
    return map;
  }, [questions]);

  const activeLecture = useMemo(() => {
    if (lectures.length === 0) return null;
    if (manualLectureId) {
      const found = lectures.find((l) => l.id === manualLectureId);
      if (found) return found;
    }
    if (queryLecture) {
      const found = lectures.find(
        (l) => l.id.toLowerCase() === queryLecture.toLowerCase()
      );
      if (found) return found;
    }
    return lectures[0];
  }, [lectures, manualLectureId, queryLecture]);

  const activeLectureIndex = useMemo(() => {
    if (!activeLecture) return -1;
    return lectures.findIndex((l) => l.id === activeLecture.id);
  }, [lectures, activeLecture]);

  // Match local or browser-imported audio & transcript for the currently selected lecture
  const matchedMedia = useMemo(() => {
    if (!activeLecture) {
      return {
        audio: null as ApiAudioSummary | null,
        transcript: null as ApiTranscriptSummary | null,
        browserContent: "",
        transcriptKind: "clean" as "clean" | "raw",
        sourceLocation: "none" as "local" | "browser" | "none"
      };
    }

    const { transcriptNames, audioNames, mediaIds } = collectLectureMediaCandidates(activeLecture);

    const findMatch = <T extends { filename: string; mediaId: string }>(
      list: T[],
      exactNames: string[]
    ): T | null => {
      for (const name of exactNames) {
        const hit = list.find((item) => item.filename.toLowerCase() === name.toLowerCase());
        if (hit) return hit;
      }
      for (const mid of mediaIds) {
        const hit = list.find(
          (item) =>
            item.mediaId.toLowerCase() === mid.toLowerCase() ||
            item.mediaId.toLowerCase().startsWith(mid.toLowerCase()) ||
            mid.toLowerCase().startsWith(item.mediaId.toLowerCase())
        );
        if (hit) return hit;
      }
      return null;
    };

    const cleanDiskHit = isLocal ? findMatch(cleanTranscripts, transcriptNames) : null;
    const rawDiskHit = isLocal && !cleanDiskHit ? findMatch(rawTranscripts, transcriptNames) : null;
    const audioHit = isLocal ? findMatch(audioFiles, audioNames) : null;

    if (cleanDiskHit || rawDiskHit) {
      return {
        audio: audioHit,
        transcript: cleanDiskHit || rawDiskHit,
        browserContent: "",
        transcriptKind: (cleanDiskHit ? "clean" : "raw") as "clean" | "raw",
        sourceLocation: "local" as const
      };
    }

    // Fallback to IndexedDB browser-cached transcripts (from Static/Browser .cnpack import)
    const browserCleanList = browserTranscripts.filter((t) => t.sourceKind === "clean");
    const browserRawList = browserTranscripts.filter((t) => t.sourceKind === "raw");
    const browserCleanHit = findMatch(browserCleanList, transcriptNames);
    const browserRawHit = browserCleanHit ? null : findMatch(browserRawList, transcriptNames);
    const browserHit = browserCleanHit || browserRawHit;

    if (browserHit) {
      return {
        audio: audioHit,
        transcript: null as ApiTranscriptSummary | null,
        browserContent: browserHit.content,
        transcriptKind: browserHit.sourceKind,
        sourceLocation: "browser" as const
      };
    }

    return {
      audio: audioHit,
      transcript: null as ApiTranscriptSummary | null,
      browserContent: "",
      transcriptKind: "clean" as "clean" | "raw",
      sourceLocation: "none" as const
    };
  }, [activeLecture, isLocal, cleanTranscripts, rawTranscripts, browserTranscripts, audioFiles]);

  const activeTranscriptReqKey = useMemo(() => {
    if (matchedMedia.sourceLocation !== "local" || !matchedMedia.transcript || !activeLecture) {
      return "";
    }
    return `${courseId}:${activeLecture.id}:${matchedMedia.transcriptKind}:${matchedMedia.transcript.filename}`;
  }, [courseId, activeLecture, matchedMedia]);

  // Fetch cleaned (or fallback raw) transcript when selection changes
  useEffect(() => {
    if (!activeTranscriptReqKey || !matchedMedia.transcript) return;
    let cancelled = false;

    const paramName = matchedMedia.transcriptKind === "clean" ? "clean" : "file";
    const fname = matchedMedia.transcript.filename;
    const kind = matchedMedia.transcriptKind;
    const reqKey = activeTranscriptReqKey;

    fetch(
      `/api/lectures/raw?course=${encodeURIComponent(courseId)}&${paramName}=${encodeURIComponent(fname)}`,
      { cache: "no-store" }
    )
      .then(async (res) => {
        const data = (await res.json()) as { content?: string; error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setTranscriptPayload({
            key: reqKey,
            kind,
            filename: fname,
            content: "",
            error: data.error || "Failed to load transcript."
          });
        } else {
          setTranscriptPayload({
            key: reqKey,
            kind,
            filename: fname,
            content: data.content || "",
            error: null
          });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setTranscriptPayload({
          key: reqKey,
          kind,
          filename: fname,
          content: "",
          error: "Network error loading transcript."
        });
      });

    return () => {
      cancelled = true;
    };
  }, [activeTranscriptReqKey, courseId, matchedMedia.transcript, matchedMedia.transcriptKind]);

  const loadingTranscript =
    Boolean(activeTranscriptReqKey) && transcriptPayload.key !== activeTranscriptReqKey;

  const cues = useMemo<TranscriptCue[]>(() => {
    if (matchedMedia.sourceLocation === "browser" && matchedMedia.browserContent) {
      return parseTranscriptCues(matchedMedia.browserContent);
    }
    if (!activeTranscriptReqKey || transcriptPayload.key !== activeTranscriptReqKey) return [];
    if (transcriptPayload.error || !transcriptPayload.content) return [];
    return parseTranscriptCues(transcriptPayload.content);
  }, [matchedMedia.sourceLocation, matchedMedia.browserContent, activeTranscriptReqKey, transcriptPayload]);

  const filteredCues = useMemo(() => {
    const q = transcriptSearch.trim().toLowerCase();
    if (!q) return cues;
    return cues.filter(
      (c) => c.text.toLowerCase().includes(q) || c.timestamp.toLowerCase().includes(q)
    );
  }, [cues, transcriptSearch]);

  const triggerScrollToCue = useCallback((idx: number) => {
    if (idx < 0) return;
    setScrollRequest((prev) => ({ index: idx, nonce: prev.nonce + 1 }));
  }, []);

  useEffect(() => {
    if (scrollRequest.index < 0) return;
    const container = transcriptContainerRef.current;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(`[data-cue-idx="${scrollRequest.index}"]`);
    if (!el) return;
    const topTarget = Math.max(0, el.offsetTop - container.clientHeight * 0.35);
    container.scrollTo({ top: topTarget, behavior: "smooth" });
  }, [scrollRequest]);

  useEffect(() => {
    if (!feedScrollRequest.key) return;
    const container = feedContainerRef.current;
    if (!container) return;
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(feedScrollRequest.key)
        : feedScrollRequest.key.replace(/"/g, '\\"');
    const el = container.querySelector<HTMLElement>(`[data-feed-key="${escaped}"]`);
    if (!el) return;
    const topTarget = Math.max(0, el.offsetTop - container.clientHeight * 0.25);
    container.scrollTo({ top: topTarget, behavior: "smooth" });
  }, [feedScrollRequest]);

  const handleJumpToTimestamp = (seconds: number, autoPlay: boolean) => {
    const targetSec = Math.max(0, Math.floor(seconds));
    const cueIdx = findCueIndexForTime(cues, targetSec);
    const lectureKey = activeLecture?.id || "";

    if (cueIdx >= 0) {
      setManualCueState({ key: lectureKey, index: cueIdx });
      triggerScrollToCue(cueIdx);
    }

    if (matchedMedia.audio) {
      setPlaybackTime(targetSec);
      setSeekCommand((prev) => ({
        seconds: targetSec,
        autoPlay,
        nonce: (prev?.nonce ?? 0) + 1
      }));
    }
  };

  const handleTimelineMarkerClick = (marker: TimelineMarker) => {
    if (!activeLecture) return;
    const cueIdx = findCueIndexForTime(cues, Math.max(0, Math.floor(marker.seconds)));
    if (cueIdx >= 0) {
      setManualCueState({ key: activeLecture.id, index: cueIdx });
      triggerScrollToCue(cueIdx);
    }
    setActiveMarkerState({ key: activeLecture.id, id: marker.id });
    setRightCollapsed(false);
    setRightMode("feed");
    setInsightSearch("");
    if (marker.kind === "hint" && (feedFilter === "intuition" || feedFilter === "exam_warning")) {
      setFeedFilter("all");
    } else if (marker.kind !== "hint" && feedFilter === "hints") {
      setFeedFilter("all");
    }
    setFeedScrollRequest((prev) => ({ key: marker.id, nonce: prev.nonce + 1 }));
  };

  // Apply deep-linked ?t=<seconds> once cues / audio are ready
  useEffect(() => {
    if (queryTimeSeconds === null || !activeLecture) return;
    const dlKey = `${courseId}:${activeLecture.id}:${queryTimeSeconds}`;
    if (appliedDeepLinkRef.current === dlKey) return;
    if (cues.length === 0 && !matchedMedia.audio) return;

    appliedDeepLinkRef.current = dlKey;
    const targetSec = Math.max(0, Math.floor(queryTimeSeconds));
    const cueIdx = findCueIndexForTime(cues, targetSec);
    const lectureKey = activeLecture.id;

    const timer = window.setTimeout(() => {
      if (cueIdx >= 0) {
        setManualCueState({ key: lectureKey, index: cueIdx });
        triggerScrollToCue(cueIdx);
      }
      if (matchedMedia.audio) {
        setPlaybackTime(targetSec);
        setSeekCommand((prev) => ({
          seconds: targetSec,
          autoPlay: false,
          nonce: (prev?.nonce ?? 0) + 1
        }));
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [queryTimeSeconds, courseId, activeLecture, cues, matchedMedia.audio, triggerScrollToCue]);

  const activeCueIndex = useMemo(() => {
    if (cues.length === 0) return -1;
    if (playbackTime > 0 && matchedMedia.audio) {
      return findCueIndexForTime(cues, playbackTime);
    }
    if (manualCueState.key === (activeLecture?.id || "")) {
      return manualCueState.index;
    }
    return -1;
  }, [cues, playbackTime, matchedMedia.audio, manualCueState, activeLecture]);

  const lastAutoScrolledCueRef = useRef<number>(-1);
  useEffect(() => {
    if (!autoFollow || !matchedMedia.audio || activeCueIndex < 0) return;
    if (lastAutoScrolledCueRef.current === activeCueIndex) return;
    lastAutoScrolledCueRef.current = activeCueIndex;
    const container = transcriptContainerRef.current;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(`[data-cue-idx="${activeCueIndex}"]`);
    if (!el) return;
    const topTarget = Math.max(0, el.offsetTop - container.clientHeight * 0.35);
    container.scrollTo({ top: topTarget, behavior: "smooth" });
  }, [autoFollow, matchedMedia.audio, activeCueIndex]);

  const handleSelectLecture = (lecId: string) => {
    setManualLectureId(lecId);
    setPlaybackTime(0);
    setAudioDuration(0);
    setSeekCommand(null);
    setActiveMarkerState({ key: lecId, id: null });
    setManualCueState({ key: lecId, index: -1 });
    lastAutoScrolledCueRef.current = -1;
    router.replace(
      `/lectures?course=${encodeURIComponent(courseId)}&lecture=${encodeURIComponent(lecId)}`
    );
  };

  // Build sorted, filterable Right Panel feed
  const feedItems = useMemo<FeedItem[]>(() => {
    if (!activeLecture) return [];
    const items: FeedItem[] = [];

    (activeLecture.insights || []).forEach((ins, idx) => {
      const secs =
        typeof ins.seconds === "number" && Number.isFinite(ins.seconds)
          ? ins.seconds
          : ins.timestamp
          ? parseTimestampToSeconds(ins.timestamp)
          : null;
      items.push({
        kind: "insight",
        key: ins.id || `ins-${idx}`,
        seconds: secs,
        timestamp: ins.timestamp || (secs !== null ? formatSecondsToTimestamp(secs) : ""),
        insight: ins
      });
    });

    (activeLecture.questionHints || []).forEach((qh, idx) => {
      const secs = qh.timestamp ? parseTimestampToSeconds(qh.timestamp) : null;
      items.push({
        kind: "hint",
        key: `hint-${qh.questionId}-${idx}`,
        seconds: secs,
        timestamp: qh.timestamp || "",
        hint: qh
      });
    });

    items.sort((a, b) => (a.seconds ?? 999999) - (b.seconds ?? 999999));
    return items;
  }, [activeLecture]);

  const filteredFeed = useMemo(() => {
    const q = insightSearch.trim().toLowerCase();
    return feedItems.filter((item) => {
      if (feedFilter === "intuition" && !(item.kind === "insight" && item.insight?.type === "intuition")) {
        return false;
      }
      if (
        feedFilter === "exam_warning" &&
        !(item.kind === "insight" && item.insight?.type === "exam_warning")
      ) {
        return false;
      }
      if (feedFilter === "hints" && item.kind !== "hint") {
        return false;
      }
      if (!q) return true;
      if (item.kind === "insight" && item.insight) {
        const hay = `${item.insight.title} ${item.insight.content || item.insight.text || ""} ${item.insight.conceptSlug || ""}`.toLowerCase();
        return hay.includes(q);
      }
      if (item.kind === "hint" && item.hint) {
        const qTitle = questionsMap.get(item.hint.questionId)?.title || "";
        const hay = `${item.hint.questionId} ${qTitle} ${item.hint.hint}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [feedItems, feedFilter, insightSearch, questionsMap]);

  const insightCounts = useMemo(() => {
    const insights = activeLecture?.insights || [];
    const hints = activeLecture?.questionHints || [];
    return {
      all: insights.length + hints.length,
      intuition: insights.filter((i) => i.type === "intuition").length,
      exam_warning: insights.filter((i) => i.type === "exam_warning").length,
      hints: hints.length
    };
  }, [activeLecture]);

  const timelineMarkers = useMemo<TimelineMarker[]>(() => {
    if (!activeLecture) return [];
    const insightMarkers: TimelineMarker[] = (activeLecture.insights || [])
      .map((ins, idx): TimelineMarker | null => {
        const secs =
          typeof ins.seconds === "number" && Number.isFinite(ins.seconds)
            ? ins.seconds
            : ins.timestamp
            ? parseTimestampToSeconds(ins.timestamp)
            : null;
        if (secs === null) return null;
        return {
          id: ins.id || `ins-${idx}`,
          title: ins.title,
          timestamp: ins.timestamp || formatSecondsToTimestamp(secs),
          seconds: secs,
          kind: ins.type === "exam_warning" ? "exam_warning" : "intuition",
          conceptSlug: ins.conceptSlug
        };
      })
      .filter((m): m is TimelineMarker => m !== null);

    const hintMarkers: TimelineMarker[] = (activeLecture.questionHints || [])
      .map((qh, idx): TimelineMarker | null => {
        const secs = qh.timestamp ? parseTimestampToSeconds(qh.timestamp) : null;
        if (secs === null) return null;
        const qTitle = questionsMap.get(qh.questionId)?.title;
        return {
          id: `hint-${qh.questionId}-${idx}`,
          title: qTitle ? `${qh.questionId} — ${qTitle}` : qh.questionId,
          timestamp: qh.timestamp || formatSecondsToTimestamp(secs),
          seconds: secs,
          kind: "hint"
        };
      })
      .filter((m): m is TimelineMarker => m !== null);

    return [...insightMarkers, ...hintMarkers].sort((a, b) => a.seconds - b.seconds);
  }, [activeLecture, questionsMap]);

  const fallbackDuration = useMemo(() => {
    const maxCueSec = cues.reduce((max, c) => (c.seconds !== null && c.seconds > max ? c.seconds : max), 0);
    const maxMarkerSec = timelineMarkers.reduce((max, m) => (m.seconds > max ? m.seconds : max), 0);
    return Math.max(maxCueSec + 60, maxMarkerSec + 60, 1);
  }, [cues, timelineMarkers]);

  const hasAudio = Boolean(isLocal && matchedMedia.audio);
  const hasTranscript = Boolean(matchedMedia.transcript || matchedMedia.browserContent);
  const leftPanelCompletelyUnavailable = !hasAudio && !hasTranscript;

  if (loading) {
    return (
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-12 text-sm text-zinc-400">
        Loading lectures for <span className="font-mono text-zinc-200">{courseId.toUpperCase()}</span>...
      </div>
    );
  }

  if (lectures.length === 0) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800 p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 flex items-center justify-center mx-auto">
            <Headphones className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-white">No Lecture Insights Yet</h1>
          <p className="text-sm text-zinc-400 max-w-lg mx-auto">
            <span className="font-semibold text-zinc-200">{courseMeta?.code || courseId.toUpperCase()}</span>{" "}
            does not have any Layer 2 lecture files in <code className="text-indigo-300">lectures/</code> yet.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              href={`/concepts?course=${encodeURIComponent(courseId)}`}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition"
            >
              Browse Concepts
            </Link>
            <Link
              href={`/ingestion?course=${encodeURIComponent(courseId)}`}
              className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold border border-zinc-700 transition"
            >
              Open Ingestion Studio
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
      {/* Compact Top Lecture Switcher Bar */}
      <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              disabled={activeLectureIndex <= 0}
              onClick={() => activeLectureIndex > 0 && handleSelectLecture(lectures[activeLectureIndex - 1].id)}
              className="p-2 rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-300 hover:text-white hover:border-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer shrink-0"
              title="Previous lecture"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="relative flex-1 min-w-0">
              <select
                aria-label="Select lecture"
                value={activeLecture?.id || ""}
                onChange={(e) => handleSelectLecture(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-sm font-semibold text-white focus:outline-none focus:border-indigo-500 cursor-pointer"
              >
                {lectures.map((lec) => (
                  <option key={lec.id} value={lec.id}>
                    {lec.lectureNumber ? `L${String(lec.lectureNumber).padStart(2, "0")}` : lec.id} • Wk{" "}
                    {lec.week} — {lec.title} ({lec.insights?.length || 0} insights,{" "}
                    {lec.questionHints?.length || 0} hints)
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={activeLectureIndex < 0 || activeLectureIndex >= lectures.length - 1}
              onClick={() =>
                activeLectureIndex >= 0 &&
                activeLectureIndex < lectures.length - 1 &&
                handleSelectLecture(lectures[activeLectureIndex + 1].id)
              }
              className="p-2 rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-300 hover:text-white hover:border-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer shrink-0"
              title="Next lecture"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
            {activeLecture && (
              <>
                <span className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-300 font-mono">
                  Week {activeLecture.week}
                  {activeLecture.date ? ` • ${activeLecture.date}` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => setRightCollapsed((c) => !c)}
                  aria-expanded={!rightCollapsed}
                  title={
                    rightCollapsed
                      ? "Show lecture insights panel"
                      : "Shrink lecture insights panel"
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-semibold transition cursor-pointer ${
                    rightCollapsed
                      ? "bg-indigo-600 hover:bg-indigo-500 border-indigo-500 text-white shadow-sm"
                      : "bg-indigo-950/60 hover:bg-indigo-950 border-indigo-500/30 text-indigo-300"
                  }`}
                >
                  {rightCollapsed ? (
                    <PanelRightOpen className="w-3.5 h-3.5" />
                  ) : (
                    <PanelRightClose className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {rightCollapsed ? `Show Insights (${insightCounts.all})` : `${insightCounts.all} Takeaways`}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>

        {activeLecture && (activeLecture.topics?.length || 0) > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
            <span className="text-zinc-500 font-semibold mr-1">Topics:</span>
            {activeLecture.topics.map((topic, i) => (
              <span
                key={i}
                className="px-2 py-0.5 rounded-md bg-zinc-950/80 border border-zinc-800/80 text-zinc-300"
              >
                {topic}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Strict 2-Panel Split (Left expands full width when Right is shrunk) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT PANEL: Audio Player + Cleaned Transcript */}
        <section
          className={`${
            rightCollapsed ? "lg:col-span-12" : "lg:col-span-6"
          } rounded-2xl bg-zinc-950 border border-zinc-800 overflow-hidden relative transition-all`}
        >
          <div className="px-4 py-3 border-b border-zinc-800 bg-zinc-900/50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-cyan-400" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                Audio &amp; Cleaned Transcript
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {leftPanelCompletelyUnavailable ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-800 border border-zinc-700 text-[10px] font-semibold text-zinc-400">
                  <Lock className="w-2.5 h-2.5" />
                  <span>Media Unavailable</span>
                </span>
              ) : hasTranscript ? (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
                    matchedMedia.transcriptKind === "clean"
                      ? "bg-emerald-950/60 border-emerald-500/35 text-emerald-300"
                      : "bg-amber-950/60 border-amber-500/35 text-amber-300"
                  }`}
                >
                  <HardDrive className="w-2.5 h-2.5" />
                  <span>
                    {matchedMedia.transcriptKind === "clean"
                      ? "Cleaned Transcript"
                      : "Raw Transcript Fallback"}
                    {matchedMedia.sourceLocation === "browser" ? " (.cnpack)" : ""}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-700 text-[10px] font-semibold text-zinc-400">
                  Audio Only
                </span>
              )}

              {rightCollapsed && (
                <button
                  type="button"
                  onClick={() => setRightCollapsed(false)}
                  aria-expanded={false}
                  title="Expand lecture insights panel"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold transition cursor-pointer shadow-sm"
                >
                  <PanelRightOpen className="w-3.5 h-3.5" />
                  <span>Show Insights ({insightCounts.all})</span>
                </button>
              )}
            </div>
          </div>

          {/* Grey-out overlay only when BOTH audio and transcript are missing */}
          {leftPanelCompletelyUnavailable && (
            <div className="p-4 m-4 mb-0 rounded-xl bg-zinc-900/95 border border-zinc-700/80 flex items-start gap-3 z-10 relative">
              <Lock className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <div className="font-semibold text-zinc-200">
                  Local Audio &amp; Transcript Unavailable
                </div>
                <p className="text-zinc-400 leading-relaxed">
                  {isStatic || !isLocal
                    ? "No cached transcript was included in this .cnpack import (and .m4a audio is never bundled). Re-export with \"Include transcripts\" enabled or open in Local Studio with courses/<CODE>/raw_files/."
                    : "No matching audio (.m4a) or transcript was found under raw_files/ for this lecture on disk."}
                </p>
              </div>
            </div>
          )}

          <div
            className={`p-4 space-y-4 transition ${
              leftPanelCompletelyUnavailable
                ? "opacity-40 grayscale pointer-events-none select-none"
                : ""
            }`}
          >
            {/* Audio Player Box */}
            <div
              className={`p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 space-y-2 ${
                !hasAudio && !leftPanelCompletelyUnavailable ? "opacity-55 grayscale" : ""
              }`}
            >
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-semibold text-cyan-300 flex items-center gap-1.5">
                  <Headphones className="w-3.5 h-3.5" />
                  <span>Lecture Audio</span>
                </span>
                {hasAudio && matchedMedia.audio ? (
                  <span className="text-[11px] font-mono text-zinc-400 truncate">
                    {matchedMedia.audio.filename} ({formatBytes(matchedMedia.audio.size)})
                  </span>
                ) : (
                  <span className="text-[11px] text-zinc-500">
                    {isStatic || !isLocal ? "Not bundled in .cnpack" : "No local .m4a audio"}
                  </span>
                )}
              </div>

              <LectureAudioBar
                audioUrl={matchedMedia.audio?.audioUrl ?? null}
                hasAudio={hasAudio}
                disabled={leftPanelCompletelyUnavailable || !hasAudio}
                currentTime={playbackTime}
                audioDuration={audioDuration}
                fallbackDuration={fallbackDuration}
                markers={timelineMarkers}
                activeMarkerId={
                  activeMarkerState.key === (activeLecture?.id || "") ? activeMarkerState.id : null
                }
                seekCommand={seekCommand}
                onTimeUpdate={setPlaybackTime}
                onDurationChange={setAudioDuration}
                onMarkerClick={handleTimelineMarkerClick}
              />

              {!hasAudio && (
                <div className="text-[11px] text-zinc-500 pt-0.5">
                  {hasTranscript
                    ? "Audio unavailable (.m4a omitted) — transcript jump & highlighting remain active."
                    : "Audio playback disabled (place recording in raw_files/audio/)."}
                </div>
              )}
            </div>

            {/* Cleaned Transcript Viewer */}
            <div
              className={`space-y-2.5 ${
                !hasTranscript && !leftPanelCompletelyUnavailable ? "opacity-55" : ""
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                  <FileText className="w-3.5 h-3.5 text-emerald-400" />
                  <span>
                    Transcript{" "}
                    {hasTranscript
                      ? `(${cues.length} blocks)`
                      : ""}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!matchedMedia.audio}
                    onClick={() => setAutoFollow((v) => !v)}
                    className={`px-2 py-1 rounded-lg border text-[10px] font-semibold transition cursor-pointer disabled:opacity-40 ${
                      autoFollow
                        ? "bg-cyan-950/60 border-cyan-500/35 text-cyan-300"
                        : "bg-zinc-900 border-zinc-700 text-zinc-400"
                    }`}
                    title="Auto-scroll transcript during audio playback"
                  >
                    Auto-follow: {autoFollow ? "ON" : "OFF"}
                  </button>

                  <div className="relative w-44 sm:w-52">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={transcriptSearch}
                      onChange={(e) => setTranscriptSearch(e.target.value)}
                      placeholder="Filter transcript..."
                      className="w-full pl-8 pr-7 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500"
                    />
                    {transcriptSearch && (
                      <button
                        type="button"
                        onClick={() => setTranscriptSearch("")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div
                ref={transcriptContainerRef}
                className="h-[540px] overflow-y-auto rounded-xl bg-zinc-900/50 border border-zinc-800 p-3 space-y-2.5 relative"
              >
                {loadingTranscript ? (
                  <div className="text-xs text-zinc-400 py-8 text-center">
                    Loading cleaned transcript...
                  </div>
                ) : transcriptPayload.error ? (
                  <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-200">
                    {transcriptPayload.error}
                  </div>
                ) : filteredCues.length === 0 ? (
                  <div className="text-xs text-zinc-500 py-8 text-center">
                    {hasTranscript
                      ? "No transcript blocks match your filter."
                      : "No local or cached cleaned/raw transcript available for this lecture."}
                  </div>
                ) : (
                  filteredCues.map((cue) => {
                    const origIdx = cues.indexOf(cue);
                    const isActive = origIdx !== -1 && origIdx === activeCueIndex;
                    return (
                      <div
                        key={cue.id}
                        data-cue-idx={origIdx}
                        className={`flex items-start gap-2.5 p-2 rounded-xl text-xs leading-relaxed transition ${
                          isActive
                            ? "bg-cyan-950/45 border border-cyan-500/40 ring-1 ring-cyan-500/20"
                            : "border border-transparent hover:bg-zinc-900/70"
                        }`}
                      >
                        {cue.timestamp ? (
                          <button
                            type="button"
                            disabled={cue.seconds === null}
                            onClick={() => cue.seconds !== null && handleJumpToTimestamp(cue.seconds, true)}
                            title={
                              matchedMedia.audio
                                ? `Play from ${cue.timestamp}`
                                : `Highlight block ${cue.timestamp}`
                            }
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] shrink-0 mt-0.5 transition cursor-pointer ${
                              isActive
                                ? "bg-cyan-500 text-zinc-950 font-bold"
                                : "bg-zinc-800 hover:bg-cyan-900/60 text-cyan-300"
                            }`}
                          >
                            <Clock className="w-2.5 h-2.5" />
                            <span>{cue.timestamp}</span>
                          </button>
                        ) : null}
                        <p className={isActive ? "text-zinc-100" : "text-zinc-300"}>{cue.text}</p>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </section>

        {/* RIGHT PANEL: Insights Feed, Question Hints & Lecture Notes */}
        {!rightCollapsed && (
        <section className="lg:col-span-6 rounded-2xl bg-zinc-950 border border-zinc-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-800 bg-zinc-900/50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setRightMode("feed")}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  rightMode === "feed"
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Insights &amp; Hints ({insightCounts.all})</span>
              </button>
              <button
                type="button"
                onClick={() => setRightMode("notes")}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  rightMode === "notes"
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Lecture Notes</span>
              </button>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
              {rightMode === "feed" && (
                <div className="relative flex-1 sm:w-48">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={insightSearch}
                    onChange={(e) => setInsightSearch(e.target.value)}
                    placeholder="Search insights..."
                    className="w-full pl-8 pr-7 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500"
                  />
                  {insightSearch && (
                    <button
                      type="button"
                      onClick={() => setInsightSearch("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => setRightCollapsed(true)}
                aria-expanded={true}
                title="Shrink insights panel to expand transcript to full width"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-zinc-300 hover:text-white transition cursor-pointer shrink-0"
              >
                <PanelRightClose className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Shrink</span>
              </button>
            </div>
          </div>

          {rightMode === "feed" ? (
            <div className="p-4 space-y-3">
              {/* Filter Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all", label: `All (${insightCounts.all})` },
                    { id: "intuition", label: `Intuition (${insightCounts.intuition})` },
                    { id: "exam_warning", label: `Exam Warnings (${insightCounts.exam_warning})` },
                    { id: "hints", label: `Question Hints (${insightCounts.hints})` }
                  ] as Array<{ id: FeedFilter; label: string }>
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setFeedFilter(pill.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                      feedFilter === pill.id
                        ? "bg-indigo-600/25 border-indigo-500/60 text-indigo-200"
                        : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              {/* Scrollable Feed */}
              <div ref={feedContainerRef} className="max-h-[600px] overflow-y-auto pr-1 space-y-3 relative">
                {filteredFeed.length === 0 ? (
                  <div className="p-8 rounded-xl bg-zinc-900/40 border border-zinc-800 text-center text-xs text-zinc-500">
                    No insights or question hints match the current filter.
                  </div>
                ) : (
                  filteredFeed.map((item) => {
                    const canJump = item.seconds !== null && (hasAudio || hasTranscript);
                    const isSelectedMarker =
                      activeMarkerState.key === (activeLecture?.id || "") &&
                      activeMarkerState.id === item.key;

                    if (item.kind === "insight" && item.insight) {
                      const ins = item.insight;
                      const isWarning = ins.type === "exam_warning";
                      const concept = ins.conceptSlug ? conceptsMap.get(ins.conceptSlug) : undefined;
                      const linkedQ = ins.questionId ? questionsMap.get(ins.questionId) : undefined;

                      return (
                        <article
                          key={item.key}
                          data-feed-key={item.key}
                          className={`p-4 rounded-xl border space-y-2.5 transition ${
                            isSelectedMarker
                              ? "ring-2 ring-blue-400/60 border-blue-400/70 bg-blue-950/25"
                              : isWarning
                              ? "bg-amber-950/20 border-amber-500/35"
                              : "bg-zinc-900/70 border-zinc-800"
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${
                                    isWarning
                                      ? "bg-amber-950/70 border-amber-500/40 text-amber-300"
                                      : "bg-cyan-950/70 border-cyan-500/40 text-cyan-300"
                                  }`}
                                >
                                  {isWarning ? (
                                    <AlertTriangle className="w-2.5 h-2.5" />
                                  ) : (
                                    <Sparkles className="w-2.5 h-2.5" />
                                  )}
                                  <span>{isWarning ? "Exam Warning" : "Spoken Intuition"}</span>
                                </span>
                              </div>
                              <h3 className="text-sm font-bold text-white leading-snug">
                                {ins.title}
                              </h3>
                            </div>

                            {item.timestamp && (
                              <button
                                type="button"
                                disabled={!canJump}
                                onClick={() =>
                                  item.seconds !== null && handleJumpToTimestamp(item.seconds, true)
                                }
                                title={
                                  canJump
                                    ? `Jump & listen at ${item.timestamp}`
                                    : "Audio/transcript unavailable in exported or static mode"
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:bg-zinc-800 disabled:text-zinc-500 text-white text-[11px] font-mono font-bold transition cursor-pointer disabled:cursor-not-allowed shrink-0 shadow-sm"
                              >
                                <Play className="w-3 h-3 fill-current" />
                                <span>{item.timestamp}</span>
                              </button>
                            )}
                          </div>

                          <div className="text-xs text-zinc-200 leading-relaxed">
                            <MathRenderer content={ins.content || ins.text || ""} />
                          </div>

                          {(ins.conceptSlug || ins.questionId) && (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {ins.conceptSlug && (
                                <Link
                                  href={`/concepts?course=${encodeURIComponent(courseId)}&slug=${encodeURIComponent(ins.conceptSlug)}`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 hover:border-indigo-500/50 text-[11px] text-indigo-300 hover:text-indigo-200 transition"
                                >
                                  <BookOpen className="w-3 h-3" />
                                  <span>{concept?.title || ins.conceptSlug}</span>
                                </Link>
                              )}
                              {ins.questionId && (
                                <Link
                                  href={`/questions?course=${encodeURIComponent(courseId)}&id=${encodeURIComponent(ins.questionId)}`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 hover:border-emerald-500/50 text-[11px] text-emerald-300 hover:text-emerald-200 transition"
                                >
                                  <Layers className="w-3 h-3" />
                                  <span>{linkedQ ? `${ins.questionId}: ${linkedQ.title}` : ins.questionId}</span>
                                </Link>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    }

                    if (item.kind === "hint" && item.hint) {
                      const qh = item.hint;
                      const qMeta = questionsMap.get(qh.questionId);
                      return (
                        <article
                          key={item.key}
                          data-feed-key={item.key}
                          className={`p-4 rounded-xl border space-y-2.5 transition ${
                            isSelectedMarker
                              ? "ring-2 ring-emerald-400/60 border-emerald-400/70 bg-emerald-950/30"
                              : "bg-emerald-950/15 border-emerald-500/30"
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1 min-w-0 flex-1">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-emerald-950/70 border border-emerald-500/40 text-emerald-300">
                                <HelpCircle className="w-2.5 h-2.5" />
                                <span>Question Hint</span>
                              </span>
                              <div>
                                <Link
                                  href={`/questions?course=${encodeURIComponent(courseId)}&id=${encodeURIComponent(qh.questionId)}`}
                                  className="text-sm font-bold text-emerald-200 hover:text-white underline decoration-emerald-500/40 underline-offset-2 transition"
                                >
                                  {qh.questionId}
                                  {qMeta ? ` — ${qMeta.title}` : ""}
                                </Link>
                              </div>
                            </div>

                            {item.timestamp && (
                              <button
                                type="button"
                                disabled={!canJump}
                                onClick={() =>
                                  item.seconds !== null && handleJumpToTimestamp(item.seconds, true)
                                }
                                title={
                                  canJump
                                    ? `Jump & listen at ${item.timestamp}`
                                    : "Audio/transcript unavailable in exported or static mode"
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:bg-zinc-800 disabled:text-zinc-500 text-white text-[11px] font-mono font-bold transition cursor-pointer disabled:cursor-not-allowed shrink-0 shadow-sm"
                              >
                                <Play className="w-3 h-3 fill-current" />
                                <span>{item.timestamp}</span>
                              </button>
                            )}
                          </div>

                          <div className="text-xs text-zinc-200 leading-relaxed">
                            <MathRenderer content={qh.hint} />
                          </div>
                        </article>
                      );
                    }

                    return null;
                  })
                )}
              </div>
            </div>
          ) : (
            <div className="p-5 max-h-[655px] overflow-y-auto">
              {activeLecture?.content ? (
                <MathRenderer content={activeLecture.content} />
              ) : (
                <div className="text-xs text-zinc-500 py-8 text-center">
                  No Markdown summary available for this lecture.
                </div>
              )}
            </div>
          )}
        </section>
        )}
      </div>
    </div>
  );
}
