"use client";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** A sheet that stands on the composer, as wide as it is, so it never covers what is being typed. A press outside `around` closes it. */
export function useBoardSheet({ open, close, around, composerRef }: { open: boolean; close: () => void; around: RefObject<HTMLElement | null>; composerRef: RefObject<HTMLDivElement | null> }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const latest = useRef(close);
  useEffect(() => { latest.current = close; });

  // After every render: the composer grows with its words and files.
  useLayoutEffect(() => {
    const box = open ? composerRef.current?.getBoundingClientRect() : null;
    const sheet = sheetRef.current;
    if (!box || !sheet) return;
    sheet.style.left = `${box.left}px`;
    sheet.style.width = `${box.width}px`;
    sheet.style.bottom = `${window.innerHeight - box.top + 8}px`;
    sheet.style.maxHeight = `${Math.max(200, box.top - 20)}px`;
  });

  useEffect(() => {
    if (!open) return;
    const sheet = sheetRef.current;
    if (!sheet?.contains(document.activeElement)) sheet?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    const shut = () => latest.current();
    const onDown = (event: PointerEvent) => {
      if (!around.current?.contains(event.target as globalThis.Node)) shut();
    };
    // On the way down: the canvas keeps some presses to itself.
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", shut);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", shut);
    };
  }, [open, around]);
  return sheetRef;
}
