import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * A ref that holds the latest `value`, for callbacks and listeners that keep one identity across
 * renders. It is written in the layout phase, after render and before any event handler can run,
 * so render itself never touches `.current` (the `react-hooks/refs` rule).
 */
export function useLatestRef<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
