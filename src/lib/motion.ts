"use client";

import { useEffect, useRef, useState } from "react";

export const VINTRA_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

export function isReducedMotionPreferred(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Runs Vintra's signature Web Animations API (`element.animate`) staggered rise-in
 * (`opacity: 0 -> 1`, `translateY(14px) -> 0`, `blur(6px) -> blur(0px)`) on child cards/sections.
 */
export function useVintraRiseIn(
  containerRef: React.RefObject<HTMLElement | null>,
  deps: unknown[] = []
) {
  useEffect(() => {
    const root = containerRef.current;
    if (!root || typeof root.animate !== "function") return;
    if (isReducedMotionPreferred()) return;

    const targets = Array.from(
      root.querySelectorAll<HTMLElement>("[data-vintra-rise]")
    );
    const animations: Animation[] = [];

    targets.forEach((el, idx) => {
      const customDelay = el.dataset.vintraDelay
        ? Number(el.dataset.vintraDelay)
        : Math.min(idx * 65, 420);
      const fromRight = el.dataset.vintraDir === "right";
      const anim = el.animate(
        [
          {
            opacity: 0,
            transform: fromRight ? "translateX(14px)" : "translateY(14px)",
            filter: "blur(6px)",
          },
          {
            opacity: 1,
            transform: "translate(0, 0)",
            filter: "blur(0px)",
          },
        ],
        {
          duration: 450,
          delay: customDelay,
          easing: VINTRA_EASE,
          fill: "backwards",
        }
      );
      animations.push(anim);
    });

    return () => {
      animations.forEach((a) => a.cancel());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/**
 * Smoothly counts numbers from previous -> target using Vintra's `1 - (1 - t)^3` cubic ease-out.
 */
export function useAnimatedNumber(
  target: number,
  durationMs = 780,
  decimals = 0
): string {
  const [displayVal, setDisplayVal] = useState<number>(() =>
    isReducedMotionPreferred() ? target : 0
  );
  const prevRef = useRef<number>(isReducedMotionPreferred() ? target : 0);

  useEffect(() => {
    if (isReducedMotionPreferred()) {
      prevRef.current = target;
      setDisplayVal(target);
      return;
    }
    const from = prevRef.current;
    const to = target;
    if (Math.abs(to - from) < 0.0001) {
      setDisplayVal(to);
      return;
    }

    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const curr = from + (to - from) * eased;
      setDisplayVal(curr);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        prevRef.current = to;
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [target, durationMs]);

  return displayVal.toFixed(decimals);
}

/**
 * Runs a blur + scale entrance (`translateY(8px) scale(0.96)` + `blur(6px) -> none`) on popovers/modals.
 */
export function useVintraModalEntrance(
  ref: React.RefObject<HTMLElement | null>,
  open: boolean
) {
  useEffect(() => {
    const el = ref.current;
    if (!open || !el || typeof el.animate !== "function") return;
    if (isReducedMotionPreferred()) return;

    const anim = el.animate(
      [
        {
          opacity: 0,
          transform: "translateY(10px) scale(0.96)",
          filter: "blur(6px)",
        },
        {
          opacity: 1,
          transform: "translateY(0) scale(1)",
          filter: "blur(0px)",
        },
      ],
      {
        duration: 210,
        easing: VINTRA_EASE,
        fill: "both",
      }
    );
    return () => anim.cancel();
  }, [ref, open]);
}
