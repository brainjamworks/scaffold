import { createContext, useContext, type ReactNode } from "react";

import type { SurfaceId } from "@/document/model/course-structure";

import type { PortableScenePlaybackSource } from "./scene-playback-source";

export interface ActiveSurfacePortableScenePlaybackBinding {
  readonly surfaceId: SurfaceId;
  readonly source: PortableScenePlaybackSource;
}

const ActiveSurfacePortableScenePlaybackContext =
  createContext<ActiveSurfacePortableScenePlaybackBinding | null>(null);

export interface PortableScenePlaybackSourceProviderProps {
  readonly value: ActiveSurfacePortableScenePlaybackBinding | null;
  readonly children: ReactNode;
}

/**
 * Injects the active Surface's single read-only playback source for mounted
 * PortableSceneRenderer instances without creating any separate clock or timer.
 */
export function PortableScenePlaybackSourceProvider({
  value,
  children,
}: PortableScenePlaybackSourceProviderProps) {
  return (
    <ActiveSurfacePortableScenePlaybackContext.Provider value={value}>
      {children}
    </ActiveSurfacePortableScenePlaybackContext.Provider>
  );
}

/**
 * Resolves the active Surface playback source only when the mounted scene
 * belongs to the currently active Surface. Untimed Flow documents and inactive
 * Slides receive `null` and fall back to PortableSceneRenderer's untimed pose.
 */
export function useActiveSurfacePortableScenePlaybackSource(
  owningSurfaceId: string | null,
): PortableScenePlaybackSource | null {
  const binding = useContext(ActiveSurfacePortableScenePlaybackContext);
  if (!binding || owningSurfaceId === null) return null;
  return binding.surfaceId === owningSurfaceId ? binding.source : null;
}
