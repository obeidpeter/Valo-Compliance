/**
 * Keeps keyboard focus clear of the bars that stay on screen (WCAG 2.2, Focus Not Obscured). The
 * page's scroll padding reserves room for the sticky header, the phone's bottom bar and a screen's
 * held actions (`index.css`). A browser uses that room only when it has to scroll to show what was
 * focused. An element already on the screen, partly under one of those bars, keeps its place, and
 * its edge stays hidden. So when focus lands on such an element, the page scrolls it into the room
 * the padding reserves, as the browser would have.
 */
let watching = false;

/** How far the page must scroll to bring a box clear of the reserved bands, or 0. */
export function clearance(
  box: { top: number; bottom: number },
  view: { height: number; paddingTop: number; paddingBottom: number },
) {
  const top = view.paddingTop,
    bottom = view.height - view.paddingBottom;
  // Too tall to fit between the bands: where the browser put it stands.
  if (box.bottom - box.top > bottom - top) return 0;
  if (box.bottom > bottom) return box.bottom - bottom;
  if (box.top < top) return box.top - top;
  return 0;
}

export function keepFocusClearOfBars() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  const nudge = (element: EventTarget | null) => {
    if (!(element instanceof HTMLElement) || element === document.body) return;
    // Fast selector check avoids forced layout from walking every ancestor with getComputedStyle().
    if (element.closest("header.masthead, dialog, [data-bottom-bar], .held-actions")) return;
    const page = getComputedStyle(document.documentElement);
    const height = window.visualViewport?.height ?? window.innerHeight;
    const rawTop = Number.parseFloat(page.scrollPaddingTop) || 0;
    const rawBottom = Number.parseFloat(page.scrollPaddingBottom) || 0;
    // When a mobile soft keyboard shrinks visualViewport, cap reserved bottom bar padding so tall
    // controls such as <textarea> can still scroll into clear view.
    const keyboardOpen = height < window.innerHeight * 0.8;
    const paddingBottom = keyboardOpen ? Math.min(rawBottom, Math.round(height * 0.2)) : rawBottom;
    const by = clearance(element.getBoundingClientRect(), {
      height,
      paddingTop: rawTop,
      paddingBottom,
    });
    // The page's own scrolling, smooth unless motion is reduced.
    if (by) window.scrollBy({ top: by });
  };
  document.addEventListener("focusin", (event) => nudge(event.target));
  window.visualViewport?.addEventListener("resize", () => nudge(document.activeElement));
}
