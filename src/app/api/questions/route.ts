import { NextResponse } from "next/server";
import { getAllQuestions } from "@/lib/file-service";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const courseId = searchParams.get("course") || "sample1001";
    const questions = await getAllQuestions(courseId);
    return NextResponse.json(questions);
  } catch (err) {
    console.error("Failed to fetch questions:", err);
    return NextResponse.json({ error: "Failed to fetch questions" }, { status: 500 });
  }
}
