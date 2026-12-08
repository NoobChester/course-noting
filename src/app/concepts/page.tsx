import React, { Suspense } from "react";
import { ConceptsWorkspace } from "@/components/study/ConceptsWorkspace";

export default function ConceptsPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-12 text-sm text-zinc-500">
          Loading concepts...
        </div>
      }
    >
      <ConceptsWorkspace />
    </Suspense>
  );
}
