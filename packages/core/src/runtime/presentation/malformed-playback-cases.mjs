import { Result } from "better-result";

import { projectInternalClockSurfaceTimeline } from "./compiled-presentation-program";
import { createPresentationSurfaceRepositioner } from "./presentation-surface-repositioner";

// Exercise the runtime guards with input from outside TypeScript.
export function malformedSurfaceChangePort(refusal) {
  return () => Result.err(refusal);
}

export function reconstructMalformedCommand(executor, command, signal) {
  return executor.reconstruct({ command, signal });
}

export function projectMalformedCue(timeline, cue) {
  projectInternalClockSurfaceTimeline({ ...timeline, cues: [...timeline.cues, cue] });
}

export function createRepositionerWithMalformedCue(options, cue) {
  const { timeline } = options;
  createPresentationSurfaceRepositioner({
    ...options,
    timeline: { ...timeline, cues: [...timeline.cues, cue] },
  });
}
