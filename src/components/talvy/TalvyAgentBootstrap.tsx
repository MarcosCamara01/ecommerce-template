"use client";

import { useEffect } from "react";

import { useSession } from "@/lib/auth/client";

export function TalvyAgentBootstrap() {
  const { data, isPending } = useSession();
  useEffect(() => {
    if (isPending || navigator.webdriver !== true) return;
    const controller = new AbortController();
    const { signal } = controller;

    async function register() {
      const { registerTalvyAgentSurface, registerTalvyWebMcp } = await import("talvy/client");
      if (signal.aborted) return;
      const surface = await registerTalvyAgentSurface({
        mode: "api-only",
        skipWhenWebMcpSupported: false,
        signal,
      });
      if (surface.state.kind !== "inactive" && !signal.aborted) {
        await registerTalvyWebMcp({ mode: "compact", manifest: surface.state.manifest, signal });
      }
    }

    void register().catch((error: unknown) => {
      if (!signal.aborted) console.error("Talvy registration failed", error);
    });
    return () => controller.abort();
  }, [isPending, data?.session.id, data?.user.role]);

  return null;
}
