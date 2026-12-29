import type { CourseDocumentAttrs } from "@scaffold/contracts";
import { Result, type Result as ResultType } from "better-result";

import { compileLearnerInteractions } from "@/learner-interaction/model";
import {
  compilePresentation,
  type CompilePresentationInput,
  type CompiledPresentationPlaybackProgram,
  type PresentationCompilationError,
  type PresentationPlaybackBlockedError,
} from "@/presentation/model";

export interface CompiledSlideshowProgram {
  readonly presentation?: CompiledPresentationPlaybackProgram;
  readonly learnerInteractions?: ReturnType<typeof compileLearnerInteractions>["surfaceById"];
}

export type SlideshowCompilationFailure =
  | PresentationCompilationError
  | PresentationPlaybackBlockedError;

/** Preview and learner delivery supply their own document snapshot and mounted capabilities. */
export function compileSlideshowProgram(
  {
    presentation,
    learnerInteractions,
  }: Pick<CourseDocumentAttrs, "presentation" | "learnerInteractions">,
  context: Omit<CompilePresentationInput, "configuration">,
): ResultType<CompiledSlideshowProgram, SlideshowCompilationFailure> {
  const compiled = compilePresentation({ ...context, configuration: presentation });
  if (compiled.isErr()) return Result.err(compiled.error);
  const { program, surfaces, diagnostics } = compiled.value;
  if (presentation && !program) {
    const blocked = surfaces.filter(({ status }) => status === "blocked");
    if (blocked.length === 0) {
      throw new Error("Configured presentation compiled without a program or blocked surfaces.");
    }
    return Result.err(
      Object.freeze({
        reason: "surface-compilation-blocked" as const,
        surfaceIds: Object.freeze(blocked.map(({ surfaceId }) => surfaceId)),
        diagnostics,
      }),
    );
  }
  return Result.ok({
    ...(program ? { presentation: program } : {}),
    ...(learnerInteractions
      ? {
          learnerInteractions: compileLearnerInteractions({
            ...context,
            configuration: learnerInteractions,
          }).surfaceById,
        }
      : {}),
  });
}
