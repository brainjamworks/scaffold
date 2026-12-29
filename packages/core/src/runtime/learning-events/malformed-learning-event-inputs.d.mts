import type { LearningEventReporter } from "./LearningEventRuntimeProvider";
import type { LearningEventSession } from "./session";

export function recordMalformedLearningEvent(session: LearningEventSession, input: unknown): void;
export function reportMalformedBlockEvent(reporter: LearningEventReporter, input: unknown): void;
