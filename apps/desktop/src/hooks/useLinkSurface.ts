"use client";
import { useEffect, useRef, useState } from "react";
import { registerLinkSurface, type LinkSurfaceHandler } from "@/lib/link-router";

/**
 * Makes an element a link surface (`lib/link-router.ts`): a link clicked inside it opens in
 * `handler`'s browser. Returns a stable callback ref; `handler` may change on every render.
 */
export function useLinkSurface<T extends Element>(handler: LinkSurfaceHandler): (node: T | null) => void {
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });
  const [node, setNode] = useState<T | null>(null);
  useEffect(() => {
    if (!node) return;
    return registerLinkSurface(node, (url, origin) => handlerRef.current(url, origin));
  }, [node]);
  return setNode;
}
