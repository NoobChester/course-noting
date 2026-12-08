"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Download,
  ChevronDown,
  GraduationCap,
  Plus,
  Menu,
  X,
  HardDrive,
  Globe,
  BookOpen,
  Layers,
  Database,
  Headphones
} from "lucide-react";
import { CourseMeta } from "@/lib/types";
import { getCourseCatalog, setActiveCourseId } from "@/lib/pack-loader";
import { useRuntimeMode } from "@/lib/runtime-mode";
import {
  normalizeSaveLoadTab,
  SaveLoadModal,
  SaveLoadTab,
  SaveLoadTabInput
} from "./SaveLoadModal";

const DEFAULT_COURSE: CourseMeta = {
  id: "sample1001",
  code: "SAMPLE1001",
  name: "Linear Algebra & Multivariable Calculus",
  logoSymbol: "λ"
};

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isLocal, isStatic, isChecking } = useRuntimeMode();
  const [courses, setCourses] = useState<CourseMeta[]>([]);
  const [activeCourse, setActiveCourse] = useState<CourseMeta>(DEFAULT_COURSE);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [saveLoadOpen, setSaveLoadOpen] = useState(false);
  const [saveLoadTab, setSaveLoadTab] = useState<SaveLoadTab>("import_export");

  const loadCourses = useCallback(async (preferredCourseId?: string) => {
    if (isChecking) return;

    const queryCourse = searchParams.get("course");
    const savedCourseId =
      preferredCourseId ||
      queryCourse ||
      (typeof window !== "undefined" ? localStorage.getItem("math_active_course") : null) ||
      "sample1001";

    let list: CourseMeta[] = [];
    if (isLocal) {
      try {
        const res = await fetch("/api/courses", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as CourseMeta[];
          if (Array.isArray(data) && data.length > 0) {
            list = data;
          }
        }
      } catch {
        // Fallback to static catalog
      }
    }

    if (list.length === 0) {
      try {
        const catalog = await getCourseCatalog();
        list = catalog.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
          institution: c.institution,
          term: c.term,
          year: c.year,
          logoSymbol: c.logoSymbol || "📚",
          description: c.description,
          echo360SectionUrl: c.echo360SectionUrl
        }));
      } catch {
        list = [DEFAULT_COURSE];
      }
    }

    setCourses(list);
    const matched =
      list.find((c) => c.id.toLowerCase() === savedCourseId.toLowerCase()) ||
      list.find((c) => c.code.toLowerCase() === savedCourseId.toLowerCase()) ||
      list[0];
    if (matched) {
      setActiveCourse(matched);
      setActiveCourseId(matched.id);
    }
  }, [isChecking, isLocal, searchParams]);

  useEffect(() => {
    if (isChecking) return;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) {
        void loadCourses();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isChecking, loadCourses, pathname]);

  useEffect(() => {
    const handleCourseEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ courseId?: string }>).detail;
      void loadCourses(detail?.courseId);
    };
    const handleUserdataEvent = () => {
      void loadCourses();
    };
    const handleOpenSaveLoad = (e: Event) => {
      const tab = normalizeSaveLoadTab(
        (e as CustomEvent<{ tab?: SaveLoadTabInput }>).detail?.tab
      );
      setSaveLoadTab(tab);
      setSaveLoadOpen(true);
      setMobileMenuOpen(false);
    };
    window.addEventListener("cn_active_course_change", handleCourseEvent);
    window.addEventListener("cn_userdata_changed", handleUserdataEvent);
    window.addEventListener("cn_open_save_load", handleOpenSaveLoad);
    return () => {
      window.removeEventListener("cn_active_course_change", handleCourseEvent);
      window.removeEventListener("cn_userdata_changed", handleUserdataEvent);
      window.removeEventListener("cn_open_save_load", handleOpenSaveLoad);
    };
  }, [loadCourses]);

  const switchCourse = (c: CourseMeta) => {
    setActiveCourseId(c.id);
    setActiveCourse(c);
    setIsDropdownOpen(false);
    setMobileMenuOpen(false);
    window.dispatchEvent(new CustomEvent("cn_active_course_change", { detail: { courseId: c.id } }));
    const encoded = encodeURIComponent(c.id);
    if (
      pathname.startsWith("/ingestion") ||
      pathname.startsWith("/concepts") ||
      pathname.startsWith("/questions") ||
      pathname.startsWith("/lectures")
    ) {
      router.replace(`${pathname}?course=${encoded}`);
    } else {
      router.push(`/concepts?course=${encoded}`);
    }
  };

  const courseQuery = activeCourse.id ? `?course=${encodeURIComponent(activeCourse.id)}` : "";
  const navLinks = [
    { href: "/", matchPath: "/", label: "Courses", icon: GraduationCap },
    { href: `/ingestion${courseQuery}`, matchPath: "/ingestion", label: "Ingestion", icon: Download },
    { href: `/lectures${courseQuery}`, matchPath: "/lectures", label: "Lectures", icon: Headphones },
    { href: `/concepts${courseQuery}`, matchPath: "/concepts", label: "Concepts", icon: BookOpen },
    { href: `/questions${courseQuery}`, matchPath: "/questions", label: "Questions", icon: Layers }
  ];

  return (
    <>
      <header className="sticky top-0 z-40 w-full border-b border-zinc-800 bg-zinc-950/85 backdrop-blur-md">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          {/* Course Switcher Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsDropdownOpen(!isDropdownOpen)}
              className="flex items-center gap-2.5 p-1 rounded-xl hover:bg-zinc-900 transition text-left cursor-pointer group"
            >
              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-indigo-600 to-cyan-500 text-white flex items-center justify-center font-bold font-mono text-xs shadow-md group-hover:scale-105 transition">
                {activeCourse.logoSymbol || "📚"}
              </div>
              <div>
                <div className="text-sm font-black tracking-tight text-zinc-100 flex items-center gap-1.5">
                  <span>{activeCourse.code}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-500 group-hover:text-zinc-200 transition" />
                </div>
                <div className="text-[10px] text-zinc-400 font-medium line-clamp-1 max-w-[160px] sm:max-w-xs">
                  {activeCourse.name}
                </div>
              </div>
            </button>

            {isDropdownOpen && (
              <div className="absolute left-0 mt-2 w-72 rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl p-2 z-50 animate-in fade-in duration-150">
                <div className="px-3 py-1.5 text-[10px] uppercase font-bold text-zinc-500 tracking-wider">
                  Switch Course
                </div>
                <div className="space-y-1 max-h-72 overflow-y-auto">
                  {courses.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => switchCourse(c)}
                      className={`w-full text-left p-2.5 rounded-xl flex items-center gap-2.5 text-xs transition cursor-pointer ${
                        c.id.toLowerCase() === activeCourse.id.toLowerCase()
                          ? "bg-indigo-600 text-white font-bold"
                          : "text-zinc-300 hover:bg-zinc-800"
                      }`}
                    >
                      <span className="font-mono">{c.logoSymbol || "📚"}</span>
                      <div className="min-w-0">
                        <div className="font-bold">{c.code}</div>
                        <div className="text-[10px] opacity-80 truncate">{c.name}</div>
                      </div>
                    </button>
                  ))}
                </div>

                <div className="pt-2 mt-2 border-t border-zinc-800">
                  <Link
                    href="/"
                    onClick={() => setIsDropdownOpen(false)}
                    className="w-full p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Manage / Add Courses</span>
                  </Link>
                </div>
              </div>
            )}
          </div>

          {/* Desktop Navigation & Mode Pill */}
          <div className="hidden sm:flex items-center gap-3">
            <span
              title={
                isLocal
                  ? "Connected to local Node API (Echo360, ffmpeg, and courses/ folder enabled)"
                  : isStatic
                  ? "Static GitHub Pages mode (server ingestion locked; use Local Studio for Echo360 & file writes)"
                  : "Checking server capabilities..."
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
                isLocal
                  ? "bg-emerald-950/50 border-emerald-500/35 text-emerald-300"
                  : isStatic
                  ? "bg-amber-950/50 border-amber-500/35 text-amber-300"
                  : "bg-zinc-900 border-zinc-800 text-zinc-400"
              }`}
            >
              {isLocal ? (
                <HardDrive className="w-3 h-3 text-emerald-400" />
              ) : (
                <Globe className="w-3 h-3 text-amber-400" />
              )}
              <span>
                {isLocal ? "Local Studio" : isStatic ? "GitHub Pages • Static" : "Detecting..."}
              </span>
            </span>

            <nav className="flex items-center gap-1.5">
              {navLinks.map((item) => {
                const Icon = item.icon;
                const isActive =
                  item.matchPath === "/"
                    ? pathname === "/" || pathname.startsWith("/courses")
                    : pathname.startsWith(item.matchPath);
                return (
                  <Link
                    key={item.matchPath}
                    href={item.href}
                    className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                      isActive
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  setSaveLoadTab("import_export");
                  setSaveLoadOpen(true);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-zinc-300 hover:text-white bg-zinc-900/80 hover:bg-zinc-800 border border-zinc-800 transition cursor-pointer ml-1"
                title="Save, Load, Selective Share & Course Packs (.cnpack)"
              >
                <Database className="w-3.5 h-3.5 text-indigo-400" />
                <span>Save / Load</span>
              </button>
            </nav>
          </div>

          {/* Mobile Hamburger Button */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="sm:hidden p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
            aria-label="Toggle mobile menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5 text-indigo-400" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 sm:hidden animate-in fade-in duration-200">
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
          />
          <div className="fixed inset-y-0 right-0 w-72 max-w-[85vw] bg-zinc-950 border-l border-zinc-800 shadow-2xl flex flex-col p-5 space-y-5 z-10">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
              <div className="space-y-1">
                <div className="text-sm font-black text-white">{activeCourse.code}</div>
                <div
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
                    isLocal
                      ? "bg-emerald-950/50 border-emerald-500/35 text-emerald-300"
                      : isStatic
                      ? "bg-amber-950/50 border-amber-500/35 text-amber-300"
                      : "bg-zinc-900 border-zinc-800 text-zinc-400"
                  }`}
                >
                  {isLocal ? <HardDrive className="w-2.5 h-2.5" /> : <Globe className="w-2.5 h-2.5" />}
                  <span>{isLocal ? "Local Studio" : isStatic ? "GitHub Pages • Static" : "Detecting..."}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-1">
              {navLinks.map((item) => {
                const Icon = item.icon;
                const isActive =
                  item.matchPath === "/"
                    ? pathname === "/" || pathname.startsWith("/courses")
                    : pathname.startsWith(item.matchPath);
                return (
                  <Link
                    key={item.matchPath}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition ${
                      isActive ? "bg-indigo-600 text-white" : "text-zinc-300 hover:text-white hover:bg-zinc-900"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setSaveLoadTab("import_export");
                  setSaveLoadOpen(true);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-200 hover:text-white bg-zinc-900/70 hover:bg-zinc-800 border border-zinc-800 transition cursor-pointer mt-2"
              >
                <Database className="w-4 h-4 text-indigo-400" />
                <span>Save / Load &amp; Share</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {saveLoadOpen && (
        <SaveLoadModal
          key={`${activeCourse.id}:${saveLoadTab}`}
          onClose={() => setSaveLoadOpen(false)}
          activeCourseId={activeCourse.id}
          initialTab={saveLoadTab}
        />
      )}
    </>
  );
}
