"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX
} from "lucide-react";
import { formatSecondsToTimestamp } from "@/lib/lecture-media";

export interface TimelineMarker {
  id: string;
  title: string;
  timestamp: string;
  seconds: number;
  kind: "intuition" | "exam_warning" | "hint";
  conceptSlug?: string;
}

export interface AudioSeekCommand {
  seconds: number;
  autoPlay: boolean;
  nonce: number;
}

interface LectureAudioBarProps {
  audioUrl: string | null;
  hasAudio: boolean;
  disabled: boolean;
  currentTime: number;
  audioDuration: number;
  fallbackDuration: number;
  markers: TimelineMarker[];
  activeMarkerId: string | null;
  seekCommand: AudioSeekCommand | null;
  onTimeUpdate: (seconds: number) => void;
  onDurationChange: (seconds: number) => void;
  onMarkerClick: (marker: TimelineMarker) => void;
}

export function LectureAudioBar({
  audioUrl,
  hasAudio,
  disabled,
  currentTime,
  audioDuration,
  fallbackDuration,
  markers,
  activeMarkerId,
  seekCommand,
  onTimeUpdate,
  onDurationChange,
  onMarkerClick
}: LectureAudioBarProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hoveredMarkerId, setHoveredMarkerId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [muted, setMuted] = useState(false);
  const [pendingSeek, setPendingSeek] = useState<{ seconds: number; autoPlay: boolean } | null>(null);
  const lastHandledNonceRef = useRef<number>(0);

  const effectiveDuration =
    audioDuration > 0 && Number.isFinite(audioDuration)
      ? audioDuration
      : Math.max(fallbackDuration, 1);

  const clampedTime = Math.min(Math.max(0, currentTime), effectiveDuration);
  const progressPct = Math.min(100, Math.max(0, (clampedTime / effectiveDuration) * 100));

  const insightCount = markers.filter((m) => m.kind !== "hint").length;
  const hintCount = markers.filter((m) => m.kind === "hint").length;

  useEffect(() => {
    if (!seekCommand || seekCommand.nonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = seekCommand.nonce;

    const audio = audioRef.current;
    if (!audio || !hasAudio || !audioUrl) return;

    const targetSec = Math.max(0, Math.floor(seekCommand.seconds));
    if (audio.readyState >= 1) {
      audio.currentTime = targetSec;
      onTimeUpdate(targetSec);
      Promise.resolve().then(() => setPendingSeek(null));
      if (seekCommand.autoPlay) {
        audio.play().catch(() => {});
      }
    } else {
      onTimeUpdate(targetSec);
      Promise.resolve().then(() =>
        setPendingSeek({ seconds: targetSec, autoPlay: seekCommand.autoPlay })
      );
      if (seekCommand.autoPlay) {
        audio.play().catch(() => {});
      }
    }
  }, [seekCommand, hasAudio, audioUrl, onTimeUpdate]);

  const applyLocalSeek = (seconds: number, autoPlay: boolean) => {
    const audio = audioRef.current;
    if (!audio || disabled || !hasAudio) return;
    const targetSec = Math.max(0, Math.min(effectiveDuration, seconds));
    if (audio.readyState >= 1) {
      audio.currentTime = targetSec;
      onTimeUpdate(targetSec);
      setPendingSeek(null);
      if (autoPlay) {
        audio.play().catch(() => {});
      }
    } else {
      onTimeUpdate(targetSec);
      setPendingSeek({ seconds: targetSec, autoPlay });
      if (autoPlay) {
        audio.play().catch(() => {});
      }
    }
  };

  const seekFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled || !hasAudio) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    applyLocalSeek(ratio * effectiveDuration, false);
  };

  const handleTogglePlay = () => {
    const audio = audioRef.current;
    if (!audio || disabled || !hasAudio) return;
    if (audio.paused) {
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  };

  const handleCyclePlaybackRate = () => {
    const speeds = [1, 1.25, 1.5, 2];
    const nextRate = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length];
    setPlaybackRate(nextRate);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextRate;
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (audioRef.current) {
      audioRef.current.muted = nextMuted;
    }
  };

  return (
    <div className="space-y-2.5">
      {hasAudio && audioUrl && (
        <audio
          ref={audioRef}
          key={audioUrl}
          preload="metadata"
          src={audioUrl}
          muted={muted}
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0) {
              onDurationChange(dur);
            }
            e.currentTarget.playbackRate = playbackRate;
            e.currentTarget.muted = muted;
            if (pendingSeek) {
              const { seconds, autoPlay } = pendingSeek;
              setPendingSeek(null);
              e.currentTarget.currentTime = seconds;
              onTimeUpdate(seconds);
              if (autoPlay) {
                e.currentTarget.play().catch(() => {});
              }
            }
          }}
          onDurationChange={(e) => {
            const dur = e.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0) {
              onDurationChange(dur);
            }
          }}
          onTimeUpdate={(e) => {
            onTimeUpdate(e.currentTarget.currentTime);
          }}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
          className="hidden"
        />
      )}

      {/* Controls & Time Readout Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={disabled || !hasAudio}
            onClick={handleTogglePlay}
            aria-label={isPlaying ? "Pause lecture audio" : "Play lecture audio"}
            className="w-8 h-8 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:bg-zinc-800 disabled:text-zinc-500 text-white flex items-center justify-center transition cursor-pointer disabled:cursor-not-allowed shadow-sm"
          >
            {isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            disabled={disabled || !hasAudio}
            onClick={() => applyLocalSeek(Math.max(0, clampedTime - 15), false)}
            title="Back 15 seconds"
            className="px-2 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-mono text-zinc-300 disabled:opacity-45 flex items-center gap-1 transition cursor-pointer disabled:cursor-not-allowed"
          >
            <RotateCcw className="w-3 h-3" />
            <span>15s</span>
          </button>

          <button
            type="button"
            disabled={disabled || !hasAudio}
            onClick={() => applyLocalSeek(Math.min(effectiveDuration, clampedTime + 15), false)}
            title="Forward 15 seconds"
            className="px-2 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-mono text-zinc-300 disabled:opacity-45 flex items-center gap-1 transition cursor-pointer disabled:cursor-not-allowed"
          >
            <span>15s</span>
            <RotateCw className="w-3 h-3" />
          </button>

          <div className="ml-1.5 text-xs font-mono text-zinc-300 tabular-nums">
            <span className="text-white font-semibold">{formatSecondsToTimestamp(clampedTime)}</span>
            <span className="text-zinc-600 mx-1">/</span>
            <span className="text-zinc-400">
              {audioDuration > 0 ? formatSecondsToTimestamp(audioDuration) : "--:--"}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={disabled || !hasAudio}
            onClick={handleCyclePlaybackRate}
            title="Cycle playback speed"
            className="px-2 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-mono font-semibold text-zinc-300 disabled:opacity-45 transition cursor-pointer disabled:cursor-not-allowed"
          >
            {playbackRate}x
          </button>

          <button
            type="button"
            disabled={disabled || !hasAudio}
            onClick={handleToggleMute}
            aria-label={muted ? "Unmute audio" : "Mute audio"}
            className="p-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 disabled:opacity-45 transition cursor-pointer disabled:cursor-not-allowed"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5 text-zinc-500" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Scrub Track with Blue Insight Strips & Green Question-Hint Strips */}
      <div className="pt-2 pb-1">
        <div
          ref={trackRef}
          role="slider"
          aria-label="Lecture audio timeline"
          aria-valuemin={0}
          aria-valuemax={Math.round(effectiveDuration)}
          aria-valuenow={Math.round(clampedTime)}
          tabIndex={disabled || !hasAudio ? -1 : 0}
          onPointerDown={(e) => {
            if (disabled || !hasAudio) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            seekFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!dragging || disabled || !hasAudio) return;
            seekFromClientX(e.clientX);
          }}
          onPointerUp={() => {
            if (dragging) setDragging(false);
          }}
          onPointerCancel={() => {
            if (dragging) setDragging(false);
          }}
          onKeyDown={(e) => {
            if (disabled || !hasAudio) return;
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              applyLocalSeek(Math.max(0, clampedTime - 10), false);
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              applyLocalSeek(Math.min(effectiveDuration, clampedTime + 10), false);
            }
          }}
          className={`relative h-5 flex items-center select-none ${
            disabled || !hasAudio ? "cursor-not-allowed" : "cursor-pointer"
          }`}
        >
          {/* Base Track */}
          <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden border border-zinc-700/70">
            <div
              className="h-full bg-gradient-to-r from-cyan-600 to-cyan-400 transition-[width] duration-75"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Insight (Blue) & Question Hint (Green) Vertical Strips */}
          {markers.map((marker) => {
            const rawPct = (marker.seconds / effectiveDuration) * 100;
            const pct = Math.min(99.4, Math.max(0.6, rawPct));
            const isHint = marker.kind === "hint";
            const isNearPlayhead = hasAudio && Math.abs(clampedTime - marker.seconds) <= 20;
            const isActive =
              activeMarkerId === marker.id || hoveredMarkerId === marker.id || isNearPlayhead;

            const stripStyle = isHint
              ? isActive
                ? "bg-emerald-300 ring-2 ring-emerald-400/50 scale-y-125 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
                : "bg-emerald-400/95 hover:bg-emerald-300 shadow-[0_0_6px_rgba(52,211,153,0.55)]"
              : isActive
              ? "bg-sky-300 ring-2 ring-blue-400/60 scale-y-125 shadow-[0_0_8px_rgba(96,165,250,0.9)]"
              : "bg-blue-400/95 hover:bg-sky-300 shadow-[0_0_6px_rgba(96,165,250,0.6)]";

            const tooltipAlign =
              pct < 18
                ? "left-0"
                : pct > 82
                ? "right-0"
                : "left-1/2 -translate-x-1/2";

            return (
              <div
                key={marker.id}
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-10"
                style={{ left: `${pct}%` }}
              >
                <button
                  type="button"
                  disabled={disabled}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    applyLocalSeek(marker.seconds, true);
                    onMarkerClick(marker);
                  }}
                  onMouseEnter={() => setHoveredMarkerId(marker.id)}
                  onMouseLeave={() => setHoveredMarkerId((prev) => (prev === marker.id ? null : prev))}
                  onFocus={() => setHoveredMarkerId(marker.id)}
                  onBlur={() => setHoveredMarkerId((prev) => (prev === marker.id ? null : prev))}
                  aria-label={`${isHint ? "Question Hint" : "Insight"} at ${marker.timestamp}: ${marker.title}`}
                  className="px-1 py-1.5 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed focus:outline-none"
                >
                  <span className={`block w-[3px] h-4 rounded-full transition ${stripStyle}`} />
                </button>

                {hoveredMarkerId === marker.id && !disabled && (
                  <div
                    className={`pointer-events-none absolute bottom-full mb-1.5 ${tooltipAlign} w-max max-w-[240px] px-2.5 py-1.5 rounded-lg bg-zinc-950/95 border ${
                      isHint ? "border-emerald-500/50" : "border-blue-500/50"
                    } shadow-xl z-30 text-[11px] leading-snug`}
                  >
                    <div className="flex items-center gap-1.5 font-mono text-[10px] mb-0.5">
                      <span
                        className={`w-1.5 h-2.5 rounded-xs inline-block ${
                          isHint ? "bg-emerald-400" : "bg-blue-400"
                        }`}
                      />
                      <span className={isHint ? "text-emerald-300 font-bold" : "text-blue-300 font-bold"}>
                        {isHint ? "Question Hint" : "Insight"}
                      </span>
                      <span className="text-zinc-400">{marker.timestamp}</span>
                    </div>
                    <div className="text-zinc-100 font-medium line-clamp-2">{marker.title}</div>
                  </div>
                )}
              </div>
            );
          })}

          {/* Playhead Thumb */}
          {hasAudio && !disabled && (
            <div
              className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-cyan-400 shadow z-20 transition-[left] duration-75"
              style={{ left: `${progressPct}%` }}
            />
          )}
        </div>
      </div>

      {/* Inline Color Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400 pt-0.5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-1.5 h-3 rounded-xs bg-blue-400 shadow-[0_0_5px_rgba(96,165,250,0.65)]" />
            <span className="text-zinc-300">
              Blue: Insights <span className="text-zinc-500 font-mono">({insightCount})</span>
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-1.5 h-3 rounded-xs bg-emerald-400 shadow-[0_0_5px_rgba(52,211,153,0.6)]" />
            <span className="text-zinc-300">
              Green: Question Hints <span className="text-zinc-500 font-mono">({hintCount})</span>
            </span>
          </span>
        </div>
        <span className="text-[10px] text-zinc-500">
          {hasAudio && !disabled ? "Click any strip to jump & listen" : "Timeline markers disabled"}
        </span>
      </div>
    </div>
  );
}
