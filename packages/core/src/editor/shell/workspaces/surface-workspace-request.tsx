import { useContext, useMemo } from "react";

import { ShellLayoutContext } from "@/editor/shell/layout/ShellLayoutProvider";

import type { SurfaceWorkspaceRequestPort } from "./surface-workspace-request-contract";

export type {
  SurfaceWorkspaceKind,
  SurfaceWorkspaceRequest,
  SurfaceWorkspaceRequestPort,
} from "./surface-workspace-request-contract";

/**
 * Returns the workspace request port backed by the shell layout store, or
 * null outside a ShellLayoutProvider (no workspace controls render then).
 * Store actions are stable, so the port only changes with the provider.
 */
export function useSurfaceWorkspaceRequest(): SurfaceWorkspaceRequestPort | null {
  const store = useContext(ShellLayoutContext);
  return useMemo<SurfaceWorkspaceRequestPort | null>(
    () =>
      store
        ? { open: (workspace, surfaceId) => store.getState().openBottomPanel(workspace, surfaceId) }
        : null,
    [store],
  );
}
