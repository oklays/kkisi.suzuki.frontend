"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PosSession } from "@/features/pos/types";
import { registerChanged, type RegisterSnapshot } from "@/features/pos/register-watch";

const POLL_MS = 60_000;

/** Re-reads the caller's register on focus, every minute and on demand. Once changed, it stays changed until reload. */
export function useRegisterWatch(rendered: PosSession["register"]): { changed: boolean; check: () => void } {
  const router = useRouter();
  const [changed, setChanged] = useState(false);
  const busy = useRef(false);
  const check = useCallback(() => {
    if (busy.current || document.visibilityState === "hidden") return;
    busy.current = true;
    void (async () => {
      try {
        const response = await fetch("/api/pos/register", { cache: "no-store" });
        // A device that lost its session (login elsewhere) must leave the counter.
        if (response.status === 401) { router.replace("/login"); return; }
        if (!response.ok) return;
        const live = await response.json() as RegisterSnapshot;
        if (registerChanged(rendered, live)) setChanged(true);
      } catch { /* Offline: checkout re-validates the register on the server anyway. */ }
      finally { busy.current = false; }
    })();
  }, [rendered, router]);
  useEffect(() => {
    const timer = window.setInterval(check, POLL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", onVisible); };
  }, [check]);
  return { changed, check };
}
