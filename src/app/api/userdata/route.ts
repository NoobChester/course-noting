import { NextResponse } from "next/server";
import {
  exportBackupData,
  exportBackupString,
  getUserCourseState,
  importBackupPayload,
  parseBackupString,
  resetAllUserData
} from "@/lib/user-service";
import { computeBackupStats, formatBackupString } from "@/lib/backup-format";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const courseId = searchParams.get("course");
    const activeCourse = searchParams.get("activeCourse") || undefined;

    if (courseId) {
      const state = await getUserCourseState(courseId);
      return NextResponse.json({ success: true, courseId, state });
    }

    const payload = await exportBackupData(activeCourse);
    const saveString = formatBackupString(payload) || (await exportBackupString(activeCourse));
    const stats = computeBackupStats(payload);

    return NextResponse.json({
      success: true,
      exportedAt: payload.exportedAt,
      stats,
      saveString,
      payload
    });
  } catch (err: unknown) {
    console.error("Error in GET /api/userdata:", err);
    const msg = err instanceof Error ? err.message : "Failed to export user data";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const action = body.action || "load";

    if (action === "reset") {
      const courseId = typeof body.courseId === "string" ? body.courseId : undefined;
      const success = await resetAllUserData(courseId);
      return NextResponse.json({
        success,
        message: courseId
          ? `Reset progress for ${courseId.toUpperCase()} to clean slate.`
          : "All user progress reset to clean slate."
      });
    }

    if (action === "load") {
      const mode = body.mode === "replace" ? "replace" : "merge";
      let payloadToImport;

      if (body.saveString && typeof body.saveString === "string") {
        payloadToImport = parseBackupString(body.saveString);
      } else if (body.payload && typeof body.payload === "object") {
        payloadToImport = parseBackupString(JSON.stringify(body.payload));
      } else {
        return NextResponse.json(
          { error: "Missing required 'saveString' or 'payload' field." },
          { status: 400 }
        );
      }

      const result = await importBackupPayload(payloadToImport, mode);
      return NextResponse.json({
        success: true,
        message: `Successfully restored ${result.restoredQuestions} questions across ${result.restoredCourses} course(s).`,
        ...result
      });
    }

    return NextResponse.json({ error: `Unknown action '${action}'` }, { status: 400 });
  } catch (err: unknown) {
    console.error("Error in POST /api/userdata:", err);
    const msg = err instanceof Error ? err.message : "Failed to process user data request";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
