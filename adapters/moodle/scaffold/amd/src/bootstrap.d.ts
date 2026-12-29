import type { MoodleOuterBootstrapConfig } from "../../../frontend/src/types";

export function init(
  rootId: string,
  config: MoodleOuterBootstrapConfig & { loadError: string },
): void;
