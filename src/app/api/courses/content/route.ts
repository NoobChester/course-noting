import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import JSZip from "jszip";
import {
  checkCourseMaterialCoverage,
  extractMaterialWithDiagnostics,
  reindexCourseMaterials,
  saveExtractedSidecar
} from "@/lib/material-extractor";
import { resolveRuntimeDir } from "@/lib/runtime-paths";

const COURSES_BASE_DIR = resolveRuntimeDir("courses");

// GET: List all uploaded course content for a course (with optional per-week coverage check)
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const courseId = searchParams.get("course") || "sample1001";
    const cleanCourse = courseId.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const courseDir = path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, cleanCourse);
    const checkWeeksParam = searchParams.get("checkWeeks");

    let manifest: any = { items: [], lastUpdated: new Date().toISOString() };
    const manifestPath = path.join(/*turbopackIgnore: true*/ courseDir, "course_content.json");
    try {
      const raw = await fs.readFile(manifestPath, "utf-8");
      manifest = JSON.parse(raw);
    } catch {}

    let coverage = undefined;
    if (checkWeeksParam !== null) {
      const weeks = checkWeeksParam
        .split(",")
        .map((s) => parseInt(s.trim(), 10))
        .filter((n) => !Number.isNaN(n) && n > 0);
      coverage = await checkCourseMaterialCoverage(courseDir, weeks);
    }

    return NextResponse.json({
      success: true,
      courseId: cleanCourse,
      manifest,
      ...(coverage ? { coverage } : {})
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// PUT: Re-extract existing uploaded PDFs/materials into `_extracted/*.txt` sidecars
export async function PUT(req: NextRequest) {
  try {
    const { courseId = "sample1001", force = false } = await req.json();
    const cleanCourse = String(courseId).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const courseDir = path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, cleanCourse);
    const summary = await reindexCourseMaterials(courseDir, { force: Boolean(force) });
    return NextResponse.json({
      success: true,
      courseId: cleanCourse,
      ...summary
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Failed to re-extract course materials" }, { status: 500 });
  }
}

// POST: Upload a file for a specific category and optional week
export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const courseId = (formData.get("courseId") as string) || "sample1001";
    const category = (formData.get("category") as string) || "other";
    const categoryName = (formData.get("categoryName") as string) || category;
    const weekVal = formData.get("week");
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    const cleanCourse = courseId.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const safeCategory = category.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
    const targetDir = path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, cleanCourse, "raw_files", safeCategory);
    await fs.mkdir(targetDir, { recursive: true });

    // Determine week
    let week: number | "all" = "all";
    if (weekVal && weekVal !== "all") {
      const parsedWeek = parseInt(String(weekVal), 10);
      if (!isNaN(parsedWeek) && parsedWeek >= 1 && parsedWeek <= 12) {
        week = parsedWeek;
      }
    }

    // Try auto-detecting week from filename if week is not explicitly set
    const ext = path.extname(file.name) || ".txt";
    const isZip = ext.toLowerCase() === ".zip" || file.type.includes("zip") || file.name.toLowerCase().endsWith(".zip");
    const buffer = Buffer.from(await file.arrayBuffer());

    // Update course_content.json manifest
    const manifestPath = path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, cleanCourse, "course_content.json");
    let manifest: { items: any[]; lastUpdated: string } = { items: [], lastUpdated: new Date().toISOString() };
    try {
      const raw = await fs.readFile(manifestPath, "utf-8");
      manifest = JSON.parse(raw);
    } catch {}

    if (isZip) {
      const zip = await JSZip.loadAsync(buffer);
      const createdItems: any[] = [];
      const VALID_EXTS = [
        ".pdf", ".tex", ".latex", ".md", ".txt", ".docx", ".vtt", ".srt",
        ".csv", ".json", ".png", ".jpg", ".jpeg", ".html", ".py", ".ipynb"
      ];

      for (const [relPath, zipEntry] of Object.entries(zip.files)) {
        if (zipEntry.dir) continue;
        if (relPath.startsWith("__MACOSX") || path.basename(relPath).startsWith(".")) continue;

        const entryExt = path.extname(zipEntry.name).toLowerCase();
        if (!VALID_EXTS.includes(entryExt)) continue;

        const entryBuffer = await zipEntry.async("nodebuffer");
        const baseName = path.basename(zipEntry.name);
        const safeBaseName = path.basename(zipEntry.name, entryExt).replace(/[^a-zA-Z0-9_-]/g, "_");
        const entryTargetFileName = `${safeBaseName}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}${entryExt}`;
        const entryTargetFilePath = path.join(targetDir, entryTargetFileName);

        await fs.writeFile(entryTargetFilePath, entryBuffer);

        // Detect week from entry relative path or filename if not specified
        let entryWeek: number | "all" = week;
        if (entryWeek === "all") {
          const weekMatch = zipEntry.name.match(/(?:week|wk|w)[\s_-]*(\d+)/i) || zipEntry.name.match(/tut(?:orial)?[\s_-]*0?(\d+)/i);
          if (weekMatch) {
            entryWeek = parseInt(weekMatch[1], 10);
          }
        }

        const itemId = `content-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        const { text: extractedText, diagnostics } = await extractMaterialWithDiagnostics(entryBuffer, entryExt);
        const sidecar = await saveExtractedSidecar(
          path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, cleanCourse),
          itemId,
          extractedText
        );

        const newItem = {
          id: itemId,
          originalName: baseName,
          savedFileName: entryTargetFileName,
          relativePath: path.relative(path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, cleanCourse), entryTargetFilePath).replace(/\\/g, "/"),
          category: safeCategory,
          categoryName,
          week: entryWeek,
          size: entryBuffer.length,
          mimeType: entryExt === ".pdf" ? "application/pdf" : "application/octet-stream",
          uploadedAt: new Date().toISOString(),
          extractedPath: sidecar.extractedPath,
          extractedChars: sidecar.extractedChars,
          extractionQuality: diagnostics.quality,
          repairedControlChars: diagnostics.repairedControlChars,
          ...(diagnostics.warning ? { extractionWarning: diagnostics.warning } : {}),
          textSnippet: extractedText ? extractedText.slice(0, 2500) : ""
        };

        manifest.items.push(newItem);
        createdItems.push(newItem);
      }

      if (createdItems.length > 0) {
        manifest.lastUpdated = new Date().toISOString();
        await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf-8");
      }

      return NextResponse.json({
        success: true,
        isZip: true,
        items: createdItems,
        item: createdItems[0] || null,
        count: createdItems.length,
        totalCount: manifest.items.length
      });
    }

    // Try auto-detecting week from filename if week is not explicitly set
    if (week === "all") {
      const weekMatch = file.name.match(/(?:week|wk|w)[\s_-]*(\d+)/i);
      if (weekMatch) {
        week = parseInt(weekMatch[1], 10);
      }
    }

    const safeBaseName = path.basename(file.name, ext).replace(/[^a-zA-Z0-9_-]/g, "_");
    const targetFileName = `${safeBaseName}_${Date.now()}${ext}`;
    const targetFilePath = path.join(targetDir, targetFileName);

    await fs.writeFile(targetFilePath, buffer);

    const itemId = `content-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const { text: extractedText, diagnostics } = await extractMaterialWithDiagnostics(buffer, ext);
    const sidecar = await saveExtractedSidecar(
      path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, cleanCourse),
      itemId,
      extractedText
    );

    const newItem = {
      id: itemId,
      originalName: file.name,
      savedFileName: targetFileName,
      relativePath: path.relative(path.join(/*turbopackIgnore: true*/ COURSES_BASE_DIR, cleanCourse), targetFilePath).replace(/\\/g, "/"),
      category: safeCategory,
      categoryName,
      week,
      size: file.size,
      mimeType: file.type || "application/octet-stream",
      uploadedAt: new Date().toISOString(),
      extractedPath: sidecar.extractedPath,
      extractedChars: sidecar.extractedChars,
      extractionQuality: diagnostics.quality,
      repairedControlChars: diagnostics.repairedControlChars,
      ...(diagnostics.warning ? { extractionWarning: diagnostics.warning } : {}),
      textSnippet: extractedText ? extractedText.slice(0, 2500) : ""
    };

    manifest.items.push(newItem);
    manifest.lastUpdated = new Date().toISOString();
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf-8");

    return NextResponse.json({
      success: true,
      item: newItem,
      totalCount: manifest.items.length
    });
  } catch (err: any) {
    console.error("Error in /api/courses/content POST:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
