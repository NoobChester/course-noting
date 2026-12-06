import React, { Suspense } from "react";
import { CoursesWorkspace } from "@/components/courses/CoursesWorkspace";

export default function CoursesPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 text-sm text-zinc-400">
          Loading course workspaces...
        </div>
      }
    >
      <CoursesWorkspace />
    </Suspense>
  );
}
