import { useSyncExternalStore } from "react";

import type { ScaffoldColorMode } from "@/theme/state/color-mode";

const DARK_MODE_QUERY = "(prefers-color-scheme: dark)";

const readLightColorMode = (): ScaffoldColorMode => "light";
const readDarkColorMode = (): ScaffoldColorMode => "dark";
const subscribeToFixedColorMode = () => () => {};

export function useLearnerColorMode(hostColorMode?: ScaffoldColorMode): ScaffoldColorMode {
  const fixedSnapshot =
    hostColorMode === "light"
      ? readLightColorMode
      : hostColorMode === "dark"
        ? readDarkColorMode
        : undefined;

  return useSyncExternalStore(
    fixedSnapshot ? subscribeToFixedColorMode : subscribeToBrowserColorMode,
    fixedSnapshot ?? readBrowserColorMode,
    fixedSnapshot ?? readLightColorMode,
  );
}

function subscribeToBrowserColorMode(onStoreChange: () => void): () => void {
  const mediaQuery = getDarkModeMediaQuery();
  if (!mediaQuery) return () => {};

  try {
    mediaQuery.addEventListener("change", onStoreChange);
    return () => {
      try {
        mediaQuery.removeEventListener("change", onStoreChange);
      } catch {
        // Browser preference observation is optional.
      }
    };
  } catch {
    return () => {};
  }
}

function readBrowserColorMode(): ScaffoldColorMode {
  return getDarkModeMediaQuery()?.matches ? "dark" : "light";
}

function getDarkModeMediaQuery(): MediaQueryList | null {
  try {
    return typeof window.matchMedia === "function" ? window.matchMedia(DARK_MODE_QUERY) : null;
  } catch {
    return null;
  }
}
