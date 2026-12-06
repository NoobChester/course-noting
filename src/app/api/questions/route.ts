import { NextResponse } from "next/server";
import { getAllQuestions, getAllQuestionsFull } from "@/lib/file-service";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const courseId = searchParams.get("course") || "sample1001";
    const full = searchParams.get("full") === "true" || searchParams.get("full") === "1";
    const questions = full ? await getAllQuestionsFull(courseId) : await getAllQuestions(courseId);
    return NextResponse.json(questions);
  } catch (err) {
    console.error("Failed to fetch questions:", err);
    return NextResponse.json({ error: "Failed to fetch questions" }, { status: 500 });
  }
}
