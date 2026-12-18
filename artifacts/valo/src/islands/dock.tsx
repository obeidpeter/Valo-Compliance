"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BOTTOM_BAR } from "@/components/menu-panel";
import { DOCK_BUTTON } from "@/components/site-chrome";
import { basePath } from "@/lib/env";
import { ANY_DOCUMENT, signUpFor } from "@/lib/start";
import { useIdentity } from "./identity-store";

/** The phone's bar: one button for documents and one for requirements, of equal weight (WEB-001).
 * Both lead into the browser app, so both are plain links. */
export function MobileDock({ browseOnly, topics }: { browseOnly: boolean; topics: string[] | null }) {
  const router = useRouter();
  const signedIn = useIdentity().status === "signed-in";
  const home = usePathname() === "/";
  const [pastIntroduction, setPastIntroduction] = useState(false);
  // A short absence needs just the small public list. Refresh the server-rendered
  // page only on a coverage change, reconnection after a failure, or a long absence.
  useEffect(() => {
    let hiddenAt = 0;
    let check: AbortController | undefined;
    function onVisibility() {
      check?.abort();
      if (document.visibilityState !== "visible" || navigator.onLine === false) {
        hiddenAt = Date.now();
        return;
      }
      const longAbsence = hiddenAt > 0 && Date.now() - hiddenAt >= 300_000;
      hiddenAt = 0;
      if (longAbsence) {
        router.refresh();
        return;
      }
      const active = new AbortController();
      check = active;
      void fetch(`${basePath}/api/checker/questions`, {
        signal: active.signal,
        credentials: "omit",
        cache: "no-store",
      })
        .then((res) =>
          res.ok
            ? (res.json() as Promise<{ rules?: { title?: string }[] }>)
            : Promise.reject(new Error(`HTTP ${res.status}`)),
        )
        .then(
          (reply) => {
            if (
              !active.signal.aborted &&
              JSON.stringify(reply.rules?.map((r) => r.title)) !== JSON.stringify(topics)
            )
              router.refresh();
          },
          () => {
            if (!active.signal.aborted && topics !== null && navigator.onLine !== false) router.refresh();
          },
        );
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onVisibility);
    return () => {
      check?.abort();
      window.removeEventListener("online", onVisibility);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router, topics]);
  useEffect(() => {
    if (!home) {
      setPastIntroduction(false);
      return;
    }
    const introduction = document.getElementById("home-introduction");
    if (!introduction) return;
    const headerRow = document.querySelector("header.masthead > div");
    const update = () => {
      const headerHeight = headerRow?.getBoundingClientRect().height ?? 0;
      setPastIntroduction(introduction.getBoundingClientRect().bottom <= headerHeight);
    };
    update();
    const resize = new ResizeObserver(update);
    resize.observe(introduction);
    if (headerRow) resize.observe(headerRow);
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      resize.disconnect();
      window.removeEventListener("scroll", update);
    };
  }, [home]);
  // The phone menu measures the dock before keyboard focus scrolls the introduction away.
  // Keeping its rectangle reserves space for the shortcuts as they appear.
  const concealed = home && !pastIntroduction;
  return (
    <div
      inert={concealed}
      className={`fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-3 pb-[calc(env(safe-area-inset-bottom)+0.6rem)] pt-2.5 backdrop-blur lg:hidden${concealed ? " invisible" : ""}`}
      data-testid="mobile-dock"
      {...BOTTOM_BAR}
    >
      <div className="grid grid-cols-2 gap-2">
        <a
          href={basePath + (signedIn ? "/workspace/documents" : signUpFor(ANY_DOCUMENT))}
          className={DOCK_BUTTON + " btn-primary"}
          data-testid="link-dock-documents"
        >
          {signedIn ? "My documents" : "Create a document"}
        </a>
        <a
          href={basePath + (browseOnly ? "/compliance" : "/checker")}
          className={DOCK_BUTTON + " btn-ink"}
          data-testid="link-dock-compliance"
        >
          {browseOnly ? "Browse requirements" : "Check requirements"}
        </a>
      </div>
    </div>
  );
}
