"use client";
import { useLayoutEffect, useState, type RefObject } from "react";

export type AlertPlacement = "above" | "right" | "left";

/**
 * Where the bar's error alert goes: above the bar when there is room overhead, otherwise beside it
 * (right if the viewport allows, else left). Measured against the bar's own position, so it adapts to
 * wherever the bar sits. `remeasure` is anything whose change can move or resize the alert.
 */
export function useAlertPlacement(barRef: RefObject<HTMLElement | null>, show: boolean, remeasure: unknown): AlertPlacement {
  const [placement, setPlacement] = useState<AlertPlacement>("above");
  useLayoutEffect(() => {
    if (!show || !barRef.current || typeof window === "undefined") return;
    const frame = window.requestAnimationFrame(() => {
      const rect = barRef.current?.getBoundingClientRect();
      if (!rect) return;
      if (rect.top >= 48) setPlacement("above");
      else if (window.innerWidth - rect.right >= 240) setPlacement("right");
      else setPlacement("left");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [barRef, show, remeasure]);
  return placement;
}
