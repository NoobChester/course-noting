import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { resolveRuntimeDir } from "@/lib/runtime-paths";

const COURSES_DIR = resolveRuntimeDir("courses");

function createSafeWebStream(fileStream: fs.ReadStream, signal?: AbortSignal): ReadableStream<Uint8Array> {
  let closed = false;

  const destroyStream = () => {
    if (closed) return;
    closed = true;
    fileStream.removeAllListeners();
    if (!fileStream.destroyed) {
      fileStream.destroy();
    }
  };

  if (signal) {
    if (signal.aborted) {
      destroyStream();
    } else {
      signal.addEventListener("abort", destroyStream, { once: true });
    }
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (closed) {
        try {
          controller.close();
        } catch {}
        return;
      }

      fileStream.on("data", (chunk: Buffer | string) => {
        if (closed) {
          destroyStream();
          return;
        }
        try {
          const bytes = typeof chunk === "string" ? Buffer.from(chunk) : new Uint8Array(chunk);
          controller.enqueue(bytes);
          if (controller.desiredSize !== null && controller.desiredSize <= 0) {
            fileStream.pause();
          }
        } catch {
          destroyStream();
        }
      });

      fileStream.on("end", () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {}
      });

      fileStream.on("error", (err) => {
        if (closed) return;
        closed = true;
        try {
          controller.error(err);
        } catch {}
      });
    },
    pull() {
      if (!closed && fileStream.isPaused()) {
        fileStream.resume();
      }
    },
    cancel() {
      destroyStream();
    }
  });
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const courseId = searchParams.get("course") || "math3701";
  const filename = searchParams.get("file");

  if (!filename) {
    return NextResponse.json({ error: "Missing 'file' parameter" }, { status: 400 });
  }

  // Sanitize path traversal
  const safeFilename = path.basename(filename);
  const cleanCourseId = courseId.toUpperCase().replace(/[^A-Z0-9]/g, "") || "SAMPLE1001";

  // Search inside courses/<COURSE>/raw_files/audio/ or fallback courses/<COURSE>/audio/
  let audioPath = path.join(/*turbopackIgnore: true*/ COURSES_DIR, cleanCourseId, "raw_files", "audio", safeFilename);
  if (!fs.existsSync(audioPath)) {
    const altAudioPath = path.join(/*turbopackIgnore: true*/ COURSES_DIR, cleanCourseId, "audio", safeFilename);
    if (fs.existsSync(altAudioPath)) {
      audioPath = altAudioPath;
    }
  }

  if (!fs.existsSync(audioPath)) {
    return NextResponse.json(
      {
        error: `Audio file '${safeFilename}' not found. Please place it in courses/${cleanCourseId}/raw_files/audio/ or courses/${cleanCourseId}/audio/`
      },
      { status: 404 }
    );
  }

  const stat = fs.statSync(audioPath);
  const fileSize = stat.size;
  const range = req.headers.get("range");

  // Determine mime type
  const ext = path.extname(safeFilename).toLowerCase();
  const mimeType =
    ext === ".mp3"
      ? "audio/mpeg"
      : ext === ".m4a"
      ? "audio/mp4"
      : ext === ".wav"
      ? "audio/wav"
      : ext === ".ogg"
      ? "audio/ogg"
      : "audio/aac";

  if (range) {
    const parts = range.replace(/bytes=/i, "").split("-");
    const rawStart = parts[0]?.trim();
    const rawEnd = parts[1]?.trim();

    let start = rawStart ? parseInt(rawStart, 10) : 0;
    let end = rawEnd ? parseInt(rawEnd, 10) : fileSize - 1;

    // Handle suffix byte range (e.g. bytes=-500)
    if (!rawStart && rawEnd && !Number.isNaN(end)) {
      start = Math.max(0, fileSize - end);
      end = fileSize - 1;
    }

    end = Math.min(end, fileSize - 1);

    if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= fileSize || end < start) {
      return new NextResponse(null, {
        status: 416,
        headers: {
          "Content-Range": `bytes */${fileSize}`
        }
      });
    }

    const chunkSize = end - start + 1;
    const fileStream = fs.createReadStream(audioPath, { start, end });
    const stream = createSafeWebStream(fileStream, req.signal);

    return new NextResponse(stream, {
      status: 206,
      headers: {
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": String(chunkSize),
        "Content-Type": mimeType
      }
    });
  }

  const fileStream = fs.createReadStream(audioPath);
  const stream = createSafeWebStream(fileStream, req.signal);

  return new NextResponse(stream, {
    status: 200,
    headers: {
      "Content-Length": String(fileSize),
      "Content-Type": mimeType,
      "Accept-Ranges": "bytes"
    }
  });
}
