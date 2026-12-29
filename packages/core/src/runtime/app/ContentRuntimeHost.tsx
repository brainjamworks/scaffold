import type { Editor as TiptapEditor } from "@tiptap/core";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { getRuntimeSemanticDocumentSourceForEditor } from "@/runtime/foundation/runtime-semantic-document";
import type { ScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { getControlCapabilityCatalogueForEditor } from "@/document/control-binding";
import type { SurfaceId } from "@/document/model/course-structure";
import type { ScaffoldLearnerPublication } from "@/host/contracts";
import type { LearnerInteractionPreviewReportsPort } from "@/learner-interaction/model";
import {
  compileSlideshowProgram,
  type SlideshowCompilationFailure,
} from "@/composition/model/compile-slideshow-program";
import type { PresentationPreviewPlaybackPort } from "@/presentation/model";
import { CourseDocumentAttrsSchema } from "@/schemas/course-document";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import type { ScaffoldColorMode } from "@/theme/state/color-mode";
import { useLearnerColorMode } from "@/theme/state/learner-color-mode";
import {
  prepareRuntimeLearnerPublication,
  type PreparedRuntimeDocument,
} from "../renderer/CourseDocumentRuntimeRenderer";

import { AssessmentRuntimeProvider } from "../assessment/AssessmentRuntimeProvider";
import {
  LearnerActivityReadinessGate,
  LearnerActivityRuntimeProvider,
} from "../learner-activity/LearnerActivityRuntimeProvider";
import { selectRuntimePlayer } from "../players/player-selection";
import type {
  PagePlayerPresentation,
  RuntimePlayerSelection,
  SlideshowPlayerSizing,
} from "../players/player-types";
import { PagePlayer } from "../players/page/PagePlayer";
import { SlideshowPlayer } from "../players/slideshow/SlideshowPlayer";
import type { SurfaceExitPolicy } from "../players/slideshow/slideshow-surface-change";
import type { SlideshowSurfaceRuntimeProgramSource } from "@/composition/model/slideshow-surface-program";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import {
  LearningEventRuntimeProvider,
  useLearningEventReporter,
  type LearningEventReporter,
} from "../learning-events/LearningEventRuntimeProvider";

import { createSlideshowRuntimeProgramSource } from "./slideshow-runtime-program-source";

export interface ContentRuntimeHostProps {
  artifactId?: string | null;
  composition: ScaffoldRuntimeComposition;
  courseTitle?: string | null;
  hostColorMode?: ScaffoldColorMode;
  initialAssessmentSnapshot?: unknown;
  initialLearnerActivitySnapshot?: unknown;
  publication: ScaffoldLearnerPublication;
  pagePresentation?: PagePlayerPresentation;
  slideshowSizing?: SlideshowPlayerSizing;
  onEditorReady?: (editor: TiptapEditor) => void;
}

/** @internal One author-only runtime mount with independent typed consumer connectors. */
export interface AuthorPreviewRuntimeMount {
  readonly initialSurfaceId: SurfaceId;
  readonly executionEnabled: boolean;
  readonly programSource?: SlideshowSurfaceRuntimeProgramSource;
  readonly onSurfaceChangeRequest: (surfaceId: SurfaceId) => void;
  readonly onPresentationPlaybackPortChange?: (
    port: PresentationPreviewPlaybackPort | null,
  ) => void;
  readonly onLearnerInteractionReportsPortChange?: (
    port: LearnerInteractionPreviewReportsPort | null,
  ) => void;
}

export function ContentRuntimeHost({ ...props }: ContentRuntimeHostProps) {
  return <ContentRuntimeHostWithSurfaceExitPolicy {...props} surfaceExitPolicy="enforce" />;
}

/** @internal Author Preview supplies the only non-enforcing policy. */
export function ContentRuntimeHostWithSurfaceExitPolicy({
  artifactId,
  composition,
  courseTitle,
  initialAssessmentSnapshot,
  initialLearnerActivitySnapshot,
  publication,
  hostColorMode,
  pagePresentation,
  slideshowSizing,
  onEditorReady,
  surfaceExitPolicy,
  authorPreviewRuntimeMount,
}: ContentRuntimeHostProps & {
  readonly authorPreviewRuntimeMount?: AuthorPreviewRuntimeMount;
  readonly surfaceExitPolicy: SurfaceExitPolicy;
}) {
  const colorMode = useLearnerColorMode(hostColorMode);
  const runtimeArtifactId = artifactId ?? null;
  const readiness = useMemo(
    () => prepareRuntimeLearnerPublication(publication, composition),
    [composition, publication],
  );
  const player = useMemo(() => {
    if (readiness.status !== "supported") return null;
    const { content } = readiness.preparedDocument;
    const selection = selectRuntimePlayer(content);
    if (!selection) return null;
    const { theme } = CourseDocumentAttrsSchema.parse(content.content?.[0]?.attrs);
    return { selection, theme };
  }, [readiness]);
  if (readiness.status !== "supported") {
    return (
      <div className="sc-content-runtime-host" data-testid="scaffold-runtime-host">
        <ContentRuntimeUnavailable
          reason={
            readiness.status === "missing-content" ? "missing-initial-content" : readiness.status
          }
        />
      </div>
    );
  }

  if (!player) {
    return (
      <div className="sc-content-runtime-host" data-testid="scaffold-runtime-host">
        <ContentRuntimeUnavailable reason="invalid-course-structure" />
      </div>
    );
  }
  return (
    <ScaffoldArtifactIdentityProvider artifactId={runtimeArtifactId}>
      <LearningEventRuntimeProvider
        {...(courseTitle === undefined ? {} : { contentTitle: courseTitle })}
      >
        <AssessmentRuntimeProvider
          {...(initialAssessmentSnapshot === undefined
            ? {}
            : { initialSnapshot: initialAssessmentSnapshot })}
        >
          <LearnerActivityRuntimeProvider
            {...(initialLearnerActivitySnapshot === undefined
              ? {}
              : { initialSnapshot: initialLearnerActivitySnapshot })}
          >
            <div
              className="sc-content-runtime-host"
              data-testid="scaffold-runtime-host"
              data-scaffold-color-mode={colorMode}
            >
              <CourseThemeProvider
                theme={player.theme}
                appearance={colorMode}
                designs={composition.courseThemes.designs}
                colourSystems={composition.courseThemes.colourSystems}
                unavailableFeedback={authorPreviewRuntimeMount ? "status" : "silent"}
                hasBackground={player.selection.player !== "page"}
              >
                <LearnerActivityReadinessGate>
                  <HydratedRuntimePlayer
                    preparedDocument={readiness.preparedDocument}
                    playerSelection={player.selection}
                    runtimeArtifactId={runtimeArtifactId}
                    surfaceExitPolicy={surfaceExitPolicy}
                    {...(authorPreviewRuntimeMount ? { authorPreviewRuntimeMount } : {})}
                    {...(onEditorReady ? { onEditorReady } : {})}
                    {...(pagePresentation ? { pagePresentation } : {})}
                    {...(slideshowSizing ? { slideshowSizing } : {})}
                  />
                </LearnerActivityReadinessGate>
              </CourseThemeProvider>
            </div>
          </LearnerActivityRuntimeProvider>
        </AssessmentRuntimeProvider>
      </LearningEventRuntimeProvider>
    </ScaffoldArtifactIdentityProvider>
  );
}

interface HydratedRuntimePlayerProps {
  readonly onEditorReady?: (editor: TiptapEditor) => void;
  readonly preparedDocument: PreparedRuntimeDocument;
  readonly playerSelection: RuntimePlayerSelection;
  readonly runtimeArtifactId: string | null;
  readonly pagePresentation?: PagePlayerPresentation;
  readonly slideshowSizing?: SlideshowPlayerSizing;
  readonly surfaceExitPolicy: SurfaceExitPolicy;
  readonly authorPreviewRuntimeMount?: AuthorPreviewRuntimeMount;
}

function HydratedRuntimePlayer({
  onEditorReady,
  preparedDocument,
  playerSelection,
  runtimeArtifactId,
  pagePresentation,
  slideshowSizing,
  surfaceExitPolicy,
  authorPreviewRuntimeMount,
}: HydratedRuntimePlayerProps) {
  const learningEventReporter = useLearningEventReporter();
  const rendererReadyRef = useRef(false);
  const [runtimeProgramOwner, setRuntimeProgramOwner] = useState<{
    readonly preparedDocument: PreparedRuntimeDocument;
    readonly result:
      | { readonly status: "ready"; readonly source: SlideshowSurfaceRuntimeProgramSource }
      | { readonly status: "blocked"; readonly error: SlideshowCompilationFailure };
  } | null>(null);
  const learnerProgram =
    !authorPreviewRuntimeMount && runtimeProgramOwner?.preparedDocument === preparedDocument
      ? runtimeProgramOwner.result
      : null;
  const surfaceRuntimeProgramSource =
    authorPreviewRuntimeMount?.programSource ??
    (learnerProgram?.status === "ready" ? learnerProgram.source : undefined);
  const isAuthorPreview = authorPreviewRuntimeMount !== undefined;
  const surfaceIds = playerSelection.structure.surfaceIds;
  const activeSurfaceIdRef = useRef<SurfaceId | null>(surfaceIds[0] ?? null);
  const recordedSurfaceRef = useRef<{
    reporter: LearningEventReporter;
    surfaceId: string;
  } | null>(null);

  useLayoutEffect(() => {
    const active = activeSurfaceIdRef.current;
    if (active === null || !surfaceIds.includes(active)) {
      activeSurfaceIdRef.current = surfaceIds[0] ?? null;
    }
  });

  const recordSurfaceExperienced = useCallback(
    (surfaceId: SurfaceId | null) => {
      if (surfaceId === null) {
        activeSurfaceIdRef.current = null;
        return;
      }
      const surfaceIndex = surfaceIds.findIndex((candidate) => candidate === surfaceId);
      if (surfaceIndex < 0) return;
      const selectedSurfaceId = surfaceId;
      activeSurfaceIdRef.current = selectedSurfaceId;
      if (!rendererReadyRef.current) return;
      const previous = recordedSurfaceRef.current;
      if (
        previous?.reporter === learningEventReporter &&
        previous.surfaceId === selectedSurfaceId
      ) {
        return;
      }

      try {
        learningEventReporter.report({
          type: "surface.experienced",
          surfaceId: selectedSurfaceId,
          surfaceKind: playerSelection.player === "page" ? "page" : "slide",
          position: surfaceIndex + 1,
          count: surfaceIds.length,
        });
        recordedSurfaceRef.current = {
          reporter: learningEventReporter,
          surfaceId: selectedSurfaceId,
        };
      } catch {
        // Surface recording is observational and cannot make content unavailable.
      }
    },
    [learningEventReporter, playerSelection.player, surfaceIds],
  );
  const handleRendererReady = useCallback(
    (editor: TiptapEditor) => {
      if (playerSelection.player === "slideshow" && !isAuthorPreview) {
        const semanticSource = getRuntimeSemanticDocumentSourceForEditor(editor);
        if (semanticSource.courseStructure.kind !== "slideshow") {
          throw new Error("Slideshow runtime semantic source has Page Course Structure.");
        }
        const courseDocument = preparedDocument.content.content?.[0];
        if (courseDocument?.type !== "courseDocument") {
          throw new Error("Slideshow runtime requires a Course Document root.");
        }
        const compilation = compileSlideshowProgram(
          CourseDocumentAttrsSchema.parse(courseDocument.attrs),
          {
            courseStructure: semanticSource.courseStructure,
            semanticSnapshot: semanticSource.semantics,
            controlCapabilities: getControlCapabilityCatalogueForEditor(editor),
          },
        );
        if (compilation.isErr()) {
          setRuntimeProgramOwner({
            preparedDocument,
            result: { status: "blocked", error: compilation.error },
          });
          return;
        }
        setRuntimeProgramOwner({
          preparedDocument,
          result: {
            status: "ready",
            source: createSlideshowRuntimeProgramSource(compilation.value),
          },
        });
      }
      rendererReadyRef.current = true;
      recordSurfaceExperienced(activeSurfaceIdRef.current);
      onEditorReady?.(editor);
    },
    [
      isAuthorPreview,
      onEditorReady,
      playerSelection.player,
      preparedDocument,
      recordSurfaceExperienced,
    ],
  );

  useEffect(() => {
    if (rendererReadyRef.current) {
      recordSurfaceExperienced(activeSurfaceIdRef.current);
    }
  }, [recordSurfaceExperienced]);

  if (learnerProgram?.status === "blocked") {
    return <ContentRuntimeUnavailable reason="presentation-compilation-failed" />;
  }

  if (playerSelection.player === "page") {
    return (
      <PagePlayer
        artifactId={runtimeArtifactId}
        preparedDocument={preparedDocument}
        presentation={pagePresentation ?? playerSelection.presentation}
        onRendererReady={handleRendererReady}
        surfaceId={playerSelection.structure.surfaceIds[0]}
      />
    );
  }

  const programPending = !isAuthorPreview && learnerProgram === null;
  return (
    <>
      {programPending ? <div role="status">Preparing slideshow…</div> : null}
      <SlideshowPlayer
        programPending={programPending}
        artifactId={runtimeArtifactId}
        preparedDocument={preparedDocument}
        onActiveSurfaceChange={recordSurfaceExperienced}
        onRendererReady={handleRendererReady}
        structure={playerSelection.structure}
        surfaceExitPolicy={surfaceExitPolicy}
        {...(surfaceRuntimeProgramSource ? { surfaceRuntimeProgramSource } : {})}
        {...(authorPreviewRuntimeMount
          ? {
              autoPlayPresentation: false,
              authorPreviewExecutionEnabled: authorPreviewRuntimeMount.executionEnabled,
              initialSurfaceId: authorPreviewRuntimeMount.initialSurfaceId,
              onAuthorPreviewSurfaceChangeRequest: authorPreviewRuntimeMount.onSurfaceChangeRequest,
              ...(authorPreviewRuntimeMount.onPresentationPlaybackPortChange
                ? {
                    onPresentationPreviewPortChange:
                      authorPreviewRuntimeMount.onPresentationPlaybackPortChange,
                  }
                : {}),
              ...(authorPreviewRuntimeMount.onLearnerInteractionReportsPortChange
                ? {
                    onLearnerInteractionReportsPortChange:
                      authorPreviewRuntimeMount.onLearnerInteractionReportsPortChange,
                  }
                : {}),
            }
          : {})}
        {...(slideshowSizing ? { sizing: slideshowSizing } : {})}
      />
    </>
  );
}

function ContentRuntimeUnavailable({
  reason,
}: {
  reason:
    | "presentation-compilation-failed"
    | "invalid-course-structure"
    | "invalid-learner-content"
    | "missing-initial-content"
    | "not-published"
    | "unsupported-core-format"
    | "unavailable-content";
}) {
  return (
    <div
      data-testid="scaffold-runtime-unavailable"
      data-runtime-unavailable-reason={reason}
      role="status"
    >
      This content is unavailable in the current runtime.
    </div>
  );
}
