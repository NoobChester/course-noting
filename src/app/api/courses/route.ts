import { NextResponse } from "next/server";
import { getAllRegisteredCourses } from "@/lib/file-service";
import fs from "fs/promises";
import path from "path";
import { CourseMeta } from "@/lib/types";
import { resolveRuntimeDir } from "@/lib/runtime-paths";

const COURSES_BASE_DIR = resolveRuntimeDir("courses");

export async function GET() {
  try {
    const courses = await getAllRegisteredCourses();
    return NextResponse.json(courses);
  } catch (err) {
    return NextResponse.json({ error: "Failed to load courses" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body: CourseMeta = await req.json();
    if (!body.code || !body.name) {
      return NextResponse.json({ error: "Code and name are required" }, { status: 400 });
    }

    const courseFolder = body.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const courseId = body.id || courseFolder.toLowerCase();

    const targetDir = path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, courseFolder);
    await fs.mkdir(path.join(targetDir, "questions"), { recursive: true });
    await fs.mkdir(path.join(targetDir, "concepts"), { recursive: true });
    await fs.mkdir(path.join(targetDir, "lectures"), { recursive: true });

    const newCourse: CourseMeta = {
      ...body,
      id: courseId,
      code: courseFolder,
      logoSymbol: body.logoSymbol || "📚",
      term: body.term || "T1, 2027",
      ...(body.year ? { year: body.year } : {}),
      institution: body.institution || "UNSW"
    };

    const configPath = path.join(targetDir, "course.json");
    await fs.writeFile(configPath, JSON.stringify(newCourse, null, 2), "utf-8");

    return NextResponse.json({ success: true, course: newCourse });
  } catch (err) {
    console.error("Error creating course:", err);
    return NextResponse.json({ error: "Failed to create course" }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const body = (await req.json()) as Partial<CourseMeta>;
    const rawIdentifier = body.id || body.code;
    if (!rawIdentifier) {
      return NextResponse.json({ error: "Course id or code is required" }, { status: 400 });
    }

    const cleanId = rawIdentifier.toLowerCase().replace(/[^a-z0-9]/g, "");
    const cleanCode = rawIdentifier.toUpperCase().replace(/[^A-Z0-9]/g, "");

    let matchedDir: string | null = null;
    let existingCourse: CourseMeta | null = null;

    try {
      const entries = await fs.readdir(/*turbopackIgnore: true*/ COURSES_BASE_DIR, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const folderPath = path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, entry.name);
        const cfgPath = path.join(/*turbopackIgnore: true*/ folderPath, "course.json");
        let cfg: CourseMeta | null = null;
        try {
          const raw = await fs.readFile(cfgPath, "utf-8");
          cfg = JSON.parse(raw) as CourseMeta;
        } catch {
          // Fallback to folder name matching
        }

        const entryId = (cfg?.id || entry.name).toLowerCase().replace(/[^a-z0-9]/g, "");
        const entryCode = (cfg?.code || entry.name).toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (entryId === cleanId || entryCode === cleanCode) {
          matchedDir = folderPath;
          existingCourse = cfg || {
            id: entryId,
            code: entryCode,
            name: entryCode,
            logoSymbol: "📚"
          };
          break;
        }
      }
    } catch {
      // courses/ directory unavailable
    }

    if (!matchedDir || !existingCourse) {
      return NextResponse.json(
        { error: `Course folder for ${cleanCode} not found under courses/` },
        { status: 404 }
      );
    }

    const nextName = body.name !== undefined ? body.name.trim() : existingCourse.name;
    if (!nextName) {
      return NextResponse.json({ error: "Course name cannot be empty" }, { status: 400 });
    }

    const updatedCourse: CourseMeta = {
      ...existingCourse,
      name: nextName,
      institution:
        body.institution !== undefined
          ? body.institution.trim() || undefined
          : existingCourse.institution,
      term: body.term !== undefined ? body.term.trim() || undefined : existingCourse.term,
      year: body.year !== undefined ? body.year.trim() || undefined : existingCourse.year,
      logoSymbol:
        body.logoSymbol !== undefined
          ? body.logoSymbol.trim() || "📚"
          : existingCourse.logoSymbol || "📚",
      description:
        body.description !== undefined
          ? body.description.trim() || undefined
          : existingCourse.description,
      echo360SectionUrl:
        body.echo360SectionUrl !== undefined
          ? body.echo360SectionUrl.trim() || undefined
          : existingCourse.echo360SectionUrl
    };

    await fs.writeFile(
      path.join(matchedDir, "course.json"),
      JSON.stringify(updatedCourse, null, 2),
      "utf-8"
    );

    // Sync public/data bundles & catalogs if present
    const publicDataDir = path.join(process.cwd(), "public", "data");
    const basePackPath = path.join(publicDataDir, `${cleanId}_base.json`);
    try {
      const baseRaw = await fs.readFile(basePackPath, "utf-8");
      const baseJson = JSON.parse(baseRaw) as { course?: CourseMeta };
      if (baseJson && typeof baseJson === "object") {
        baseJson.course = updatedCourse;
        await fs.writeFile(basePackPath, JSON.stringify(baseJson, null, 2), "utf-8");
      }
    } catch {}

    for (const catalogFile of ["catalog.json", "catalog.local.json"]) {
      const catPath = path.join(publicDataDir, catalogFile);
      try {
        const raw = await fs.readFile(catPath, "utf-8");
        const list = JSON.parse(raw) as Array<Record<string, unknown>>;
        if (Array.isArray(list)) {
          let changed = false;
          const nextList = list.map((item) => {
            const itemId = String(item.id || "").toLowerCase();
            const itemCode = String(item.code || "").toUpperCase();
            if (itemId === cleanId || itemCode === cleanCode) {
              changed = true;
              return {
                ...item,
                name: updatedCourse.name,
                institution: updatedCourse.institution || "",
                term: updatedCourse.term || "",
                year: updatedCourse.year,
                logoSymbol: updatedCourse.logoSymbol || "📚",
                description: updatedCourse.description || "",
                echo360SectionUrl: updatedCourse.echo360SectionUrl
              };
            }
            return item;
          });
          if (changed) {
            await fs.writeFile(catPath, JSON.stringify(nextList, null, 2), "utf-8");
          }
        }
      } catch {}
    }

    return NextResponse.json({ success: true, course: updatedCourse });
  } catch (err: unknown) {
    console.error("Error updating course metadata:", err);
    const msg = err instanceof Error ? err.message : "Failed to update course metadata";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    let courseId = searchParams.get("course") || searchParams.get("id");
    if (!courseId) {
      try {
        const body = await req.json();
        courseId = body?.courseId || body?.course || body?.id;
      } catch {}
    }

    if (!courseId) {
      return NextResponse.json({ error: "Course ID or code required" }, { status: 400 });
    }

    const cleanCode = courseId.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const cleanId = courseId.toLowerCase().replace(/[^a-z0-9]/g, "");

    // Protect default sample course from accidental deletion
    if (cleanId === "sample1001" || cleanCode === "SAMPLE1001") {
      return NextResponse.json(
        { error: "The default demo course (SAMPLE1001) is protected and cannot be deleted." },
        { status: 403 }
      );
    }

    // 1. Remove course directory from courses/
    let deletedDir = false;
    try {
      const entries = await fs.readdir(/*turbopackIgnore: true*/ COURSES_BASE_DIR, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory() && (entry.name.toUpperCase() === cleanCode || entry.name.toLowerCase() === cleanId)) {
          await fs.rm(path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, entry.name), { recursive: true, force: true });
          deletedDir = true;
        }
      }
    } catch (e) {
      console.warn("Could not inspect courses directory:", e);
    }

    // 2. Remove public JSON bundles
    const publicDataDir = path.join(process.cwd(), "public", "data");
    try {
      await fs.unlink(path.join(publicDataDir, `${cleanId}_base.json`));
    } catch {}
    try {
      await fs.unlink(path.join(publicDataDir, `${cleanId}_lectures.json`));
    } catch {}

    // 3. Update catalog.json and catalog.local.json
    for (const catalogFile of ["catalog.json", "catalog.local.json"]) {
      const catPath = path.join(publicDataDir, catalogFile);
      try {
        const raw = await fs.readFile(catPath, "utf-8");
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          const filtered = list.filter((c: any) => c.id !== cleanId && c.code?.toUpperCase() !== cleanCode);
          await fs.writeFile(catPath, JSON.stringify(filtered, null, 2), "utf-8");
        }
      } catch {}
    }

    // 4. Clean up any Cookie Vault session for this course
    const vaultPath = path.join(process.cwd(), ".echo360_session", "vault.json");
    try {
      const raw = await fs.readFile(vaultPath, "utf-8");
      const vault = JSON.parse(raw);
      if (Array.isArray(vault)) {
        const filteredVault = vault.filter(
          (v: any) => v.courseCode?.toUpperCase() !== cleanCode && v.id?.toLowerCase() !== cleanId
        );
        await fs.writeFile(vaultPath, JSON.stringify(filteredVault, null, 2), "utf-8");
      }
    } catch {}

    return NextResponse.json({
      success: true,
      message: `Course ${cleanCode} has been deleted.`,
      courseId: cleanId,
      deletedDir
    });
  } catch (err: any) {
    console.error("Error deleting course:", err);
    return NextResponse.json({ error: err.message || "Failed to delete course" }, { status: 500 });
  }
}
