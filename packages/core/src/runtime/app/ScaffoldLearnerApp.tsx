import type { ScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import type { ScaffoldLearnerBootstrap, ScaffoldLearnerHostServices } from "@/host/contracts";
import { UiLocaleProvider } from "@/host/providers/UiLocaleProvider";
import type { ScaffoldColorMode } from "@/theme/state/color-mode";
import type { PagePlayerPresentation, SlideshowPlayerSizing } from "../players/player-types";

import { ScaffoldRuntimeApp } from "./ScaffoldRuntimeApp";

export interface ScaffoldLearnerAppProps {
  bootstrap: ScaffoldLearnerBootstrap;
  composition: ScaffoldRuntimeComposition;
  hostColorMode?: ScaffoldColorMode;
  pagePresentation?: PagePlayerPresentation;
  services: ScaffoldLearnerHostServices;
  slideshowSizing?: SlideshowPlayerSizing;
  /** Locale preference for UI formatting. */
  uiLocale?: string;
}

export function ScaffoldLearnerApp({ uiLocale, ...props }: ScaffoldLearnerAppProps) {
  return (
    <UiLocaleProvider uiLocale={uiLocale}>
      <ScaffoldRuntimeApp {...props} surfaceExitPolicy="enforce" />
    </UiLocaleProvider>
  );
}
