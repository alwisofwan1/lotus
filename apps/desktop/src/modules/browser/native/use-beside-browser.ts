import { useEffect, useRef, useState, type RefObject } from "react";

/** A browser page is a native view: the OS draws it above every element of the app. */
const BROWSER_PAGE = ".chat-stage-page:not([data-empty])";
/** How long a notice may stand on a browser, which shows a still picture meanwhile. */
export const OVER_BROWSER_MS = 12_000;
const LOOK_MS = 500;

function onBrowser(box: DOMRect): boolean {
  return Array.from(document.querySelectorAll(BROWSER_PAGE)).some((page) => {
    if (page.checkVisibility?.({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) === false) return false;
    const p = page.getBoundingClientRect();
    return p.width > 0 && p.height > 0 && p.left < box.right && p.right > box.left && p.top < box.bottom && p.bottom > box.top;
  });
}

/**
 * For a small notice in a corner that a browser may fill. The notice carries `data-covers-browser`,
 * so the browser gives way to it; after a while it goes `aside`, so the page is live again, and it
 * comes back when no browser is in its place. It waits while the user points at it or is in it.
 * `id` names what the notice says: a new one is shown again.
 */
export function useBesideBrowser(ref: RefObject<HTMLElement | null>, id: string | number | null): boolean {
  const [asideFor, setAsideFor] = useState<string | number | null>(null);
  const place = useRef<DOMRect | null>(null);
  useEffect(() => {
    if (id === null) return;
    let over = 0;
    const timer = setInterval(() => {
      const el = ref.current;
      if (el) place.current = el.getBoundingClientRect();
      if (!place.current) return;
      if (!onBrowser(place.current)) {
        over = 0;
        return setAsideFor(null);
      }
      if (!el || el.matches(":hover, :focus-within")) return;
      over += LOOK_MS;
      if (over >= OVER_BROWSER_MS) setAsideFor(id);
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [ref, id]);
  return id !== null && asideFor === id;
}
