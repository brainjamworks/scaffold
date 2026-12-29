import { useCallback, useLayoutEffect, useRef } from "react";

export function useCreativeSceneDeferredFocus(scope: unknown) {
  const frame = useRef<number | null>(null);
  const cancel = useCallback(() => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
  }, []);

  useLayoutEffect(() => cancel, [cancel, scope]);

  const schedule = useCallback(
    (resolveTarget: () => HTMLElement | null | undefined) => {
      cancel();
      const active = document.activeElement;
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        const current = document.activeElement;
        if (current !== active && current !== document.body) return;
        const target = resolveTarget();
        if (target?.isConnected) target.focus({ preventScroll: true });
      });
    },
    [cancel],
  );

  return { cancel, schedule };
}
