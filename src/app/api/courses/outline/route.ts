import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { UNSWCourseOutline, CourseMeta } from "@/lib/types";
import { fetchUNSWCourseOutline } from "@/lib/unsw-outline";
import { resolveRuntimeDir } from "@/lib/runtime-paths";

const COURSES_BASE_DIR = resolveRuntimeDir("courses");

// GET: Fetch course outline
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const courseCode = searchParams.get("courseCode") || "math3701";
    const year = searchParams.get("year") || undefined;
    const term = searchParams.get("term") || undefined;
    const refresh = searchParams.get("refresh") === "true";

    const cleanCourse = courseCode.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const courseDir = path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, cleanCourse);
    const localOutlinePath = path.join(/*turbopackIgnore: true*/ courseDir, "course_outline.json");

    // Check local cache if refresh not requested
    if (!refresh) {
      try {
        const raw = await fs.readFile(localOutlinePath, "utf-8");
        const cached: UNSWCourseOutline = JSON.parse(raw);
        if (!year || cached.year === year) {
          return NextResponse.json({
            success: true,
            cached: true,
            outline: cached,
            availableYears: [cached.year],
            availableTerms: [cached.term]
          });
        }
      } catch {}
    }

    // Query official UNSW API
    const result = await fetchUNSWCourseOutline(cleanCourse, year, term);
    if (!result.outline) {
      return NextResponse.json(
        {
          error: result.error || "Course outline not found",
          availableYears: result.availableYears,
          availableTerms: result.availableTerms
        },
        { status: 404 }
      );
    }

    // Persist to local course folder
    await fs.mkdir(courseDir, { recursive: true });
    await fs.writeFile(localOutlinePath, JSON.stringify(result.outline, null, 2), "utf-8");

    // Update course.json weeklySyllabus
    try {
      const configPath = path.join(courseDir, "course.json");
      const configRaw = await fs.readFile(configPath, "utf-8");
      const config: CourseMeta = JSON.parse(configRaw);

      // Extract weekly lecture topics for course.json
      const lectureSchedule = result.outline.schedule.filter((s) => s.type === "Lecture");
      const weeklySyllabus = lectureSchedule.map((s) => ({
        week: s.week,
        weekLabel: s.weekLabel,
        topic: s.topic,
        description: s.description,
        dates: s.dateRange
      }));

      config.weeklySyllabus = weeklySyllabus;
      config.name = result.outline.courseName || config.name;
      config.term = `${result.outline.teachingPeriod || result.outline.term}, ${result.outline.year}`;
      if (result.outline.courseSummary) {
        config.description = result.outline.courseSummary.slice(0, 300);
      }

      await fs.writeFile(configPath, JSON.stringify(config, null, 2), "utf-8");
    } catch (confErr) {
      console.warn("Could not update course.json with weeklySyllabus:", confErr);
    }

    return NextResponse.json({
      success: true,
      outline: result.outline,
      isClosestMatch: result.isClosestMatch,
      closestYear: result.closestYear,
      availableYears: result.availableYears,
      availableTerms: result.availableTerms
    });
  } catch (err: any) {
    console.error("Error in /api/courses/outline GET:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// POST: Save custom outline or update Echo360 section URL
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { courseCode, outline, echo360SectionUrl } = body;

    if (!courseCode) {
      return NextResponse.json({ error: "courseCode is required" }, { status: 400 });
    }

    const cleanCourse = courseCode.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const courseDir = path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, cleanCourse);
    await fs.mkdir(courseDir, { recursive: true });

    // Update course.json if echo360SectionUrl is provided
    const configPath = path.join(courseDir, "course.json");
    let config: CourseMeta = {
      id: cleanCourse.toLowerCase(),
      code: cleanCourse,
      name: cleanCourse
    };

    try {
      const configRaw = await fs.readFile(configPath, "utf-8");
      config = JSON.parse(configRaw);
    } catch {}

    if (echo360SectionUrl !== undefined) {
      config.echo360SectionUrl = echo360SectionUrl;
    }

    if (outline) {
      const localOutlinePath = path.join(courseDir, "course_outline.json");
      await fs.writeFile(localOutlinePath, JSON.stringify(outline, null, 2), "utf-8");

      if (Array.isArray(outline.schedule)) {
        config.weeklySyllabus = outline.schedule.map((s: any) => ({
          week: s.week,
          weekLabel: s.weekLabel,
          topic: s.topic,
          description: s.description,
          dates: s.dateRange
        }));
      }
    }

    await fs.writeFile(configPath, JSON.stringify(config, null, 2), "utf-8");

    return NextResponse.json({
      success: true,
      message: `Updated course configuration for ${cleanCourse}`,
      config
    });
  } catch (err: any) {
    console.error("Error in /api/courses/outline POST:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
