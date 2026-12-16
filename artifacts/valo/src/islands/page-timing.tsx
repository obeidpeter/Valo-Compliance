"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import type { PageTimingReport } from "@workspace/api-client-react";
import { pageTimingPage } from "@/lib/server-pages";

/** The parts of the browser's entries the measures read, which TypeScript's own types lack. */
type EventEntry = PerformanceEntry & { interactionId?: number };
type ShiftEntry = PerformanceEntry & { value: number; hadRecentInput: boolean };

/**
 * NFR-002 (docs/architecture/page-timing.md): the timings of the visit that opened this page, sent once to
 * be counted. The layout renders it only when VALO_PAGE_TIMING is on, so with it off the page has no such
 * script. It watches the three measures the lab check takes, by the same definitions: the largest
 * contentful paint; the longest response to a tap, click or key; and the largest sum of layout shifts in a
 * session window, gaps under one second and at most five seconds long. A measure the browser does not
 * report is left out.
 *
 * It sends when the page is hidden or the visitor moves to another page in the site, whichever is first,
 * and then stops: a move inside the site is not timed again, since browsers time only a page's own load.
 * The report names the page by its place in the site's list, never an item, says whether the window is
 * narrower than 768 pixels, and holds the measures, rounded. Nothing else: no identifier and no address.
 */
export function PageTiming() {
  const path = usePathname();
  const opened = useRef(path);
  const send = useRef<(() => void) | null>(null);

  useEffect(() => {
    const page = pageTimingPage(opened.current) as PageTimingReport["page"] | null;
    if (!page || typeof PerformanceObserver === "undefined") return;
    const supported = PerformanceObserver.supportedEntryTypes ?? [];
    const device: PageTimingReport["device"] = innerWidth < 768 ? "phone" : "computer";
    let lcp: number | undefined, inp: number | undefined, cls: number | undefined;
    let session = 0,
      sessionStart = 0,
      sessionLast = -Infinity;
    const observers: [PerformanceObserver, (entries: PerformanceEntry[]) => void][] = [];
    const watch = (
      type: string,
      take: (entries: PerformanceEntry[]) => void,
      options: Record<string, unknown> = {},
    ) => {
      if (!supported.includes(type)) return;
      const observer = new PerformanceObserver((list) => take(list.getEntries()));
      observer.observe({ type, buffered: true, ...options });
      observers.push([observer, take]);
    };
    watch("largest-contentful-paint", (entries) => {
      const last = entries.at(-1);
      if (last) lcp = last.startTime;
    });
    // The first input is reported however short it was; later ones from 16 ms.
    const interaction = (entries: PerformanceEntry[]) => {
      for (const entry of entries as EventEntry[])
        if (entry.entryType === "first-input" || entry.interactionId)
          inp = Math.max(inp ?? 0, entry.duration);
    };
    watch("first-input", interaction);
    watch("event", interaction, { durationThreshold: 16 });
    // A browser that reports layout shifts and saw none has a CLS of nought.
    if (supported.includes("layout-shift")) cls = 0;
    watch("layout-shift", (entries) => {
      for (const entry of entries as ShiftEntry[]) {
        if (entry.hadRecentInput) continue;
        const sameWindow = entry.startTime - sessionLast < 1000 && entry.startTime - sessionStart < 5000;
        if (sameWindow) session += entry.value;
        else {
          session = entry.value;
          sessionStart = entry.startTime;
        }
        sessionLast = entry.startTime;
        cls = Math.max(cls ?? 0, session);
      }
    });

    let sent = false;
    const report = () => {
      if (sent) return;
      sent = true;
      for (const [observer, take] of observers) {
        // What the browser holds but has not yet handed over counts too.
        take(observer.takeRecords());
        observer.disconnect();
      }
      const body: PageTimingReport = {
        page,
        device,
        ...(lcp === undefined ? {} : { lcp: Math.round(lcp) }),
        ...(inp === undefined ? {} : { inp: Math.round(inp) }),
        ...(cls === undefined ? {} : { cls: Math.round(cls * 10000) / 10000 }),
      };
      if (body.lcp === undefined && body.inp === undefined && body.cls === undefined) return;
      fetch("/api/public/page-timing", {
        method: "POST",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }).catch(() => {
        // A report that fails is not sent again: it is one visit's timings, and nothing waits on it.
      });
    };
    send.current = report;
    const hidden = () => {
      if (document.visibilityState === "hidden") report();
    };
    document.addEventListener("visibilitychange", hidden);
    addEventListener("pagehide", report);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      removeEventListener("pagehide", report);
      for (const [observer] of observers) observer.disconnect();
    };
  }, []);

  // A move to another page in the site ends the visit's page: its timings go now.
  useEffect(() => {
    if (path !== opened.current) send.current?.();
  }, [path]);

  return null;
}
