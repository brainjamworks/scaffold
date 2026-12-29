import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import type { InteractionCoordinateSpace } from "../model/coordinate-space";
import { useOverlayBoundary } from "@/ui/overlays/portal-host-context";

export type DragEnvironmentPendingReason = "root" | "overlay-boundary" | "invalid";

export interface ReadyInteractionDragEnvironment {
  readonly coordinateSpace: InteractionCoordinateSpace;
  readonly coordinateRoot: HTMLElement;
  readonly overlayHost: HTMLElement;
  readonly collisionBoundary: HTMLElement;
  readonly ownerDocument: Document;
  readonly ownerWindow: Window & typeof globalThis;
  readonly positionStrategy: "fixed";
}

export type InteractionDragEnvironmentResolution =
  | Readonly<{ status: "unscoped" }>
  | Readonly<{ status: "pending"; reason: DragEnvironmentPendingReason }>
  | Readonly<{ status: "ready"; environment: ReadyInteractionDragEnvironment }>;

export interface InteractionDragEnvironmentProviderProps {
  readonly children: ReactNode;
  readonly coordinateRoot: HTMLElement | null;
  readonly coordinateSpace: InteractionCoordinateSpace | null;
}

const unscopedResolution = Object.freeze({ status: "unscoped" } as const);
const pendingRootResolution = Object.freeze({ status: "pending", reason: "root" } as const);
const pendingOverlayResolution = Object.freeze({
  status: "pending",
  reason: "overlay-boundary",
} as const);
const pendingInvalidResolution = Object.freeze({ status: "pending", reason: "invalid" } as const);

const InteractionDragEnvironmentContext =
  createContext<InteractionDragEnvironmentResolution>(unscopedResolution);

export function InteractionDragEnvironmentProvider({
  children,
  coordinateRoot,
  coordinateSpace,
}: InteractionDragEnvironmentProviderProps) {
  const overlayBoundary = useOverlayBoundary();
  const [, setCoordinateRevision] = useState(0);
  const overlay = overlayBoundary.status === "ready" ? overlayBoundary.environment : null;
  const overlayHost = overlay?.host;
  const collisionBoundary = overlay?.collisionBoundary;
  const environment = useMemo<ReadyInteractionDragEnvironment | null>(() => {
    if (!coordinateRoot || !coordinateSpace || !overlayHost) return null;
    const ownerDocument = coordinateRoot.ownerDocument;
    const ownerWindow = ownerDocument.defaultView;
    if (!ownerWindow || !(collisionBoundary instanceof ownerWindow.HTMLElement)) return null;
    return Object.freeze({
      coordinateSpace,
      coordinateRoot,
      overlayHost,
      collisionBoundary,
      ownerDocument,
      ownerWindow,
      positionStrategy: "fixed",
    });
  }, [coordinateRoot, coordinateSpace, overlayHost, collisionBoundary]);

  const resolution = resolveEnvironment();

  function resolveEnvironment(): InteractionDragEnvironmentResolution {
    if (!coordinateRoot || !coordinateSpace) return pendingRootResolution;
    if (!overlay) return pendingOverlayResolution;
    if (!environment) return pendingInvalidResolution;

    const { ownerDocument, ownerWindow, overlayHost, collisionBoundary } = environment;
    if (
      !coordinateRoot.isConnected ||
      !(coordinateRoot instanceof ownerWindow.HTMLElement) ||
      !(overlayHost instanceof ownerWindow.HTMLElement) ||
      !(collisionBoundary instanceof ownerWindow.HTMLElement) ||
      !overlayHost.isConnected ||
      !collisionBoundary.isConnected ||
      overlay.ownerDocument !== ownerDocument ||
      overlay.ownerWindow !== ownerWindow ||
      overlayHost.ownerDocument !== ownerDocument ||
      collisionBoundary.ownerDocument !== ownerDocument ||
      !coordinateSpaceMatchesRoot(coordinateSpace, coordinateRoot) ||
      coordinateSpace.measure() === null ||
      (coordinateSpace.kind === "scaled-canvas" && coordinateRoot.contains(overlayHost))
    ) {
      return pendingInvalidResolution;
    }
    return Object.freeze({ status: "ready", environment });
  }

  useEffect(() => {
    if (!coordinateSpace) return;
    const invalidate = () => setCoordinateRevision((revision) => revision + 1);
    const unsubscribe = coordinateSpace.subscribe(invalidate);
    // Geometry can change during commit before the subscription is installed.
    invalidate();
    return unsubscribe;
  }, [coordinateSpace]);

  useEffect(() => {
    if (!import.meta.env.DEV || resolution.status === "ready") return;
    if (resolution.status === "pending" && resolution.reason === "root") return;
    const timeout = globalThis.setTimeout(() => {
      const reason = resolution.status === "unscoped" ? "unscoped" : resolution.reason;
      console.error(`Scaffold drag environment is unavailable: ${reason}.`);
    }, 100);
    return () => globalThis.clearTimeout(timeout);
  }, [resolution]);

  return (
    <InteractionDragEnvironmentContext value={resolution}>
      {children}
    </InteractionDragEnvironmentContext>
  );
}

export function useInteractionDragEnvironmentResolution(): InteractionDragEnvironmentResolution {
  return useContext(InteractionDragEnvironmentContext);
}

export function useReadyInteractionDragEnvironment(): ReadyInteractionDragEnvironment | null {
  const resolution = useInteractionDragEnvironmentResolution();

  useEffect(() => {
    if (import.meta.env.DEV && resolution.status === "unscoped") {
      console.error("Scaffold drag interaction requires an InteractionDragEnvironmentProvider.");
    }
  }, [resolution]);

  return resolution.status === "ready" ? resolution.environment : null;
}

function coordinateSpaceMatchesRoot(
  coordinateSpace: InteractionCoordinateSpace,
  coordinateRoot: HTMLElement,
): boolean {
  if (
    "ownerDocument" in coordinateSpace &&
    coordinateSpace.ownerDocument !== undefined &&
    coordinateSpace.ownerDocument !== coordinateRoot.ownerDocument
  )
    return false;
  if (!("getRoot" in coordinateSpace) || coordinateSpace.getRoot === undefined) return true;
  return (
    typeof coordinateSpace.getRoot === "function" && coordinateSpace.getRoot() === coordinateRoot
  );
}
