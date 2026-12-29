"use client";

import { usePathname } from "next/navigation";
import { Suspense, useEffect } from "react";

import { AUTH_PAGES } from "@/lib/auth/email-flows";
import { useSession } from "@/lib/auth/client";

const HUMAN_FORM_ROUTES = new Set<string>([
  "/mcp-access",
  ...Object.values(AUTH_PAGES),
]);

function isHumanFormPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return (
    HUMAN_FORM_ROUTES.has(pathname) ||
    pathname === "/approvals" ||
    pathname.startsWith("/approvals/")
  );
}

function hasBrowserModelContext(): boolean {
  const docContext = (document as { modelContext?: unknown }).modelContext;
  const navContext = (navigator as { modelContext?: unknown }).modelContext;
  return (
    (typeof docContext === "object" && docContext !== null) ||
    (typeof navContext === "object" && navContext !== null)
  );
}

function TalvyAgentBootstrapInner() {
  const { data, isPending } = useSession();
  const pathname = usePathname();
  const keepFormUi = isHumanFormPath(pathname);

  useEffect(() => {
    if (isPending) return;
    const isWebdriver = navigator.webdriver === true;
    const hasWebMcp = hasBrowserModelContext();
    if (!isWebdriver && !hasWebMcp) return;

    const controller = new AbortController();
    const { signal } = controller;

    async function register() {
      const { registerTalvyAgentSurface, registerTalvyWebMcp } = await import("talvy/client");
      if (signal.aborted) return;

      if (!isWebdriver) {
        await registerTalvyWebMcp({ mode: "compact", signal });
        return;
      }

      if (hasWebMcp) {
        const surface = await registerTalvyAgentSurface({
          mode: "api-only",
          skipWhenWebMcpSupported: false,
          signal,
        });
        if (surface.state.kind !== "inactive" && !signal.aborted) {
          await registerTalvyWebMcp({ mode: "compact", manifest: surface.state.manifest, signal });
        }
        return;
      }

      await registerTalvyAgentSurface({
        mode: keepFormUi ? "api-only" : "surface",
        title: "Store Template",
        signal,
      });
    }

    void register().catch((error: unknown) => {
      if (!signal.aborted) console.error("Talvy registration failed", error);
    });
    return () => controller.abort();
  }, [isPending, keepFormUi, data?.session.id, data?.user.role]);

  return null;
}

export function TalvyAgentBootstrap() {
  return (
    <Suspense fallback={null}>
      <TalvyAgentBootstrapInner />
    </Suspense>
  );
}
