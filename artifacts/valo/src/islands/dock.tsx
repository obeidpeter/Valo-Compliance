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
export function MobileDock({ browseOnly }: { browseOnly: boolean }) {
  const router = useRouter();
  const signedIn = useIdentity().status === "signed-in";
  const home = usePathname() === "/";
  const [pastIntroduction, setPastIntroduction] = useState(false);
  // Refresh server-rendered status only after a tab has been hidden for at least 5 minutes,
  // avoiding redundant RSC refreshes on quick tab switches or colliding with React Query focus refetch.
  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
      } else if (document.visibilityState === "visible" && hiddenAt > 0 && Date.now() - hiddenAt >= 300_000) {
        hiddenAt = 0;
        router.refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [router]);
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
