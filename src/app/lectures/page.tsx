import React, { Suspense } from "react";
import { LecturesWorkspace } from "@/components/study/LecturesWorkspace";

export default function LecturesPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-12 text-sm text-zinc-500">
          Loading lecture insights...
        </div>
      }
    >
      <LecturesWorkspace />
    </Suspense>
  );
}
