import {
  forwardRef,
  useEffect,
  useCallback,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type CSSProperties,
} from "react";

import {
  STANDARD_PRESENTATION_SCALE_FLOOR,
  resolveInteractionTargetSize,
} from "../model/interaction-target-size";
import { useInteractionDragEnvironmentResolution } from "./interaction-drag-environment";

export interface InteractionDragActivationAreaProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly safeLocalHeight: number;
  readonly safeLocalWidth: number;
}

type ActivationAreaStyle = CSSProperties & {
  "--sc-interaction-drag-target-min-height"?: string;
  "--sc-interaction-drag-target-min-width"?: string;
};

export const InteractionDragActivationArea = forwardRef<
  HTMLButtonElement,
  InteractionDragActivationAreaProps
>(function InteractionDragActivationArea(
  { children, className, safeLocalHeight, safeLocalWidth, style, type = "button", ...props },
  ref,
) {
  const resolution = useInteractionDragEnvironmentResolution();
  const environment = resolution.status === "ready" ? resolution.environment : null;
  const subscribe = useCallback(
    (notify: () => void) => environment?.coordinateSpace.subscribe(notify) ?? (() => {}),
    [environment],
  );
  const readScale = useCallback(() => {
    const snapshot = environment?.coordinateSpace.measure();
    return snapshot ? `${snapshot.scaleX}:${snapshot.scaleY}` : null;
  }, [environment]);
  const scale = useSyncExternalStore(subscribe, readScale, () => null);
  const snapshot = scale === null ? null : environment?.coordinateSpace.measure();

  const targetSize = snapshot
    ? resolveInteractionTargetSize({
        scaleX: snapshot.scaleX,
        scaleY: snapshot.scaleY,
        safeLocalWidth,
        safeLocalHeight,
      })
    : null;

  useEffect(() => {
    if (!import.meta.env.DEV || !snapshot || !targetSize) return;
    const missesStandardGuarantee =
      (snapshot.scaleX >= STANDARD_PRESENTATION_SCALE_FLOOR &&
        !targetSize.guaranteesPreferredClientWidth) ||
      (snapshot.scaleY >= STANDARD_PRESENTATION_SCALE_FLOOR &&
        !targetSize.guaranteesPreferredClientHeight);
    if (missesStandardGuarantee) {
      console.error("Interaction drag activation bounds cannot provide the preferred target size.");
    }
  }, [snapshot, targetSize]);

  const activationStyle: ActivationAreaStyle = targetSize
    ? {
        ...style,
        "--sc-interaction-drag-target-min-height": `${targetSize.minimumLocalHeight}px`,
        "--sc-interaction-drag-target-min-width": `${targetSize.minimumLocalWidth}px`,
      }
    : { ...style, pointerEvents: "none" };

  return (
    <button
      {...props}
      ref={ref}
      type={type}
      data-interaction-drag-activation-area=""
      data-interaction-drag-activation-valid={String(targetSize !== null)}
      data-interaction-drag-preferred-height={String(
        targetSize?.guaranteesPreferredClientHeight ?? false,
      )}
      data-interaction-drag-preferred-width={String(
        targetSize?.guaranteesPreferredClientWidth ?? false,
      )}
      className={["sc-interaction-drag-activation-area", className].filter(Boolean).join(" ")}
      style={activationStyle}
    >
      {children}
    </button>
  );
});
