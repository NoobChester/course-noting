"use client";

import { useEffect, useState } from "react";
import { isLocalStudio } from "./pack-loader";

export type RuntimeMode = "checking" | "local" | "static";

export interface RuntimeCapabilities {
  mode: RuntimeMode;
  isStaticExport: boolean;
  isLocalHost: boolean;
  apiReachable: boolean;
}

const STATIC_EXPORT_RESULT: RuntimeCapabilities = {
  mode: "static",
  isStaticExport: true,
  isLocalHost: false,
  apiReachable: false
};

let cachedCapabilities: RuntimeCapabilities | null = null;
let inflightProbe: Promise<RuntimeCapabilities> | null = null;

export function isStaticExportBuild(): boolean {
  return process.env.NEXT_PUBLIC_STATIC_EXPORT === "true";
}

export async function detectStudioCapabilities(): Promise<RuntimeCapabilities> {
  if (isStaticExportBuild()) {
    cachedCapabilities = STATIC_EXPORT_RESULT;
    return STATIC_EXPORT_RESULT;
  }

  if (typeof window === "undefined") {
    return {
      mode: "checking",
      isStaticExport: false,
      isLocalHost: false,
      apiReachable: false
    };
  }

  if (cachedCapabilities) {
    return cachedCapabilities;
  }

  if (!inflightProbe) {
    const localHost = isLocalStudio();
    inflightProbe = (async () => {
      try {
        const res = await fetch("/api/courses", { cache: "no-store" });
        const contentType = (res.headers.get("content-type") || "").toLowerCase();
        if (res.ok && contentType.includes("application/json")) {
          const data: unknown = await res.json();
          if (Array.isArray(data)) {
            const result: RuntimeCapabilities = {
              mode: "local",
              isStaticExport: false,
              isLocalHost: localHost,
              apiReachable: true
            };
            cachedCapabilities = result;
            return result;
          }
        }
      } catch {
        // API unreachable -> hosted/static mode
      }

      const fallback: RuntimeCapabilities = {
        mode: "static",
        isStaticExport: false,
        isLocalHost: localHost,
        apiReachable: false
      };
      cachedCapabilities = fallback;
      return fallback;
    })().finally(() => {
      inflightProbe = null;
    });
  }

  return inflightProbe;
}

export function useRuntimeMode() {
  const [capabilities, setCapabilities] = useState<RuntimeCapabilities>(() => {
    if (isStaticExportBuild()) {
      return STATIC_EXPORT_RESULT;
    }
    if (cachedCapabilities) {
      return cachedCapabilities;
    }
    return {
      mode: "checking",
      isStaticExport: false,
      isLocalHost: false,
      apiReachable: false
    };
  });

  useEffect(() => {
    if (capabilities.mode !== "checking") return;
    let cancelled = false;

    detectStudioCapabilities().then((result) => {
      if (!cancelled) {
        setCapabilities(result);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [capabilities.mode]);

  return {
    ...capabilities,
    isLocal: capabilities.mode === "local",
    isStatic: capabilities.mode === "static",
    isChecking: capabilities.mode === "checking"
  };
}
