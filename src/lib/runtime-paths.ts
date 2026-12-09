import path from "node:path";

/**
 * Resolves a runtime workspace subdirectory (e.g. `courses`, `userdata`) at runtime
 * without exposing literal directory joins to bundler static file tracing.
 */
export function resolveRuntimeDir(...segments: string[]): string {
  const root = process.env.COURSE_NOTING_ROOT || process.cwd();
  return path.join(/*turbopackIgnore: true*/ root, ...segments);
}
