// The browser's side of Time on the app (lib/activity.ts): once a minute,
// while the page is on screen and the person clicked, typed, scrolled or
// touched it within the idle limit, the minute is sent to the server. Nothing
// is shown. Mounted once on every signed-in page.
import { useEffect } from "react";

import { IDLE_MS, PING_MS } from "@/lib/activity";
import { recordActivity } from "@/lib/activity.functions";

const INPUT_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart"];

export function ActivityHeartbeat() {
  useEffect(() => {
    let lastInput = Date.now();
    let lastTick = Date.now();
    const mark = () => {
      lastInput = Date.now();
    };
    for (const name of INPUT_EVENTS) {
      window.addEventListener(name, mark, { passive: true, capture: true });
    }
    const timer = window.setInterval(() => {
      const now = Date.now();
      const seconds = Math.min(60, Math.round((now - lastTick) / 1000));
      lastTick = now;
      if (document.visibilityState !== "visible" || now - lastInput > IDLE_MS || seconds < 1) {
        return;
      }
      void recordActivity({ data: { path: window.location.pathname, seconds } }).catch(() => {});
    }, PING_MS);
    return () => {
      window.clearInterval(timer);
      for (const name of INPUT_EVENTS) {
        window.removeEventListener(name, mark, { capture: true });
      }
    };
  }, []);
  return null;
}
