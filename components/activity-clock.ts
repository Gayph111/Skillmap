"use client";
import { useEffect, useRef, type RefObject } from "react";
export function useActivityClock(
  key: string,
  element: RefObject<HTMLElement | null>,
) {
  const state = useRef({ elapsed: 0, last: 0, active: false });
  useEffect(() => {
    let visible = false;
    state.current = { elapsed: 0, last: performance.now(), active: false };
    function tick() {
      const now = performance.now(),
        s = state.current;
      if (s.active) s.elapsed += Math.max(0, now - s.last);
      s.last = now;
      s.active =
        visible &&
        document.visibilityState === "visible" &&
        document.hasFocus();
    }
    const observer = new IntersectionObserver(
      (entries) => {
        tick();
        visible = entries.some((e) => e.isIntersecting);
        tick();
      },
      { threshold: 0.1 },
    );
    if (element.current) observer.observe(element.current);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    window.addEventListener("blur", tick);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
      window.removeEventListener("blur", tick);
    };
  }, [key]);
  return Object.assign(
    () => {
      const s = state.current;
      return (
        (s.elapsed + (s.active ? Math.max(0, performance.now() - s.last) : 0)) /
        1000
      );
    },
    {
      reset: () => {
        state.current.elapsed = 0;
        state.current.last = performance.now();
      },
    },
  );
}
