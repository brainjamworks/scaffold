import { useLayoutEffect, useRef, type ReactNode } from "react";

import { useMoodlePayload } from "./moodle-payload";
import type { MoodleApplicationConfig, MoodlePayload } from "./types";

export function MoodleLoadHost({
  config,
  children,
}: {
  readonly config: MoodleApplicationConfig;
  readonly children: (payload: MoodlePayload) => ReactNode;
}) {
  const { state, retry } = useMoodlePayload(config);

  const focusAnchor = useRef<HTMLDivElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const anchor = focusAnchor.current;
    if (state.status === "service-failure" && anchor?.ownerDocument.activeElement === anchor) {
      retryButton.current?.focus({ preventScroll: true });
    }
  }, [state.status]);

  return (
    <div className="sc-moodle-load-host" ref={focusAnchor}>
      {state.status === "loading" && (
        <div className="sc-moodle-root sc-moodle-loading" aria-live="polite">
          Loading Scaffold...
        </div>
      )}
      {(state.status === "service-failure" || state.status === "invalid-response") && (
        <div className="sc-moodle-root sc-moodle-error" role="alert">
          <strong>Scaffold content could not be loaded.</strong>
          {state.status === "service-failure" && (
            <button
              ref={retryButton}
              type="button"
              onClick={({ currentTarget }) => {
                if (currentTarget.ownerDocument.activeElement === currentTarget) {
                  const anchor = focusAnchor.current;
                  if (anchor) {
                    // A permanently focusable ancestor can take focus when a disabled
                    // learner control is clicked. Only host focus during retry.
                    anchor.tabIndex = -1;
                    anchor.addEventListener("blur", () => anchor.removeAttribute("tabindex"), {
                      once: true,
                    });
                    anchor.focus({ preventScroll: true });
                  }
                }
                retry();
              }}
            >
              Try again
            </button>
          )}
        </div>
      )}
      {state.status === "loaded" && children(state.payload)}
    </div>
  );
}
