import { NextResponse } from "next/server";
import { getAllLectures } from "@/lib/file-service";
import {
  CourseLecturePack,
  LectureInsight,
  QuestionHintInsight
} from "@/lib/types";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const rawCourseId = searchParams.get("course") || "sample1001";
    const courseId = rawCourseId.toLowerCase().replace(/[^a-z0-9]/g, "") || "sample1001";

    const lectures = await getAllLectures(courseId);
    const insights: LectureInsight[] = [];
    const questionHints: QuestionHintInsight[] = [];

    for (const lecture of lectures) {
      if (Array.isArray(lecture.insights)) {
        insights.push(...lecture.insights);
      }
      if (Array.isArray(lecture.questionHints)) {
        questionHints.push(...lecture.questionHints);
      }
    }

    const pack: CourseLecturePack = {
      version: "1.0",
      layer: "lectures",
      courseId,
      lectures,
      insights,
      questionHints
    };

    return NextResponse.json(pack);
  } catch (err) {
    console.error("Failed to fetch lectures:", err);
    return NextResponse.json({ error: "Failed to fetch lectures" }, { status: 500 });
  }
}
