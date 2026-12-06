import { NextResponse } from "next/server";
import { getQuestionById, saveQuestion } from "@/lib/file-service";
import { Question } from "@/lib/types";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(req.url);
    const courseId = searchParams.get("course") || "sample1001";
    const question = await getQuestionById(id, courseId);
    if (!question) {
      return NextResponse.json({ error: "Question not found" }, { status: 404 });
    }
    return NextResponse.json(question);
  } catch (err) {
    console.error("Failed to fetch question:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(req.url);
    const courseId = searchParams.get("course") || "sample1001";
    const body: Partial<Question> = await req.json();

    const existing = await getQuestionById(id, courseId);
    if (!existing) {
      return NextResponse.json({ error: "Question not found" }, { status: 404 });
    }

    // Only persist personal study layer (solution, hints, status, starred, sm2)
    const updated: Question = {
      ...existing,
      status: body.status ?? existing.status,
      starred: body.starred !== undefined ? Boolean(body.starred) : existing.starred,
      sm2: body.sm2 !== undefined ? body.sm2 : existing.sm2,
      content: {
        ...existing.content,
        solution: body.content?.solution ?? existing.content.solution,
        hints: body.content?.hints ?? existing.content.hints
      },
      updatedAt: new Date().toISOString()
    };

    const success = await saveQuestion(updated, courseId);
    if (!success) {
      return NextResponse.json({ error: "Failed to save study progress" }, { status: 500 });
    }

    return NextResponse.json({ success: true, question: updated });
  } catch (err) {
    console.error("Failed to update question:", err);
    return NextResponse.json({ error: "Failed to update" }, { status: 500 });
  }
}
