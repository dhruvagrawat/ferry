import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";

/** True while any part of the element is on screen and the tab is in front. */
export function useOnScreen(ref: RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    let inView = false;
    const update = () => setSeen(inView && !document.hidden);
    const io = new IntersectionObserver(([e]) => {
      inView = !!e?.isIntersecting;
      update();
    });
    io.observe(ref.current);
    document.addEventListener("visibilitychange", update);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [ref]);
  return seen;
}

const QUERY = "(prefers-reduced-motion: reduce)";
function watch(onChange: () => void) {
  const m = window.matchMedia(QUERY);
  m.addEventListener("change", onChange);
  return () => m.removeEventListener("change", onChange);
}
export const useReducedMotion = () => useSyncExternalStore(watch, () => window.matchMedia(QUERY).matches, () => false);
