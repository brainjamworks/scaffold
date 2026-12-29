import { useCallback, useSyncExternalStore } from "react";

import {
  createPresentationPlaybackPosition,
  type PresentationMotionMode,
  type PresentationPlaybackPosition,
} from "@/presentation/model";
import type { PresentationPlaybackSession } from "@/runtime/presentation/presentation-playback-session";

export const DEFAULT_UNTIMED_SCENE_PLAYBACK_POSITION: PresentationPlaybackPosition =
  createPresentationPlaybackPosition(0, "after-actions");

export interface PortableScenePlaybackSource {
  getPosition(): PresentationPlaybackPosition;
  subscribe(listener: () => void): () => void;
}

const NOOP_UNSUBSCRIBE = () => undefined;

function positionsEqual(
  left: PresentationPlaybackPosition,
  right: PresentationPlaybackPosition,
): boolean {
  return left.timeMs === right.timeMs && left.side === right.side;
}

/**
 * Adapts a Surface PresentationPlaybackSession into a read-only playback
 * position source for PortableSceneRenderer without creating any new clock.
 */
export function createPortableScenePlaybackSourceFromSession(
  session: Pick<PresentationPlaybackSession, "getSnapshot" | "subscribe">,
): PortableScenePlaybackSource {
  let cached: PresentationPlaybackPosition = session.getSnapshot().position;

  return Object.freeze({
    getPosition(): PresentationPlaybackPosition {
      const next = session.getSnapshot().position;
      if (!positionsEqual(cached, next)) {
        cached = next;
      }
      return cached;
    },
    subscribe(listener: () => void): () => void {
      return session.subscribe(listener);
    },
  });
}

export function usePortableScenePlaybackPosition(
  playbackSource: PortableScenePlaybackSource | null | undefined,
  playbackPosition: PresentationPlaybackPosition | null | undefined,
): PresentationPlaybackPosition {
  const subscribe = useCallback(
    (listener: () => void) => playbackSource?.subscribe(listener) ?? NOOP_UNSUBSCRIBE,
    [playbackSource],
  );
  const getSnapshot = useCallback(
    () => playbackSource?.getPosition() ?? DEFAULT_UNTIMED_SCENE_PLAYBACK_POSITION,
    [playbackSource],
  );

  const sourcePosition = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  if (playbackSource) {
    return sourcePosition;
  }
  if (playbackPosition) {
    return createPresentationPlaybackPosition(playbackPosition.timeMs, playbackPosition.side);
  }
  return DEFAULT_UNTIMED_SCENE_PLAYBACK_POSITION;
}

function readReducedMotionPreference(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function subscribeReducedMotionPreference(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return NOOP_UNSUBSCRIBE;
  }
  const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  mediaQuery.addEventListener("change", listener);
  return () => {
    mediaQuery.removeEventListener("change", listener);
  };
}

export function useResolvedSceneMotionMode(
  explicitMotionMode: PresentationMotionMode | undefined,
): PresentationMotionMode {
  const subscribe = useCallback(
    (listener: () => void) =>
      explicitMotionMode === undefined
        ? subscribeReducedMotionPreference(listener)
        : NOOP_UNSUBSCRIBE,
    [explicitMotionMode],
  );
  const getSnapshot = useCallback(
    () => (explicitMotionMode === undefined ? readReducedMotionPreference() : false),
    [explicitMotionMode],
  );
  const prefersReduced = useSyncExternalStore(subscribe, getSnapshot, () => false);

  if (explicitMotionMode !== undefined) {
    return explicitMotionMode;
  }
  return prefersReduced ? "reduced-motion" : "normal";
}
