import { useCallback, useLayoutEffect, useRef, useState } from "react";

export function useNativeMediaRecovery<Failure>(resolvedUrl: string | null) {
  const stageRef = useRef<HTMLDivElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const [attempt, setAttempt] = useState({ resolvedUrl, revision: 0 });
  const [failed, setFailed] = useState<{ attempt: typeof attempt; failure: Failure } | null>(null);

  if (attempt.resolvedUrl !== resolvedUrl) {
    setAttempt({ resolvedUrl, revision: attempt.revision + 1 });
    setFailed(null);
  }

  const failure = failed?.attempt === attempt ? failed.failure : null;

  // Only hand off focus while it is still on the stage from this recovery.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (stage?.ownerDocument.activeElement === stage) retryRef.current?.focus();
  });

  const keepFocusInStage = useCallback(() => {
    const stage = stageRef.current;
    if (stage?.contains(stage.ownerDocument.activeElement)) stage.focus();
  }, []);

  const fail = useCallback(
    (failure: Failure, element: HTMLElement) => {
      if (!stageRef.current?.contains(element)) return;
      keepFocusInStage();
      setFailed({ attempt, failure });
    },
    [attempt, keepFocusInStage],
  );

  return {
    stageRef,
    retryRef,
    revision: attempt.revision,
    failure,
    fail,
    retry(resolveAgain: (() => void) | null | undefined) {
      keepFocusInStage();
      setFailed(null);
      setAttempt({ resolvedUrl, revision: attempt.revision + 1 });
      resolveAgain?.();
    },
  };
}
