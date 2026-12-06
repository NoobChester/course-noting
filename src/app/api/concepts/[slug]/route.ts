import { NextResponse } from "next/server";
import { getConceptBySlug } from "@/lib/file-service";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const { searchParams } = new URL(req.url);
    const courseId = searchParams.get("course") || "sample1001";
    const concept = await getConceptBySlug(slug, courseId);
    if (!concept) {
      return NextResponse.json({ error: "Concept not found" }, { status: 404 });
    }
    return NextResponse.json(concept);
  } catch (err) {
    console.error("Failed to fetch concept:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
