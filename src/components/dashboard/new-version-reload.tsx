// After a deploy, a tab left open keeps running the build it loaded, so it
// misses every change, Time on the app included (2 Dec 2026: Rashmi's tab
// recorded nothing). Every few minutes, and when the tab comes back into
// view, this asks the server which build it runs; once it differs, the next
// page change is a full page load instead of an in-app switch, so nobody
// loses what they are typing mid-page. Nothing is shown.
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { APP_BUILD, getServerBuild } from "@/lib/app-build";

const CHECK_MS = 5 * 60 * 1000;

export function NewVersionReload() {
  const router = useRouter();
  useEffect(() => {
    if (!APP_BUILD) return;
    let outdated = false;
    let checking = false;
    const check = async () => {
      if (outdated || checking) return;
      checking = true;
      try {
        const { build } = await getServerBuild();
        if (build && build !== APP_BUILD) outdated = true;
      } catch {
        // Offline or signed out: try again at the next check.
      } finally {
        checking = false;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    const timer = window.setInterval(() => void check(), CHECK_MS);
    document.addEventListener("visibilitychange", onVisible);
    const unsubscribe = router.subscribe("onBeforeNavigate", (event) => {
      if (outdated) window.location.assign(event.toLocation.href);
    });
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      unsubscribe();
    };
  }, [router]);
  return null;
}
