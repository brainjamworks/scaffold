import type { SurfaceId } from "@/document/model/course-structure";

import type { RequestSurfaceChange } from "./slideshow-surface-change";
import type { SurfaceExitEnvironment } from "./surface-exit-environment";

export const requestSurfaceChangeWithUnknownRefusal: RequestSurfaceChange;

export function registerGuardWithInvalidQuizStatus(
  environment: SurfaceExitEnvironment,
  surfaceId: SurfaceId,
): () => void;

export function registerGuardWithInvalidWaitId(
  environment: SurfaceExitEnvironment,
  surfaceId: SurfaceId,
): () => void;

export function registerGuardWithUnknownBlocker(
  environment: SurfaceExitEnvironment,
  surfaceId: SurfaceId,
): () => void;
