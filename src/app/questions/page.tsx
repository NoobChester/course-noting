import React, { Suspense } from "react";
import { QuestionsWorkspace } from "@/components/study/QuestionsWorkspace";

export default function QuestionsPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-12 text-sm text-zinc-500">
          Loading questions...
        </div>
      }
    >
      <QuestionsWorkspace />
    </Suspense>
  );
}
